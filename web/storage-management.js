import {readBudget,enforceBudget,BUDGET_CHOICES,nextCacheRevision,ACCESS_PREFIX} from './persistent-thumbnail-budget.js';
import {verifyOriginal} from './library-integrity.js';
import {JOURNAL_KEY} from './catalog-journal.js';
import {QUARANTINE} from './library-recovery.js';
const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const done=t=>new Promise((ok,no)=>{t.oncomplete=ok;t.onabort=()=>no(t.error||Error('Transaction aborted'));t.onerror=()=>no(t.error||Error('Transaction failed'))});
const scan=(store,visit,range)=>new Promise((ok,no)=>{const r=store.openCursor(range);r.onerror=()=>no(r.error);r.onsuccess=()=>{try{const c=r.result;if(!c){ok();return}visit(c.value,c.key);c.continue()}catch(e){no(e)}}});
const bytes=v=>v instanceof Blob?v.size:0;
const sizeValid=n=>Number.isSafeInteger(n)&&n>=0;
export function summarizeCatalog(rows){
 let catalogBytes=0,trashBytes=0,referenceBytes=0,references=0,additionalReferences=0,estimatedAvoidedBytes=0;
 const sources=new Map();
 for(const p of rows){
  const size=sizeValid(p.size)?p.size:0;catalogBytes+=size;if(p.trashed)trashBytes+=size;
  const aliases=new Set(),labels=new Set();
  for(const s of Array.isArray(p.sources)?p.sources:[]){if(typeof s?.label!=='string'||typeof s.path!=='string')continue;const key=JSON.stringify([s.label,s.path]);if(aliases.has(key))continue;aliases.add(key);labels.add(s.label);
   const group=sources.get(s.label)||{label:s.label,files:0,references:0,referenceBytes:0,uniqueBytes:0};group.references++;group.referenceBytes+=size;sources.set(s.label,group)}
  for(const label of labels){const group=sources.get(label);group.files++;group.uniqueBytes+=size}
  references+=aliases.size;referenceBytes+=aliases.size*size;additionalReferences+=Math.max(0,aliases.size-1);estimatedAvoidedBytes+=Math.max(0,aliases.size-1)*size;
 }
 return {catalogBytes,trashBytes,references,referenceBytes,additionalReferences,estimatedAvoidedBytes,sources:[...sources.values()].sort((a,b)=>b.uniqueBytes-a.uniqueBytes||a.label.localeCompare(b.label))};
}
export async function analyzeStorage(db){
 const t=db.transaction(['photos','originals','thumbs','settings'],'readonly'),p=done(t);
 try{
  const rows=[],ids=new Set(),originalIds=new Set(),thumbIds=new Set();
  let originalBytes=0,thumbnailBytes=0,orphanOriginalBytes=0,orphanThumbnailBytes=0,quarantineBytes=0,quarantineCount=0,invalidOriginals=0,invalidThumbnails=0;
  await scan(t.objectStore('photos'),(v,k)=>{rows.push(v);ids.add(k)});
  // Cursor requests must remain in the same active transaction.
  await Promise.all([
   scan(t.objectStore('originals'),(v,k)=>{originalIds.add(k);originalBytes+=bytes(v);if(!ids.has(k))orphanOriginalBytes+=bytes(v);if(!(v instanceof Blob))invalidOriginals++}),
   scan(t.objectStore('thumbs'),(v,k)=>{thumbIds.add(k);thumbnailBytes+=bytes(v);if(!ids.has(k))orphanThumbnailBytes+=bytes(v);if(!(v instanceof Blob))invalidThumbnails++}),
   scan(t.objectStore('settings'),v=>{quarantineCount++;quarantineBytes+=bytes(v?.blob)},IDBKeyRange.bound(QUARANTINE,QUARANTINE+'\uffff'))
  ]);
  await p;
  return {...summarizeCatalog(rows),mediaCount:ids.size,originalCount:originalIds.size,thumbnailCount:thumbIds.size,originalBytes,thumbnailBytes,orphanOriginalBytes,orphanThumbnailBytes,quarantineBytes,quarantineCount,invalidOriginals,invalidThumbnails,missingOriginals:[...ids].filter(id=>!originalIds.has(id)).length,missingThumbnails:[...ids].filter(id=>!thumbIds.has(id)).length,orphanOriginals:[...originalIds].filter(id=>!ids.has(id)).length,orphanThumbnails:[...thumbIds].filter(id=>!ids.has(id)).length};
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}
export function validThumbnail(v){return v instanceof Blob&&v.size>0&&v.size<=2*1024*1024&&['image/png','image/jpeg','image/webp'].includes(v.type)}
export function cacheDecision(old,next){
 if(!validThumbnail(next))return 'unavailable';
 if(!validThumbnail(old))return 'regenerate';
 return next.size<old.size?'compact':'keep';
}
export async function cacheSnapshot(db,id){
 const t=db.transaction(['photos','originals','thumbs','settings']),p=done(t);
 try{const [photo,original,thumb,journal]=await Promise.all([...['photos','originals','thumbs'].map(s=>req(t.objectStore(s).get(id))),req(t.objectStore('settings').get(JOURNAL_KEY))]);await p;return {photo,original,thumb,token:journal?.head??null}}
 catch(e){await p.catch(()=>{});throw e}
}
export async function maintainThumbnail(db,id,generate,{compact=false}={}){
 const snap=await cacheSnapshot(db,id);
 if(!snap.photo)return {status:'missing-record',saved:0};
 if(!compact&&validThumbnail(snap.thumb))return {status:'keep',saved:0};
 if(!snap.token||await verifyOriginal(id,snap.photo,snap.original)!=='verified')return {status:'unverified-original',saved:0};
 const next=await generate(snap.original,snap.photo),decision=cacheDecision(snap.thumb,next);
 if(decision==='keep'||decision==='unavailable')return {status:decision,saved:0};
 const t=db.transaction(['photos','thumbs','settings'],'readwrite'),p=done(t);
 try{
  const store=t.objectStore('thumbs'),[photo,current,journal]=await Promise.all([req(t.objectStore('photos').get(id)),req(store.get(id)),req(t.objectStore('settings').get(JOURNAL_KEY))]);
  if(!photo||journal?.head!==snap.token||current?.size!==snap.thumb?.size||current?.type!==snap.thumb?.type){await p;return {status:'changed',saved:0}}
  const fresh=cacheDecision(current,next);if(fresh==='keep'||fresh==='unavailable'){await p;return {status:fresh,saved:0}}
  store.put(next,id);nextCacheRevision(t.objectStore('settings'));await p;return {status:fresh,saved:Math.max(0,bytes(current)-next.size)};
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}
export async function removeOrphanThumbnails(db){
 const t=db.transaction(['photos','thumbs','settings'],'readwrite'),p=done(t);
 let removed=0,saved=0;
 try{
  const ids=new Set(await req(t.objectStore('photos').getAllKeys())),store=t.objectStore('thumbs');
  await new Promise((ok,no)=>{const r=store.openCursor();r.onerror=()=>no(r.error);r.onsuccess=()=>{const c=r.result;if(!c){ok();return}if(!ids.has(c.key)){removed++;saved+=bytes(c.value);t.objectStore('settings').delete(ACCESS_PREFIX+c.key);c.delete()}c.continue()}});
  if(removed)nextCacheRevision(t.objectStore('settings'));
  await p;return {removed,saved};
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}
export async function maintainCache(db,generate,{compact=false,cancelled=()=>false,progress=()=>{}}={}){
 const t=db.transaction('photos'),p=done(t),ids=await req(t.objectStore('photos').getAllKeys());await p;
 const counts={};let checked=0,saved=0;
 for(const id of ids){if(cancelled())break;let result;try{result=await maintainThumbnail(db,id,generate,{compact})}catch{result={status:'error',saved:0}}counts[result.status]=(counts[result.status]||0)+1;saved+=result.saved;checked++;progress({checked,total:ids.length,counts,saved});await new Promise(r=>setTimeout(r,0))}
 return {checked,total:ids.length,counts,saved,cancelled:checked<ids.length};
}
export function wireStorage(db,generate,refresh=async()=>{}){
 const $=id=>document.getElementById(id),dialog=$('storageDialog'),status=$('storageStatus'),list=$('storageDetails'),sources=$('storageSources');
 let running=false,stop=false,last=null;
 const fmt=n=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KiB':n<1073741824?(n/1048576).toFixed(1)+' MiB':(n/1073741824).toFixed(2)+' GiB';
 function controls(v){running=v;for(const id of ['refreshStorage','repairCache','compactCache','cleanOrphanCache','closeStorage','saveThumbnailBudget','thumbnailBudget'])$(id).disabled=v;$('stopCache').disabled=!v;$('exportStorage').disabled=v||!last}
 async function display(){
  last=await analyzeStorage(db);$('thumbnailBudget').value=String(await readBudget(db));let quota=null;try{quota=await navigator.storage?.estimate?.()||null}catch{}
  last.quota=quota?{usage:quota.usage??null,quota:quota.quota??null}:null;
  list.replaceChildren();sources.replaceChildren();
  for(const [label,value] of [['Stored originals',fmt(last.originalBytes)],['Thumbnail cache',fmt(last.thumbnailBytes)],['Retained damaged copies',fmt(last.quarantineBytes)],['Cataloged media',last.mediaCount],['Cataloged Trash bytes',fmt(last.trashBytes)],['Historical source references',last.references],['Estimated duplicate copies avoided',fmt(last.estimatedAvoidedBytes)],['Missing originals',last.missingOriginals],['Missing thumbnails',last.missingThumbnails],['Orphan originals (retained)',last.orphanOriginals],['Orphan thumbnails',last.orphanThumbnails],['Browser origin usage',sizeValid(quota?.usage)?fmt(quota.usage):'Unavailable'],['Browser origin quota',sizeValid(quota?.quota)?fmt(quota.quota):'Unavailable']]){const row=document.createElement('p');row.textContent=label+': '+value;list.append(row)}
  for(const s of last.sources.slice(0,100)){const row=document.createElement('p');row.textContent=s.label+' · '+s.files+' unique media · '+fmt(s.uniqueBytes)+' referenced';sources.append(row)}
  if(last.sources.length>100){const row=document.createElement('p');row.textContent='Additional sources in downloaded report.';sources.append(row)}
 }
 $('settingsStorage').onclick=async()=>{$('settingsOverview').close();dialog.showModal();await reload()};
 async function reload(){if(running)return;controls(true);try{await display();status.textContent='Storage analysis ready.'}catch(e){status.textContent=e.message}finally{controls(false)}}
 $('refreshStorage').onclick=reload;
 $('saveThumbnailBudget').onclick=async()=>{if(running)return;const mib=Number($('thumbnailBudget').value);if(!BUDGET_CHOICES.includes(mib))return;if(mib&&!confirm('Apply the thumbnail-only storage budget? Old cached previews may be removed; original files remain unchanged.'))return;controls(true);try{const r=await enforceBudget(db,{mib});await refresh();await display();status.textContent=mib?'Budget applied · '+r.removed+' thumbnails evicted · '+fmt(r.freed)+' freed':'Thumbnail storage budget disabled.'}catch(e){status.textContent=e.message}finally{controls(false)}};
 $('stopCache').onclick=()=>{stop=true;$('stopCache').disabled=true};
 dialog.addEventListener('cancel',e=>{if(running){e.preventDefault();stop=true}});
 async function run(compact){if(running)return;controls(true);stop=false;try{const result=await maintainCache(db,generate,{compact,cancelled:()=>stop,progress:r=>status.textContent=r.checked+' / '+r.total+' checked · '+fmt(r.saved)+' cache savings'});await enforceBudget(db);await refresh();await display();status.textContent=(result.cancelled?'Paused':'Finished')+' · '+result.checked+' / '+result.total+' checked · '+Object.entries(result.counts).map(([k,v])=>v+' '+k).join(' · ')+' · '+fmt(result.saved)+' reduced cache bytes'}catch(e){status.textContent='Cache maintenance interrupted: '+e.message}finally{controls(false)}}
 $('repairCache').onclick=()=>run(false);
 $('compactCache').onclick=()=>run(true);
 $('cleanOrphanCache').onclick=async()=>{if(running||!confirm('Remove only thumbnail cache entries without a catalog record? Original media and quarantine will be retained.'))return;controls(true);try{const r=await removeOrphanThumbnails(db);await refresh();await display();status.textContent=r.removed+' orphan thumbnails removed · '+fmt(r.saved)+' freed'}catch(e){status.textContent=e.message}finally{controls(false)}};
 $('exportStorage').onclick=()=>{if(!last)return;const url=URL.createObjectURL(new Blob([JSON.stringify({version:1,...last},null,2)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='mnemosyne-storage-report.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};
}
