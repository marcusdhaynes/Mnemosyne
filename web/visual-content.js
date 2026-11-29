import {verifyOriginal,integrityItem} from './library-integrity.js';
import {JOURNAL_KEY,appendChange} from './catalog-journal.js';
export const CONTENT_VERSION=1,CONTENT_PREFIX='visual-content-v1:',SCAN_LIMIT=100,MAX_BYTES=25*1024*1024,MAX_PIXELS=32000000;
export const VISUAL_LABELS={document:'Possible document',screenshot:'Possible screenshot or interface',text:'Text-like regions',colorful:'Colorful image',monochrome:'Low-color image',dark:'Dark composition',bright:'Bright composition',detailed:'High-detail composition',smooth:'Low-detail composition'};
const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const done=t=>new Promise((ok,no)=>{t.oncomplete=ok;t.onabort=()=>no(t.error||Error('Transaction aborted'));t.onerror=()=>no(t.error||Error('Transaction failed'))});
const ratio=(a,b)=>b?a/b:0;
const round=n=>Math.round(n*10000)/10000;
export function analyzePixels(rgba,w,h){
 if(!Number.isInteger(w)||!Number.isInteger(h)||w<2||h<2||w>128||h>128||rgba?.length!==w*h*4)throw Error('Expected bounded RGBA sample');
 const n=w*h,gray=new Float32Array(n),rowEdges=new Uint16Array(h);let white=0,black=0,saturated=0,luma=0,flat=0,edges=0,axis=0,comparisons=0;
 for(let i=0;i<n;i++){const k=i*4,a=rgba[k+3]/255,r=rgba[k]*a+255*(1-a),g=rgba[k+1]*a+255*(1-a),b=rgba[k+2]*a+255*(1-a),v=.299*r+.587*g+.114*b;gray[i]=v;luma+=v;if(v>225&&Math.max(r,g,b)-Math.min(r,g,b)<25)white++;if(v<65)black++;if(Math.max(r,g,b)-Math.min(r,g,b)>55)saturated++}
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=y*w+x;if(x+1<w){const d=Math.abs(gray[i]-gray[i+1]);comparisons++;if(d<5)flat++;if(d>32){edges++;rowEdges[y]++}}if(y+1<h){const d=Math.abs(gray[i]-gray[i+w]);comparisons++;if(d<5)flat++;if(d>32)edges++}if(x+1<w&&y+1<h){const dx=Math.abs(gray[i]-gray[i+1]),dy=Math.abs(gray[i]-gray[i+w]);if(Math.max(dx,dy)>32&&Math.min(dx,dy)<8)axis++}}
 let bands=0,active=false;for(const e of rowEdges){const on=e>=Math.max(3,w*.06);if(on&&!active)bands++;active=on}
 const f={mean:round(luma/n/255),white:round(white/n),dark:round(black/n),saturation:round(saturated/n),flat:round(ratio(flat,comparisons)),edge:round(ratio(edges,comparisons)),axis:round(ratio(axis,(w-1)*(h-1))),bands};
 const labels=[],add=(id,evidence)=>labels.push({id,evidence});
 const textLike=bands>=3&&f.edge>=.04&&f.edge<=.45&&f.axis>=.035;
 if(textLike)add('text','Repeated rows of high-contrast transitions; not recognized text');
 if(f.white>=.55&&f.dark>=.025&&f.saturation<.15&&textLike)add('document','Bright low-color background and repeated dark edge bands');
 if(f.flat>=.55&&f.axis>=.06&&f.edge>=.035&&f.white<.85)add('screenshot','Flat color regions and axis-aligned high-contrast edges');
 if(f.saturation>=.35)add('colorful','At least 35% strongly colored sample pixels');
 if(f.saturation<=.04)add('monochrome','Few strongly colored sample pixels');
 if(f.mean<=.28)add('dark','Low average sample luminance');
 if(f.mean>=.78)add('bright','High average sample luminance');
 if(f.edge>=.2)add('detailed','Frequent high-contrast pixel transitions');
 if(f.edge<=.025)add('smooth','Few high-contrast pixel transitions');
 return {version:CONTENT_VERSION,features:f,labels};
}
export function eligibleContent(p){return !!p&&!p.trashed&&p.kind!=='video'&&Number.isSafeInteger(p.size)&&p.size>0&&p.size<=MAX_BYTES&&Number.isFinite(p.width)&&Number.isFinite(p.height)&&p.width>0&&p.height>0&&p.width*p.height<=MAX_PIXELS}
export async function extractContent(blob){
 let bitmap;try{bitmap=await createImageBitmap(blob,{resizeWidth:128,resizeHeight:128,resizeQuality:'high',imageOrientation:'from-image'});const c=document.createElement('canvas');c.width=c.height=128;const ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(bitmap,0,0,128,128);return analyzePixels(ctx.getImageData(0,0,128,128).data,128,128)}finally{bitmap?.close()}
}
export async function readContent(db,id){const t=db.transaction('settings'),p=done(t);try{const r=await req(t.objectStore('settings').get(CONTENT_PREFIX+id));await p;return r?.version===CONTENT_VERSION?r:null}catch(e){await p.catch(()=>{});throw e}}
export async function saveContent(db,id,revision,result){
 const t=db.transaction(['photos','settings'],'readwrite'),p=done(t);
 try{const s=t.objectStore('settings'),[photo,journal]=await Promise.all([req(t.objectStore('photos').get(id)),req(s.get(JOURNAL_KEY))]);if(!revision||journal?.head!==revision||!eligibleContent(photo))throw Error('Library changed; refresh visual scan');
  s.put({...result,version:CONTENT_VERSION,id,at:Date.now()},CONTENT_PREFIX+id);await p;
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}
export async function scanContent(db,rows,{revision,limit=SCAN_LIMIT,cancelled=()=>false,progress=()=>{},extract=extractContent}={}){
 if(!Number.isInteger(limit)||limit<1||limit>SCAN_LIMIT)throw Error('Invalid scan limit');
 let attempted=0,scanned=0,cached=0,skipped=0,failed=0,checked=0,deferred=0;const counts={},examples=[];
 for(const p of rows){if(cancelled())break;checked++;
  if(!eligibleContent(p)){skipped++;continue}
  let r=await readContent(db,p.id);
  if(r){cached++;if(r.status)failed++;}
  else if(attempted<limit){attempted++;const item=await integrityItem(db,p.id);if(await verifyOriginal(p.id,item.photo,item.original)!=='verified')r={version:CONTENT_VERSION,labels:[],features:null,status:'original-unverified'};
   else try{r=await extract(item.original)}catch{r={version:CONTENT_VERSION,labels:[],features:null,status:'decode-unavailable'}}
   if(cancelled())break;await saveContent(db,p.id,revision,r);if(r.status)failed++;else scanned++;
  }else{deferred++;continue;}
  for(const l of r.labels||[]){counts[l.id]=(counts[l.id]||0)+1;if(examples.length<100)examples.push({photoId:p.id,name:p.name,...l})}
  if(checked%32===0||attempted)progress({checked,total:rows.length,attempted,scanned,cached,skipped,failed});
  if(checked%16===0)await new Promise(r=>setTimeout(r,0));
 }
 return {checked,attempted,scanned,cached,skipped,failed,deferred,counts,examples,cancelled:cancelled()};
}
export async function clearUnavailableContent(db){const t=db.transaction('settings','readwrite'),p=done(t);let count=0;try{await new Promise((ok,no)=>{const r=t.objectStore('settings').openCursor(IDBKeyRange.bound(CONTENT_PREFIX,CONTENT_PREFIX+'\uffff'));r.onerror=()=>no(r.error);r.onsuccess=()=>{const c=r.result;if(!c){ok();return}if(c.value?.status){c.delete();count++}c.continue()}});await p;return count}catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}}
export async function applyContentLabel(db,id,label,revision){
 if(!Object.hasOwn(VISUAL_LABELS,label))throw Error('Unknown visual label');
 const t=db.transaction(['photos','settings'],'readwrite'),p=done(t);
 try{const s=t.objectStore('settings'),photos=t.objectStore('photos'),[photo,journal,result]=await Promise.all([req(photos.get(id)),req(s.get(JOURNAL_KEY)),req(s.get(CONTENT_PREFIX+id))]);if(!revision||journal?.head!==revision||!eligibleContent(photo)||result?.version!==CONTENT_VERSION||!result.labels?.some(l=>l.id===label))throw Error('Visual suggestion changed; refresh');
  const tag='visual:'+label;if(!photo.tags.some(t=>t.toLowerCase()===tag)){photos.put({...photo,tags:[...photo.tags,tag]});s.put(appendChange(journal,crypto.randomUUID(),[id]),JOURNAL_KEY)}
  await p;
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}
export function wireContent({db,getRows,getRevision,refresh}){
 const $=id=>document.getElementById(id),dialog=$('contentDialog'),list=$('contentResults'),status=$('contentStatus');let busy=false,stop=false;
 function controls(v){busy=v;$('contentScan').disabled=v;$('contentRetry').disabled=v;$('contentStop').disabled=!v;$('contentClose').disabled=v}
 $('settingsContent').onclick=()=>{$('settingsOverview').close();dialog.showModal()};
 $('contentRetry').onclick=async()=>{if(busy)return;controls(true);try{const n=await clearUnavailableContent(db);status.textContent=n+' unavailable records reset; scan again.'}catch(e){status.textContent=e.message}finally{controls(false)}};
 $('contentStop').onclick=()=>{stop=true;$('contentStop').disabled=true};
 dialog.addEventListener('cancel',e=>{if(busy){e.preventDefault();stop=true}});
 $('contentScan').onclick=async()=>{if(busy)return;stop=false;controls(true);list.replaceChildren();const revision=getRevision();try{const work=()=>scanContent(db,getRows(),{revision,cancelled:()=>stop||revision!==getRevision(),progress:x=>status.textContent=x.checked+' / '+x.total+' checked · '+x.scanned+' newly analyzed'});const r=navigator.locks?await navigator.locks.request('mnemosyne-visual-index-v1',{ifAvailable:true},lock=>lock?work():null):await work();if(!r){status.textContent='Another visual indexing pass is active; try again.';return}
  status.textContent=(r.cancelled?'Paused':'Batch finished')+' · '+r.scanned+' new · '+r.cached+' cached · '+r.skipped+' ineligible · '+r.failed+' unavailable · '+r.deferred+' pending';
  for(const [id,count] of Object.entries(r.counts)){const el=document.createElement('p');el.textContent=VISUAL_LABELS[id]+': '+count;list.append(el)}
  for(const x of r.examples){const row=document.createElement('p'),b=document.createElement('button');row.textContent=x.name+' — '+VISUAL_LABELS[x.id]+' · '+x.evidence;b.textContent='Apply visual tag';b.onclick=async()=>{if(busy||!confirm('Add this suggested visual tag?'))return;controls(true);try{await applyContentLabel(db,x.photoId,x.id,getRevision());await refresh();b.disabled=true;status.textContent='Visual tag added.'}catch(e){status.textContent=e.message}finally{controls(false)}};row.append(b);list.append(row)}
 }catch(e){status.textContent=e.message}finally{controls(false)}}
}
