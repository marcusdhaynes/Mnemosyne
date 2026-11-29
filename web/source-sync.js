import {streamSha256} from './stream-sha256.js';
import {optionalMetadata} from './image-metadata.js';
import {visualMetadata} from './visual-fingerprint.js';
import {SOURCE_KEY,MAX_FILES,MAX_SOURCES} from './source-reconciliation.js';
import {JOURNAL_KEY,appendChange} from './catalog-journal.js';
const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const done=t=>new Promise((ok,no)=>{t.oncomplete=ok;t.onabort=()=>no(t.error||Error('Transaction aborted'));t.onerror=()=>no(t.error||Error('Transaction failed'))});
export const SYNC_KEY='tracked-source-sync-v1',HISTORY_LIMIT=20;
const digestPattern=/^[a-f0-9]{64}$/;
export function canonicalEntries(entries){
 if(!Array.isArray(entries)||entries.length>MAX_FILES)throw Error('Invalid inventory length');
 const seen=new Set(),rows=entries.map(r=>{
  if(typeof r.path!=='string'||!r.path||r.path.length>4096||r.path.includes('\\')||r.path.split('/').some(x=>!x||x==='.'||x==='..')||seen.has(r.path)||!digestPattern.test(r.id)||!Number.isSafeInteger(r.size)||r.size<0)throw Error('Invalid inventory entry');
  seen.add(r.path);return {path:r.path,id:r.id,size:r.size}
 });
 return rows.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0)
}
export async function inventorySignature(entries){return streamSha256(new Blob([JSON.stringify(canonicalEntries(entries))]))}
export function canResume(job,source,signature){return !!job&&['running','paused','interrupted','issues'].includes(job.state)&&job.sourceId===source.id&&job.signature===signature}
export function nextCheckpoint(job,status,now){
 if(!job||job.state!=='running'||job.cursor>=job.total||!['added','linked','unchanged','needsRecovery'].includes(status))throw Error('Invalid synchronization checkpoint');
 return {...job,cursor:job.cursor+1,[status]:job[status]+1,updated:now}
}
const empty=()=>({job:null,history:[]});
const archive=(history,job)=>job?[{...job},...history].slice(0,HISTORY_LIMIT):history;
export async function readSync(db){const t=db.transaction('settings'),p=done(t);try{const record=await req(t.objectStore('settings').get(SYNC_KEY));await p;return record||empty()}catch(e){await p.catch(()=>{});throw e}}
export async function startSourceSync(db,snapshot,source,raw,{replace=false}={}){
 const entries=canonicalEntries(raw),signature=await inventorySignature(entries);
 if(!source||typeof source.id!=='string'||!(/^[a-f0-9-]{36}$/).test(source.id)||typeof source.name!=='string'||!source.name.trim()||source.name.length>80||typeof source.root!=='string'||!source.root||source.root.length>4096)throw Error('Invalid tracked source');
 const t=db.transaction('settings','readwrite'),p=done(t);
 try{
  const s=t.objectStore('settings'),record=await req(s.get(SOURCE_KEY))||{token:null,sources:[]},journal=await req(s.get(JOURNAL_KEY)),sync=await req(s.get(SYNC_KEY))||empty();
  if(record.token!==snapshot.record.token||!snapshot.catalog||journal?.head!==snapshot.catalog)throw Error('Catalog or tracked sources changed; scan again');
  const previous=record.sources.find(x=>x.id===source.id);
  if(!previous&&record.sources.length>=MAX_SOURCES)throw Error('Maximum tracked sources reached');
  if(previous&&previous.name!==source.name)throw Error('Tracked source name changed; scan again');
  const resume=canResume(sync.job,source,signature);
  if(sync.job&&['running','paused','interrupted','issues'].includes(sync.job.state)&&!resume&&!replace)throw Error('Another unfinished synchronization exists');
  const token=crypto.randomUUID(),sourceToken=crypto.randomUUID(),now=Date.now();
  const job=resume?{...sync.job,token,sourceToken,state:'running',updated:now,attempt:sync.job.attempt+1}: {token,sourceToken,sourceId:source.id,name:source.name,signature,state:'running',started:now,updated:now,attempt:1,total:entries.length,cursor:0,added:0,linked:0,unchanged:0,needsRecovery:0};
  const history=resume?sync.history:archive(sync.history,sync.job&&['running','paused','interrupted','issues'].includes(sync.job.state)?{...sync.job,state:'superseded'}:null);
  s.put({token:sourceToken,sources:[...record.sources.filter(x=>x.id!==source.id),{...source,entries,scannedAt:now}]},SOURCE_KEY);
  s.put({job,history},SYNC_KEY);await p;return job;
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}
export async function commitSourceFile(db,token,index,entry,file,prepared={}){
 if(!(file instanceof Blob)||file.size!==entry.size||await streamSha256(file)!==entry.id)throw Error('Source file changed after preview; rescan');
 const t=db.transaction(['photos','originals','thumbs','settings'],'readwrite'),p=done(t);
 try{
  const s=t.objectStore('settings'),sync=await req(s.get(SYNC_KEY)),sources=await req(s.get(SOURCE_KEY)),journal=await req(s.get(JOURNAL_KEY)),job=sync?.job;
  if(!job||job.token!==token||job.state!=='running'||job.cursor!==index||sources?.token!==job.sourceToken||!journal?.head)throw Error('Synchronization changed in another tab; reselect source');
  const profile=sources.sources.find(x=>x.id===job.sourceId),expected=profile?.entries[index];
  if(!expected||expected.id!==entry.id||expected.path!==entry.path||expected.size!==entry.size)throw Error('Unexpected synchronization entry');
  const photos=t.objectStore('photos'),originals=t.objectStore('originals'),old=await req(photos.get(entry.id)),existing=await req(originals.get(entry.id)),alias={label:'Tracked: '+profile.name+' ['+profile.id+']',path:entry.path};
  let status,changed=false;
  if(old){
   if(old.size!==entry.size||!(existing instanceof Blob)||existing.size!==entry.size)status='needsRecovery';
   else if(old.sources.some(x=>x.label===alias.label&&x.path===alias.path))status='unchanged';
   else{photos.put({...old,sources:[...old.sources,alias]});changed=true;status='linked'}
  }else if(existing!==undefined)status='needsRecovery';
  else{
   const {thumb,info,date,dateSource}=prepared;
   if(!info||!Number.isFinite(date)||typeof dateSource!=='string')throw Error('New media requires prepared metadata; rescan');
   const photo={id:entry.id,name:file.name||entry.path.split('/').at(-1),size:file.size,type:file.type,date,dateSource,imported:Date.now(),sources:[alias],albums:[],primary:null,tags:[],favorite:false,trashed:false,kind:info.kind==='video'?'video':'photo',durationMs:info.durationMs??null,width:info.width??null,height:info.height??null,...optionalMetadata(info),...visualMetadata(info)};
   photos.add(photo);originals.add(file,entry.id);if(thumb)t.objectStore('thumbs').add(thumb,entry.id);changed=true;status='added';
  }
  const next=nextCheckpoint(job,status,Date.now());s.put({...sync,job:next},SYNC_KEY);if(changed)s.put(appendChange(journal,crypto.randomUUID(),[entry.id]),JOURNAL_KEY);await p;return next;
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}
export async function finishSourceSync(db,token,state){
 if(!['finished','paused','interrupted','issues'].includes(state))throw Error('Invalid state');
 const t=db.transaction('settings','readwrite'),p=done(t);
 try{const s=t.objectStore('settings'),sync=await req(s.get(SYNC_KEY)),job=sync?.job;
  if(!job||job.token!==token||job.state!=='running')throw Error('Synchronization changed in another tab');
  if(state==='finished'&&job.cursor!==job.total)throw Error('Incomplete synchronization');
  const final={...job,state,updated:Date.now()},closed=state==='finished'||state==='issues'&&job.cursor===job.total;
  s.put(closed?{job:null,history:archive(sync.history,final)}:{...sync,job:final},SYNC_KEY);await p;return final;
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}
export async function synchronizeSource(db,snapshot,plan,prepare,{cancelled=()=>false,progress=()=>{},replace=false}={}){
 const entries=canonicalEntries(plan.entries),files=new Map(plan.files.map(x=>[x.path,x.file]));
 let job=await startSourceSync(db,snapshot,plan.source,entries,{replace});
 try{
  progress(job);
  for(let i=job.cursor;i<entries.length;i++){
   if(cancelled())break;
   const entry=entries[i],file=files.get(entry.path);if(!file)throw Error('Reselect source folder');
   // Prepare only if not currently cataloged. A concurrent purge causes a safe interruption.
   const t=db.transaction('photos'),p=done(t),existing=await req(t.objectStore('photos').get(entry.id));await p;
   const prepared=existing?{}:await prepare(file);
   if(cancelled())break;
   job=await commitSourceFile(db,job.token,i,entry,file,prepared);progress(job);
   await new Promise(r=>setTimeout(r,0));
  }
  return await finishSourceSync(db,job.token,cancelled()?'paused':job.needsRecovery?'issues':'finished');
 }catch(e){try{await finishSourceSync(db,job.token,'interrupted')}catch{}throw e}
}
