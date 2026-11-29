import {streamSha256} from './stream-sha256.js';
import {JOURNAL_KEY} from './catalog-journal.js';
const request=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const complete=t=>new Promise((ok,no)=>{t.oncomplete=ok;t.onabort=()=>no(t.error||Error('Transaction aborted'));t.onerror=()=>no(t.error||Error('Transaction failed'))});
const validId=id=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id);
const stores=['photos','originals','thumbs','settings'];
export async function integrityInventory(db){
 const t=db.transaction(stores,'readonly'),finished=complete(t);
 try{
  const [photos,originals,thumbs,journal]=await Promise.all([
   ...stores.slice(0,3).map(s=>request(t.objectStore(s).getAllKeys())),
   request(t.objectStore('settings').get(JOURNAL_KEY))
  ]);
  await finished;
  return {photos,originals,thumbs,token:journal?.head??null};
 }catch(e){await finished.catch(()=>{});throw e}
}
export async function integrityItem(db,id){
 const t=db.transaction(['photos','originals'],'readonly'),finished=complete(t);
 try{const [photo,original]=await Promise.all(['photos','originals'].map(s=>request(t.objectStore(s).get(id))));await finished;return {photo,original}}
 catch(e){await finished.catch(()=>{});throw e}
}
export async function verifyOriginal(id,photo,original,digest=streamSha256){
 if(!validId(id)||!photo||photo.id!==id||!Number.isSafeInteger(photo.size)||photo.size<0)return 'invalid-catalog';
 if(original===undefined)return 'missing-original';
 if(!(original instanceof Blob))return 'invalid-original';
 if(original.size!==photo.size)return 'size-mismatch';
 try{return await digest(original)===id?'verified':'digest-mismatch'}catch{return 'unreadable-original'}
}
const sameKeys=(a,b)=>a.length===b.length&&a.every((v,i)=>typeof v==='string'&&v===b[i]);
export async function scanIntegrity({inventory,read,digest=streamSha256,cancelled=()=>false,onProgress=()=>{},yieldControl=()=>new Promise(r=>setTimeout(r,0)),sampleLimit=100}){
 if(!Number.isInteger(sampleLimit)||sampleLimit<0||sampleLimit>1000)throw Error('Invalid sample limit');
 const start=await inventory(),photoKeys=new Set(start.photos),counts={},samples=[];
 let checked=0,verified=0,issues=0;
 const record=(kind,id)=>{counts[kind]=(counts[kind]||0)+1;issues++;if(samples.length<sampleLimit)samples.push({kind,id:typeof id==='string'?id.slice(0,128):'(non-string key)'})};
 const total=start.photos.length;
 const progress=()=>onProgress({checked,total,verified,issues});
 for(const id of start.originals)if(!photoKeys.has(id))record('orphan-original',id);
 for(const id of start.thumbs)if(!photoKeys.has(id))record('orphan-thumbnail',id);
 progress();
 for(const id of start.photos){
  if(cancelled())break;
  let result;
  try{const {photo,original}=await read(id);result=await verifyOriginal(id,photo,original,digest)}catch{result='unreadable-record'}
  if(result==='verified')verified++;else record(result,id);
  checked++;progress();
  if(checked%16===0)await yieldControl();
 }
 const stopped=cancelled()||checked!==total;
 const end=await inventory();
 const changed=!start.token||start.token!==end.token||!['photos','originals','thumbs'].every(s=>sameKeys(start[s],end[s]));
 return {state:stopped?'cancelled':changed?'changed':issues?'issues':'clean',checked,total,verified,issues,counts,samples,omitted:issues-samples.length};
}
export function wireIntegrity(db){
 const $=id=>document.getElementById(id),dialog=$('integrityDialog'),status=$('integrityStatus'),bar=$('integrityProgress'),list=$('integrityIssues');
 let running=false,stop=false,report=null;
 const update=({checked,total,verified,issues})=>{bar.max=Math.max(total,1);bar.value=checked;status.textContent=checked+' / '+total+' checked · '+verified+' verified · '+issues+' issues'};
 $('settingsIntegrity').onclick=()=>{ $('settingsOverview').close();dialog.showModal() };
 $('cancelIntegrity').onclick=()=>{stop=true;$('cancelIntegrity').disabled=true};
 dialog.addEventListener('cancel',e=>{if(running){e.preventDefault();stop=true;$('cancelIntegrity').disabled=true}});
 $('startIntegrity').onclick=async()=>{
  if(running)return;running=true;stop=false;report=null;list.replaceChildren();$('saveIntegrity').disabled=true;$('startIntegrity').disabled=$('closeIntegrity').disabled=true;$('cancelIntegrity').disabled=false;status.textContent='Reading library inventory…';bar.value=0;
  try{
   report=await scanIntegrity({inventory:()=>integrityInventory(db),read:id=>integrityItem(db,id),cancelled:()=>stop,onProgress:update});
   const labels={clean:'Complete — no original-integrity issues found.',issues:'Complete — issues found. No files changed.',changed:'Library changed during scan; results are not conclusive. Run again.',cancelled:'Cancelled — partial results only.'};
   status.textContent=labels[report.state]+' '+report.checked+' / '+report.total+' checked · '+report.verified+' verified · '+report.issues+' issues';
   for(const [kind,count] of Object.entries(report.counts)){const row=document.createElement('p');row.textContent=kind+': '+count;list.append(row)}
   if(report.omitted){const row=document.createElement('p');row.textContent='Report includes first '+report.samples.length+' issue IDs; '+report.omitted+' additional issues counted.';list.append(row)}
   $('saveIntegrity').disabled=false;
  }catch(e){status.textContent='Scan failed: '+e.message}
  finally{running=false;$('startIntegrity').disabled=$('closeIntegrity').disabled=false;$('cancelIntegrity').disabled=true}
 };
 $('saveIntegrity').onclick=()=>{if(!report)return;const blob=new Blob([JSON.stringify({version:1,...report},null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='mnemosyne-integrity-report.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};
}
