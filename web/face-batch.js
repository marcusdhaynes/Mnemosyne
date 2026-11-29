import {FACE_PREFIX,FACE_VERSION,validateRegions,detectRegions} from './face-regions.js';
import {eligibleContent} from './visual-content.js';
import {integrityItem,verifyOriginal} from './library-integrity.js';
import {JOURNAL_KEY} from './catalog-journal.js';
export const FACE_RESET='face-regions-reset-v1',BATCH_LIMIT=20,REVIEW_LIMIT=50;
const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const done=t=>new Promise((ok,no)=>{t.oncomplete=ok;t.onabort=()=>no(t.error||Error('Transaction aborted'));t.onerror=()=>no(t.error||Error('Transaction failed'))});
export function planFaces(rows,records,limit=BATCH_LIMIT){
 if(!Number.isInteger(limit)||limit<1||limit>BATCH_LIMIT)throw Error('Invalid face batch limit');
 const pending=[],review=[],counts={eligible:0,pending:0,processed:0,unavailable:0,excluded:0,unassigned:0,reviewPhotos:0};
 for(const p of rows){if(!eligibleContent(p)){counts.excluded++;continue}counts.eligible++;const r=records.get(p.id);
  if(!r||r.version!==FACE_VERSION){counts.pending++;if(pending.length<limit)pending.push(p);continue}
  if(r.status==='unavailable'){counts.unavailable++;continue}counts.processed++;
  const n=r.regions.filter(x=>!x.name).length;if(n){counts.unassigned+=n;counts.reviewPhotos++;if(review.length<REVIEW_LIMIT)review.push({id:p.id,name:p.name,count:n})}
 }
 return {pending,review,counts}
}
export async function batchInventory(db){
 const t=db.transaction('settings'),p=done(t),s=t.objectStore('settings'),records=new Map();
 try{const reset=await req(s.get(FACE_RESET));await new Promise((ok,no)=>{const q=s.openCursor(IDBKeyRange.bound(FACE_PREFIX,FACE_PREFIX+'\uffff'));q.onerror=()=>no(q.error);q.onsuccess=()=>{const c=q.result;if(!c){ok();return}try{const id=String(c.key).slice(FACE_PREFIX.length),v=c.value;if(v?.version===FACE_VERSION&&/^[a-f0-9]{64}$/.test(id))records.set(id,{version:v.version,status:v.status,regions:validateRegions(v.regions)})}catch{}c.continue()}});await p;return {records,reset:reset??null}}catch(e){await p.catch(()=>{});throw e}
}
export async function commitDetected(db,{id,revision,reset,regions,status='complete'}){
 if(!['complete','unavailable'].includes(status))throw Error('Invalid detection status');
 const clean=validateRegions(regions);if(clean.some(r=>r.name||r.source!=='detector')||status==='unavailable'&&clean.length)throw Error('Batch detection may only store unnamed detector regions');
 const t=db.transaction(['photos','settings'],'readwrite'),p=done(t);
 try{const s=t.objectStore('settings'),[photo,journal,old,currentReset]=await Promise.all([req(t.objectStore('photos').get(id)),req(s.get(JOURNAL_KEY)),req(s.get(FACE_PREFIX+id)),req(s.get(FACE_RESET))]);if(!revision||journal?.head!==revision||!eligibleContent(photo)||(currentReset??null)!==reset)throw Error('Library or annotation reset changed; refresh');if(old!==undefined){await p;return false}
  s.add({version:FACE_VERSION,token:crypto.randomUUID(),regions:clean,status},FACE_PREFIX+id);await p;return true;
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}
export async function detectPhoto(db,photo,Detector=globalThis.FaceDetector){
 const item=await integrityItem(db,photo.id);if(await verifyOriginal(photo.id,item.photo,item.original)!=='verified')return {status:'unavailable',regions:[]};
 let bitmap;try{const scale=Math.min(1,768/Math.max(photo.width,photo.height));bitmap=await createImageBitmap(item.original,{resizeWidth:Math.max(1,Math.round(photo.width*scale)),resizeHeight:Math.max(1,Math.round(photo.height*scale)),imageOrientation:'from-image'});return await detectRegions(bitmap,Detector)}catch{return {status:'unavailable',regions:[]}}finally{bitmap?.close()}
}
export async function runFaceBatch({db,rows,revision,cancelled=()=>false,progress=()=>{},inventory=batchInventory,detect=detectPhoto,commit=commitDetected,supported=typeof globalThis.FaceDetector==='function'}){
 if(!supported)return {status:'unsupported',attempted:0,saved:0};
 const {records,reset}=await inventory(db),plan=planFaces(rows,records);let attempted=0,saved=0;
 for(const photo of plan.pending){if(cancelled())break;const r=await detect(db,photo);if(cancelled())break;if(r.status==='unsupported')return {status:'unsupported',attempted,saved};if(r.status==='unavailable')return {status:'unavailable',attempted:attempted+1,saved};
  attempted++;if(await commit(db,{id:photo.id,revision,reset,regions:r.regions,status:'complete'}))saved++;progress({attempted,saved,total:plan.pending.length});await new Promise(r=>setTimeout(r,0))}
 return {status:cancelled()?'paused':'complete',attempted,saved}
}
export function wireFaceBatch({db,getRows,getRevision,openPhoto}){
 const $=id=>document.getElementById(id),dialog=$('faceBatchDialog'),status=$('faceBatchStatus'),list=$('faceBatchReview');let running=false,stop=false,offset=0;
 async function show(){const {records}=await batchInventory(db),plan=planFaces(getRows(),records),c=plan.counts;status.textContent=c.processed+' processed · '+c.pending+' pending · '+c.unassigned+' unnamed regions · '+c.excluded+' excluded';list.replaceChildren();
  for(const item of plan.review){const b=document.createElement('button');b.textContent=item.name+' · '+item.count+' unnamed';b.onclick=async()=>{if(running)return;dialog.close();await openPhoto(item.id);$('findFaces').click()};list.append(b)}
  $('faceBatchScan').disabled=typeof globalThis.FaceDetector!=='function'||!c.pending;$('faceBatchSupport').textContent=typeof globalThis.FaceDetector==='function'?'Local detector exposed by this browser; availability can still fail.':'Automatic detection is not exposed by this browser. Manual face review remains available.';
 }
 $('faceBatchOpen').onclick=()=>{$('peopleOverview').close();dialog.showModal();show().catch(e=>status.textContent=e.message)};
 $('faceBatchRefresh').onclick=()=>{if(!running)show().catch(e=>status.textContent=e.message)};
 $('faceBatchPause').onclick=()=>{stop=true;$('faceBatchPause').disabled=true};
 dialog.addEventListener('cancel',e=>{if(running){e.preventDefault();stop=true}});
 $('faceBatchScan').onclick=async()=>{if(running||!confirm('Detect unnamed face rectangles locally in up to 20 eligible photos? No identities are inferred.'))return;running=true;stop=false;for(const id of ['faceBatchScan','faceBatchClose','faceBatchRefresh'])$(id).disabled=true;$('faceBatchPause').disabled=false;
  try{const revision=getRevision(),work=()=>runFaceBatch({db,rows:getRows(),revision,cancelled:()=>stop||document.hidden||revision!==getRevision(),progress:x=>status.textContent=x.attempted+' / '+x.total+' attempted'});const r=navigator.locks?await navigator.locks.request('mnemosyne-face-batch-v1',{ifAvailable:true},lock=>lock?work():null):await work();await show();status.textContent+=' · '+(r?r.status+' ('+r.saved+' newly saved)':'Another batch is active');
  }catch(e){status.textContent=e.message}finally{running=false;$('faceBatchClose').disabled=$('faceBatchRefresh').disabled=false;$('faceBatchPause').disabled=true;$('faceBatchScan').disabled=typeof globalThis.FaceDetector!=='function'}
 };
}
