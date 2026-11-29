import {streamSha256} from './stream-sha256.js';
import {isPhoto} from './fingerprint.js';
import {isVideo} from './media.js';
import {JOURNAL_KEY,appendChange} from './catalog-journal.js';
const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const done=t=>new Promise((ok,no)=>{t.oncomplete=ok;t.onabort=()=>no(t.error||Error('Transaction aborted'));t.onerror=()=>no(t.error||Error('Transaction failed'))});
export const SOURCE_KEY='tracked-source-inventories-v1',MAX_FILES=10000,MAX_SOURCES=20;
const validPath=p=>typeof p==='string'&&p.length>0&&p.length<=4096&&!p.includes('\\')&&p.split('/').every(x=>x&&x!=='.'&&x!=='..');
const validDigest=id=>typeof id==='string'&&/^[0-9a-f]{64}$/.test(id);
export function folderPaths(files){
 const roots=new Set(),rows=[];
 for(const file of files){const relative=file.webkitRelativePath||'',i=relative.indexOf('/');if(i<=0)throw Error('Select a folder, not loose files');roots.add(relative.slice(0,i));const path=relative.slice(i+1);if(!validPath(path))throw Error('Invalid relative path');rows.push({file,path})}
 if(roots.size!==1)throw Error('Select exactly one nonempty folder');
 return {root:[...roots][0],rows};
}
export function compareInventory(previous,current,known=new Set()){
 const old=new Map(previous.map(r=>[r.path,r])),next=new Map(current.map(r=>[r.path,r]));
 const removed=[],added=[],changed=[],unchanged=[],moved=[],ambiguous=[];
 for(const r of previous)if(!next.has(r.path))removed.push(r);
 for(const r of current){const prior=old.get(r.path);if(!prior)added.push(r);else if(prior.id!==r.id)changed.push({before:prior,after:r});else unchanged.push(r)}
 const group=rows=>{const m=new Map();for(const r of rows){const a=m.get(r.id)||[];a.push(r);m.set(r.id,a)}return m};
 const a=group(added),b=group(removed),allOld=group(previous),allNew=group(current);
 for(const [id,from] of b){const to=a.get(id);if(!to)continue;if(from.length===1&&to.length===1&&allOld.get(id).length===1&&allNew.get(id).length===1)moved.push({from:from[0],to:to[0]});else ambiguous.push({id,from:from.length,to:to.length})}
 return {added,removed,changed,unchanged,moved,ambiguous,known:current.filter(r=>known.has(r.id)).length,unknown:current.filter(r=>!known.has(r.id)).length};
}
export async function inventoryFiles(rows,{digest=streamSha256,cancelled=()=>false,progress=()=>{}}={}){
 if(rows.length>MAX_FILES)throw Error('Folder exceeds 10,000 entries; select a smaller tracked folder');
 const entries=[],paths=new Set();let checked=0,errors=0,ignored=0;
 for(const {file,path} of rows){
  if(cancelled())return {complete:false,entries,checked,errors,ignored};
  if(!validPath(path)||paths.has(path))throw Error('Duplicate or invalid source path');
  paths.add(path);
  if(!isPhoto(file)&&!isVideo(file))ignored++;
  else try{const id=await digest(file);if(!validDigest(id))throw Error('Invalid digest');entries.push({path,id,size:file.size})}catch{errors++}
  checked++;progress({checked,total:rows.length,errors,ignored});await new Promise(r=>setTimeout(r,0));
 }
 return {complete:!errors&&!cancelled(),entries,checked,errors,ignored};
}
export async function sourceSnapshot(db){
 const t=db.transaction(['photos','settings'],'readonly'),p=done(t);
 try{const s=t.objectStore('settings'),[record,journal,keys]=await Promise.all([req(s.get(SOURCE_KEY)),req(s.get(JOURNAL_KEY)),req(t.objectStore('photos').getAllKeys())]);await p;return {record:record||{token:null,sources:[]},catalog:journal?.head??null,known:new Set(keys)}}catch(e){await p.catch(()=>{});throw e}
}
export async function saveSourceScan(db,snapshot,source,entries,{link=false}={}){
 if(!source||typeof source.id!=='string'||!/^[0-9a-f-]{36}$/.test(source.id)||typeof source.name!=='string'||!source.name.trim()||source.name.length>80||!Array.isArray(entries)||entries.length>MAX_FILES)throw Error('Invalid source');
 const paths=new Set();for(const r of entries){if(!validPath(r.path)||!validDigest(r.id)||!Number.isSafeInteger(r.size)||r.size<0||paths.has(r.path))throw Error('Invalid inventory');paths.add(r.path)}
 const t=db.transaction(['photos','settings'],'readwrite'),p=done(t);
 try{
  const settings=t.objectStore('settings'),photos=t.objectStore('photos'),record=await req(settings.get(SOURCE_KEY))||{token:null,sources:[]},journal=await req(settings.get(JOURNAL_KEY));
  if(record.token!==snapshot.record.token||!snapshot.catalog||journal?.head!==snapshot.catalog)throw Error('Catalog or source inventory changed; scan again');
  const prior=record.sources.find(s=>s.id===source.id);if(!prior&&record.sources.length>=MAX_SOURCES)throw Error('Maximum 20 tracked sources');
  const label='Tracked: '+source.name+' ['+source.id+']',changed=new Set();let links=0;
  if(link)for(const r of entries){const photo=await req(photos.get(r.id));if(!photo||photo.size!==r.size)continue;const alias={label,path:r.path};if(!photo.sources.some(s=>s.label===alias.label&&s.path===alias.path)){photo.sources.push(alias);photos.put(photo);changed.add(r.id);links++}}
  const next={id:source.id,name:source.name,root:source.root,scannedAt:Date.now(),entries};
  settings.put({token:crypto.randomUUID(),sources:[...record.sources.filter(s=>s.id!==source.id),next]},SOURCE_KEY);
  if(changed.size)settings.put(appendChange(journal,crypto.randomUUID(),[...changed]),JOURNAL_KEY);
  await p;return {links,source:next};
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}
export function wireSources(db,refresh=async()=>{},syncActions=null){
 const $=id=>document.getElementById(id),dialog=$('sourcesDialog'),status=$('sourcesStatus'),list=$('sourceResults'),picker=$('trackedSourceFolder');
 let snapshot=null,plan=null,running=false,stop=false;
 function controls(v){running=v;for(const id of ['sourceProfile','sourceName','chooseTrackedFolder','closeSources'])$(id).disabled=v;$('saveSourceScan').disabled=v||!plan;$('linkSourceScan').disabled=v||!plan;$('cancelSourceScan').disabled=!v;$('exportSourceScan').disabled=v||!plan;$('syncSourceScan').disabled=v||!plan||!syncActions;$('sourceSyncHistory').disabled=v||!syncActions}
 function clear(){plan=null;list.replaceChildren();controls(false)}
 async function load(){snapshot=await sourceSnapshot(db);const select=$('sourceProfile');select.replaceChildren(new Option('New tracked source',''));for(const s of snapshot.record.sources)select.add(new Option(s.name+' — '+new Date(s.scannedAt).toLocaleDateString(),s.id));$('sourceName').value='';$('sourceName').readOnly=false;clear()}
 $('settingsSources').onclick=async()=>{$('settingsOverview').close();dialog.showModal();controls(true);try{await load();status.textContent='Choose a tracked source or create a new one. Last observed inventories only; unavailable folders are not presumed deleted.'}catch(e){status.textContent=e.message}finally{controls(false)}};
 $('sourceProfile').onchange=()=>{clear();const s=snapshot?.record.sources.find(s=>s.id===$('sourceProfile').value);$('sourceName').value=s?.name||'';$('sourceName').readOnly=!!s;status.textContent=s?'Last successful scan: '+new Date(s.scannedAt).toLocaleString()+' · '+s.entries.length+' media files. Select the same folder.':'Enter a name for the new tracked source.'};
 $('sourceName').oninput=clear;
 $('chooseTrackedFolder').onclick=()=>{if(!$('sourceName').value.trim()){status.textContent='Enter a source name first.';return}picker.click()};
 $('cancelSourceScan').onclick=()=>{stop=true;$('cancelSourceScan').disabled=true};
 dialog.addEventListener('cancel',e=>{if(running){e.preventDefault();stop=true}});
 picker.onchange=async()=>{if(running||!picker.files.length)return;clear();controls(true);stop=false;
  try{const previous=snapshot.record.sources.find(s=>s.id===$('sourceProfile').value),{root,rows}=folderPaths(picker.files),name=$('sourceName').value.trim();if(previous&&!confirm((previous.root!==root?'Folder name changed. ':'')+'Confirm this is the same tracked source, not another folder with a similar name.')){status.textContent='Selection cancelled.';return}
   const result=await inventoryFiles(rows,{cancelled:()=>stop,progress:r=>status.textContent=r.checked+' / '+r.total+' checked · '+r.errors+' errors'});
   if(!result.complete){status.textContent='Incomplete scan; previous inventory retained. '+result.errors+' read errors.';return}
   const source={id:previous?.id||crypto.randomUUID(),name,root},diff=compareInventory(previous?.entries||[],result.entries,snapshot.known);plan={source,entries:result.entries,diff,files:rows};
   const counts=[['New paths',diff.added.length],['No longer observed paths',diff.removed.length],['Changed content at same path',diff.changed.length],['Unchanged paths',diff.unchanged.length],['Possible moves / renames',diff.moved.length],['Ambiguous duplicate moves',diff.ambiguous.length],['Already cataloged files',diff.known],['Not yet cataloged files',diff.unknown]];
   for(const [label,n] of counts){const row=document.createElement('p');row.textContent=label+': '+n;list.append(row)}
   for(const m of diff.moved.slice(0,20)){const row=document.createElement('p');row.textContent=m.from.path+' → '+m.to.path;list.append(row)}
   status.textContent='Preview ready · '+result.entries.length+' media files. No originals changed.';
  }catch(e){status.textContent='Scan failed: '+e.message}finally{picker.value='';controls(false)}
 };
 async function commit(link){if(!plan||running)return;controls(true);try{const r=await saveSourceScan(db,snapshot,plan.source,plan.entries,{link});await refresh();await load();status.textContent='Inventory saved · '+r.links+' new source links. No originals imported or deleted.'}catch(e){plan=null;status.textContent='Save failed: '+e.message}finally{controls(false)}}
 $('syncSourceScan').onclick=async()=>{
  if(!plan||running||!syncActions)return;
  if(!confirm('Import newly discovered media and link exact catalog matches? No original will be removed or overwritten.'))return;
  controls(true);stop=false;
  try{const state=await syncActions.read(),signature=await syncActions.signature(plan.entries),resume=syncActions.canResume(state.job,plan.source,signature);
   const replace=!!state.job&&!resume;
   if(replace&&!confirm('Another unfinished synchronization exists. Start a new scan checkpoint? Already imported media remain safe.'))return;
   const result=await syncActions.run(snapshot,plan,{replace,cancelled:()=>stop,progress:j=>status.textContent=j.cursor+' / '+j.total+' synchronized · '+j.added+' new · '+j.linked+' linked · '+j.unchanged+' unchanged · '+j.needsRecovery+' need recovery'});
   await refresh();await load();status.textContent='Synchronization '+result.state+' · '+result.cursor+' / '+result.total+' processed · '+result.added+' new · '+result.linked+' linked · '+result.unchanged+' unchanged · '+result.needsRecovery+' need recovery'+(result.state==='paused'?'. Reselect the same tracked source to resume.':'');
  }catch(e){plan=null;await refresh().catch(()=>{});await load().catch(()=>{});status.textContent='Synchronization interrupted: '+e.message+'. Reselect the source to resume.'}finally{controls(false)}
 };
 $('sourceSyncHistory').onclick=async()=>{if(running||!syncActions)return;clear();controls(true);try{const state=await syncActions.read();const jobs=[state.job,...state.history].filter(Boolean);for(const j of jobs){const row=document.createElement('p');row.textContent=j.name+' · '+j.state+' · '+j.cursor+'/'+j.total+' · '+j.added+' new · '+j.linked+' linked · '+j.unchanged+' unchanged · '+j.needsRecovery+' need recovery · attempt '+j.attempt+' · '+new Date(j.updated).toLocaleString();list.append(row)}status.textContent=jobs.length?jobs.length+' synchronization records':'No synchronization history.'}catch(e){status.textContent=e.message}finally{controls(false)}};
 $('saveSourceScan').onclick=()=>commit(false);$('linkSourceScan').onclick=()=>commit(true);
 $('exportSourceScan').onclick=()=>{if(!plan)return;const url=URL.createObjectURL(new Blob([JSON.stringify({version:1,source:plan.source,entries:plan.entries,diff:plan.diff},null,2)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='mnemosyne-source-reconciliation.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};
}
