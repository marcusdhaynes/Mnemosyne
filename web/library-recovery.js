import {streamSha256} from './stream-sha256.js';
import {verifyOriginal} from './library-integrity.js';
import {JOURNAL_KEY,appendChange} from './catalog-journal.js';
const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const done=t=>new Promise((ok,no)=>{t.oncomplete=ok;t.onabort=()=>no(t.error||Error('Transaction aborted'));t.onerror=()=>no(t.error||Error('Transaction failed'))});
const stores=['photos','originals','settings'];
export const QUARANTINE='recovery-quarantine-v1:';
export const MAX_MATCHES=100,MAX_FILES=10000;
export async function recoverySnapshot(db,id){
 const t=db.transaction(stores,'readonly'),p=done(t);
 try{const [photo,original,journal]=await Promise.all([req(t.objectStore('photos').get(id)),req(t.objectStore('originals').get(id)),req(t.objectStore('settings').get(JOURNAL_KEY))]);await p;return {photo,original,token:journal?.head??null}}
 catch(e){await p.catch(()=>{});throw e}
}
export function recoverable(status){return ['missing-original','size-mismatch','digest-mismatch'].includes(status)}
export async function assessCandidate(file,read,digest=streamSha256){
 if(!(file instanceof Blob))throw Error('Not a file');
 const id=await digest(file),snapshot=await read(id);
 if(!snapshot.photo)return {id,status:'no-catalog-match'};
 if(await verifyOriginal(id,snapshot.photo,file,digest)!=='verified')return {id,status:'invalid-candidate'};
 const status=await verifyOriginal(id,snapshot.photo,snapshot.original,digest);
 return {id,status,photoName:snapshot.photo.name};
}
export async function findRecoveryCandidates(files,read,{digest=streamSha256,cancelled=()=>false,progress=()=>{},maxFiles=MAX_FILES,maxMatches=MAX_MATCHES}={}){
 if(!Number.isInteger(maxFiles)||maxFiles<1||maxFiles>MAX_FILES||!Number.isInteger(maxMatches)||maxMatches<1||maxMatches>MAX_MATCHES)throw Error('Invalid recovery bounds');
 let checked=0,errors=0,skipped=0,limited=false;const matches=[],seen=new Set();
 for await(const file of files){
  if(cancelled())break;
  if(checked>=maxFiles||matches.length>=maxMatches){limited=true;break}
  checked++;
  try{const result=await assessCandidate(file,read,digest);if(recoverable(result.status)&&!seen.has(result.id)){seen.add(result.id);matches.push({...result,file})}else skipped++}
  catch{errors++}
  progress({checked,matches:matches.length,errors,skipped});
  await new Promise(r=>setTimeout(r,0));
 }
 return {checked,errors,skipped,matches,limited,cancelled:cancelled()};
}
// Hash outside the transaction; fence all application writes with the catalog revision.
// The Blob is immutable, and the same exact verified object is written.
export async function restoreCandidate(db,id,file,{allowDamaged=false}={}){
 const snap=await recoverySnapshot(db,id);
 if(!snap.token||await verifyOriginal(id,snap.photo,file)!=='verified')return {id,status:'invalid-candidate'};
 const current=await verifyOriginal(id,snap.photo,snap.original);
 if(!recoverable(current))return {id,status:current==='verified'?'already-healthy':'not-recoverable'};
 if(current!=='missing-original'&&!allowDamaged)return {id,status:'replacement-not-authorized'};
 const t=db.transaction(stores,'readwrite'),p=done(t);
 try{
  const settings=t.objectStore('settings'),originals=t.objectStore('originals'),photo=await req(t.objectStore('photos').get(id)),journal=await req(settings.get(JOURNAL_KEY));
  if(journal?.head!==snap.token||!photo||photo.id!==id||photo.size!==file.size){await p;return {id,status:'catalog-changed'}}
  const existing=await req(originals.get(id));
  // Supported application writes always advance the journal. Also reject changed presence/size.
  if((existing===undefined)!==(snap.original===undefined)||existing?.size!==snap.original?.size){await p;return {id,status:'catalog-changed'}}
  let quarantineKey=null;
  if(current!=='missing-original'){
   if(!(existing instanceof Blob)){await p;return {id,status:'not-recoverable'}}
   quarantineKey=QUARANTINE+id+':'+crypto.randomUUID();
   settings.add({id,blob:existing,recoveredAt:Date.now()},quarantineKey);
  }
  originals.put(file,id);
  settings.put(appendChange(journal,crypto.randomUUID(),[id]),JOURNAL_KEY);
  await p;return {id,status:'restored',quarantineKey};
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}
export async function quarantineKeys(db){
 const t=db.transaction('settings','readonly'),p=done(t);
 try{const keys=await req(t.objectStore('settings').getAllKeys(IDBKeyRange.bound(QUARANTINE,QUARANTINE+'\uffff')));await p;return keys}
 catch(e){await p.catch(()=>{});throw e}
}
export async function quarantineItem(db,key){
 if(typeof key!=='string'||!key.startsWith(QUARANTINE))throw Error('Invalid quarantine key');
 const t=db.transaction('settings','readonly'),p=done(t);try{const item=await req(t.objectStore('settings').get(key));await p;return item}catch(e){await p.catch(()=>{});throw e}
}
export function wireRecovery(db,refresh=async()=>{}){
 const $=id=>document.getElementById(id),dialog=$('recoveryDialog'),status=$('recoveryStatus'),list=$('recoveryMatches');
 let running=false,stop=false,plan=[];
 function controls(value){running=value;for(const id of ['chooseRecoveryFiles','chooseRecoveryFolder','closeRecovery','showQuarantine'])$(id).disabled=value;$('applyRecovery').disabled=value||!plan.length;$('stopRecovery').disabled=!value}
 function download(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
 $('settingsRecovery').onclick=()=>{$('settingsOverview').close();dialog.showModal()};
 $('chooseRecoveryFiles').onclick=()=>$('recoveryFiles').click();
 $('chooseRecoveryFolder').onclick=()=>$('recoveryFolder').click();
 $('stopRecovery').onclick=()=>{stop=true;$('stopRecovery').disabled=true};
 dialog.addEventListener('cancel',e=>{if(running){e.preventDefault();stop=true;$('stopRecovery').disabled=true}});
 async function scan(input){
  if(running||!input.files.length)return;stop=false;plan=[];list.replaceChildren();controls(true);
  try{const result=await findRecoveryCandidates(input.files,id=>recoverySnapshot(db,id),{cancelled:()=>stop,progress:r=>status.textContent=r.checked+' checked · '+r.matches+' recovery matches · '+r.errors+' read errors'});
   plan=result.cancelled?[]:result.matches;
   for(const item of plan){const row=document.createElement('p');row.textContent=(item.photoName||item.id)+' — '+item.status;list.append(row)}
   status.textContent=(result.cancelled?'Cancelled; no changes made. ':result.limited?'Scan limit reached; select remaining files separately. ':'Preview ready. ')+result.checked+' checked · '+plan.length+' exact recovery matches · '+result.errors+' read errors';
  }catch(e){status.textContent='Preview failed: '+e.message}
  finally{input.value='';controls(false)}
 }
 for(const id of ['recoveryFiles','recoveryFolder'])$(id).onchange=e=>scan(e.target);
 $('applyRecovery').onclick=async()=>{
  if(running||!plan.length)return;
  if(!confirm('Restore '+plan.length+' exact-match originals? Damaged stored copies will be retained in local quarantine. Healthy originals and catalog metadata will not be replaced.'))return;
  controls(true);stop=false;const items=plan;plan=[];let restored=0,skipped=0,failed=0;list.replaceChildren();
  try{for(const item of items){if(stop)break;let outcome;try{outcome=await restoreCandidate(db,item.id,item.file,{allowDamaged:true});if(outcome.status==='restored')restored++;else skipped++}catch(e){failed++;outcome={status:'failed: '+e.message}}
    const row=document.createElement('p');row.textContent=(item.photoName||item.id)+' — '+outcome.status;list.append(row);status.textContent=restored+' restored · '+skipped+' skipped · '+failed+' failed';await new Promise(r=>setTimeout(r,0))}
   await refresh();status.textContent=(stop?'Stopped. ':'Recovery finished. ')+restored+' restored · '+skipped+' skipped · '+failed+' failed · '+(items.length-restored-skipped-failed)+' not attempted';
  }catch(e){status.textContent='Recovery interrupted: '+e.message}
  finally{controls(false)}
 };
 $('showQuarantine').onclick=async()=>{if(running)return;plan=[];controls(true);list.replaceChildren();
  try{const keys=await quarantineKeys(db);let page=0;function renderPage(){list.replaceChildren();status.textContent=keys.length+' retained damaged originals. Quarantine is not included in normal backup.';
   for(const key of keys.slice(page*100,(page+1)*100)){const b=document.createElement('button');b.textContent='Download damaged copy '+key.slice(QUARANTINE.length,QUARANTINE.length+12);b.onclick=async()=>{try{const item=await quarantineItem(db,key);if(!(item?.blob instanceof Blob))throw Error('Copy unavailable');download(item.blob,'damaged-'+key.slice(QUARANTINE.length).replace(':','-')+'.bin')}catch(e){status.textContent=e.message}};list.append(b)}
   for(const [label,delta] of [['Previous',-1],['Next',1]]){const b=document.createElement('button');b.textContent=label;b.disabled=page+delta<0||(page+delta)*100>=keys.length;b.onclick=()=>{page+=delta;renderPage()};if(keys.length>100)list.append(b)}
   }renderPage();
  }catch(e){status.textContent='Quarantine unavailable: '+e.message}finally{controls(false)}
 };
}
