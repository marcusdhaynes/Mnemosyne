import {mediaMatches} from './media.js';
import {JOURNAL_KEY,appendChange} from './catalog-journal.js';
import {albumMutation} from './album-tree.js';
export const MAX_CLASSIFY=1000;
export const CATEGORIES={
 'screenshots':'Possible screenshots','documents':'Possible documents and scans','camera':'Camera metadata present','portraits':'Portrait orientation','landscapes':'Landscape orientation','squares':'Square orientation','photos':'Photos and images','videos':'Videos','shorts':'Short videos (≤3 minutes)','long-videos':'Long videos','unknown-duration':'Videos with unknown duration','unclassified':'Images without capture or document hints'
};
const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const done=t=>new Promise((ok,no)=>{t.oncomplete=ok;t.onabort=()=>no(t.error||Error('Transaction aborted'));t.onerror=()=>no(t.error||Error('Transaction failed'))});
const screenshot=/(?:^|[^a-z0-9])(?:screenshots?|screen[ _-]?(?:shot|capture)|snipping[ _-]?tool)(?:[^a-z0-9]|$)/i;
const documentHint=/(?:^|[^a-z0-9])(?:documents?|scans?|scanned|receipts?|invoices?|contracts?|forms?|papers?)(?:[^a-z0-9]|$)/i;
const normalize=s=>String(s??'').trim();
export const categoryTag=k=>'category:'+k;
export function classifyMedia(p){
 if(!p||p.trashed)return [];
 const result=[],add=(id,evidence,certainty='metadata')=>result.push({id,evidence,certainty});
 const w=p.width,h=p.height;
 if(Number.isFinite(w)&&Number.isFinite(h)&&w>0&&h>0)add(w>h?'landscapes':w<h?'portraits':'squares',w+' × '+h+' stored dimensions');
 if(mediaMatches(p,'videos')){
  add('videos','Catalog media type');
  const k=['shorts','long-videos','unknown-duration'].find(k=>mediaMatches(p,k));
  add(k,k==='unknown-duration'?'No reliable duration recorded':p.durationMs+' ms recorded duration');return result;
 }
 add('photos','Catalog media type');
 const hints=[normalize(p.name),...(p.sources||[]).map(s=>normalize(s.path))];
 const screen=hints.some(s=>screenshot.test(s)),doc=hints.some(s=>documentHint.test(s));
 if(screen)add('screenshots','Screenshot-like filename or source path','heuristic');
 if(doc)add('documents','Document or scan-like filename or source path','heuristic');
 const camera=[normalize(p.cameraMake),normalize(p.cameraModel)].filter(Boolean).join(' ');
 if(camera)add('camera','Stored camera metadata: '+camera,'metadata');
 if(!screen&&!doc&&!camera)add('unclassified','No camera, screenshot or document naming evidence','heuristic');
 return result;
}
export async function classificationPreview(rows,{cancelled=()=>false,progress=()=>{},yieldTask=()=>new Promise(r=>setTimeout(r,0))}={}){
 const groups=new Map(Object.entries(CATEGORIES).map(([id,name])=>[id,{id,name,total:0,untagged:0,ids:[],examples:[]}]));
 let checked=0;
 for(const p of rows){
  if(cancelled())return {groups:[],checked,cancelled:true};
  const existing=new Set((p.tags||[]).map(t=>t.trim().toLowerCase()));
  for(const c of classifyMedia(p)){
   const g=groups.get(c.id);g.total++;
   if(!existing.has(categoryTag(c.id))){g.untagged++;if(g.ids.length<MAX_CLASSIFY)g.ids.push(p.id)}
   if(g.examples.length<5)g.examples.push({id:p.id,name:p.name,evidence:c.evidence,certainty:c.certainty})
  }
  checked++;if(checked%256===0){progress(checked,rows.length);await yieldTask()}
 }
 return {groups:[...groups.values()].filter(g=>g.total),checked,cancelled:cancelled()};
}
export async function applyClassification(db,{revision,category,ids,albumName=null}){
 if(!Object.hasOwn(CATEGORIES,category)||!revision||!Array.isArray(ids)||!ids.length||ids.length>MAX_CLASSIFY||new Set(ids).size!==ids.length||ids.some(id=>typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id)))throw Error('Invalid classification selection');
 if(albumName!==null&&(typeof albumName!=='string'||!albumName.trim()||albumName.trim().length>120))throw Error('Invalid album name');
 const t=db.transaction(['photos','albums','settings'],'readwrite'),p=done(t);
 try{
  const settings=t.objectStore('settings'),journal=await req(settings.get(JOURNAL_KEY));if(journal?.head!==revision)throw Error('Library changed; refresh classification');
  const photos=t.objectStore('photos'),albums=t.objectStore('albums'),tag=categoryTag(category),changed=[];
  let album=null;
  if(albumName!==null){const existing=await req(albums.getAll()),id=crypto.randomUUID(),result=albumMutation(existing,{type:'save',id,name:albumName,create:true,parentId:null});album=result.albums.find(a=>a.id===id);albums.add(album)}
  for(const id of ids){const photo=await req(photos.get(id));if(!photo||!classifyMedia(photo).some(c=>c.id===category))throw Error('Classification changed; refresh preview');
   const already=photo.tags.some(t=>t.trim().toLowerCase()===tag);if(already&&!album)continue;
   const next={...photo,tags:already?photo.tags:[...photo.tags,tag]};
   if(album){next.albums=[...new Set([...photo.albums,album.id])];next.primary=photo.primary??album.id}
   photos.put(next);changed.push(id);
  }
  if(changed.length)settings.put(appendChange(journal,crypto.randomUUID(),album?null:changed),JOURNAL_KEY);
  await p;return {changed:changed.length,album};
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}
export function wireClassification({db,getRows,getRevision,refresh,openAlbum}){
 const $=id=>document.getElementById(id),dialog=$('classificationDialog'),list=$('classificationResults'),status=$('classificationStatus');let epoch=0,busy=false,revision=null,committing=false;
 const controls=v=>{$('classificationRefresh').disabled=v;$('classificationCancel').disabled=!v||committing;$('classificationClose').disabled=committing};
 async function run(){
  const token=++epoch;revision=getRevision();busy=true;controls(true);list.replaceChildren();
  try{const r=await classificationPreview(getRows(),{cancelled:()=>token!==epoch||revision!==getRevision(),progress:(n,total)=>{if(token===epoch)status.textContent=n+' / '+total+' classified'}});
   if(token!==epoch)return;if(r.cancelled||revision!==getRevision()){status.textContent='Library changed; refresh classification.';return}
   status.textContent=r.groups.length+' categories · '+r.checked+' records checked. Categories may overlap.';
   for(const g of r.groups){const row=document.createElement('section'),title=document.createElement('strong'),count=document.createElement('p'),examples=document.createElement('details'),summary=document.createElement('summary');
    row.className='classification-card';title.textContent=g.name;count.textContent=g.total+' matching · '+g.untagged+' without category tag'+(g.untagged>g.ids.length?' · next '+g.ids.length+' available':'');summary.textContent='Example evidence';examples.append(summary);
    for(const x of g.examples){const item=document.createElement('p');item.textContent=x.name+' — '+x.evidence+' ('+x.certainty+')';examples.append(item)}
    const tag=document.createElement('button'),album=document.createElement('button');tag.textContent='Apply category tags';album.textContent='Tag and create album';tag.disabled=album.disabled=!g.ids.length;
    async function apply(makeAlbum){if(busy||committing)return;let albumName=null;if(makeAlbum){albumName=prompt('Name new album for '+g.ids.length+' untagged matches',g.name);if(albumName===null)return}
     if(!confirm('Apply '+categoryTag(g.id)+' to '+g.ids.length+' media references? Originals remain unchanged.'))return;
     busy=committing=true;controls(true);try{const result=await applyClassification(db,{revision,category:g.id,ids:g.ids,albumName});await refresh();if(result.album){dialog.close();openAlbum(result.album.id)}else{busy=committing=false;await run()}}catch(e){status.textContent=e.message}finally{busy=committing=false;controls(false)}}
    tag.onclick=()=>apply(false);album.onclick=()=>apply(true);row.append(title,count,examples,tag,album);list.append(row)
   }
  }catch(e){if(token===epoch)status.textContent=e.message}finally{if(token===epoch){busy=false;controls(false)}}
 }
 $('settingsClassification').onclick=()=>{$('settingsOverview').close();dialog.showModal();run()};
 $('classificationRefresh').onclick=()=>{if(!busy)run()};
 $('classificationCancel').onclick=()=>{if(committing)return;epoch++;busy=false;controls(false);status.textContent='Classification cancelled.'};
 dialog.addEventListener('cancel',e=>{if(committing){e.preventDefault();return}epoch++;busy=false});
 dialog.addEventListener('close',()=>{epoch++;busy=false});
}
