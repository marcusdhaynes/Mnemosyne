import {managedAssetPrefix,managedCredentialKey,managedJobKind} from './managed-config.js';
import {collectRecognition,recognitionExists,restoreRecognition} from './recognition-backup.js';
import {isVideo} from './media.js';
import {ADVANCED_KEY,validatePresets} from './advanced-search.js';
import {PEOPLE_KEY,validatePeopleGroups,peopleMutation} from './people-groups.js';
import {EVENT_KEY,validateEvents,eventMutation} from './timeline.js';
import {VISUAL_JOB_KEY,VISUAL_BATCH,beginVisualJob,advanceVisualJob,finishVisualJob,visualBatch} from './visual-index-job.js';
import {GROUP_REVIEW_KEY,reviewHistory} from './visual-groups.js';
import {visualMetadata} from './visual-fingerprint.js';
import {optionalMetadata} from './image-metadata.js';
import {IMPORT_KEY,BATCH_FILES,BATCH_BYTES,beginSession,advanceSession,endSession} from './import-session.js';
import {JOURNAL_KEY,appendChange,changesSince} from './catalog-journal.js';
import {SMART_KEY,validateSmart,smartMutation} from './smart-collections.js';
import {RULES_KEY,validateRules,confirmEntry} from './filing-rules.js';
import {checkedIds,normalizeAction,applyAction,undoPatch,UNDO_KEY} from './bulk-organize.js';
import {albumMutation,removeAlbumMembership} from './album-tree.js';
const req=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});const done=t=>new Promise((resolve,reject)=>{t.oncomplete=resolve;t.onabort=()=>reject(t.error||new Error('Transaction aborted'));t.onerror=()=>reject(t.error)});
export async function openLibrary(){const r=indexedDB.open('iris-library-v1',2);r.onupgradeneeded=e=>{const d=r.result;if(e.oldVersion===0){d.createObjectStore('photos',{keyPath:'id'});d.createObjectStore('originals');d.createObjectStore('thumbs');d.createObjectStore('albums',{keyPath:'id'});d.createObjectStore('settings')}if(e.oldVersion===1){const cursor=r.transaction.objectStore('photos').openCursor();cursor.onsuccess=()=>{const c=cursor.result;if(!c)return;const row=c.value;if(row.kind===undefined)c.update({...row,kind:isVideo(row)?'video':'photo'});c.continue()}}r.transaction.objectStore('settings').put({head:crypto.randomUUID(),batches:[]},JOURNAL_KEY)};const db=await new Promise((resolve,reject)=>{let blocked=false;r.onblocked=()=>{blocked=true;reject(Error('Close other Mnemosyne tabs and reload to upgrade the library safely.'))};r.onerror=()=>reject(r.error);r.onsuccess=()=>{if(blocked)r.result.close();else resolve(r.result)}});db.onversionchange=()=>db.close();return db}
async function markCatalog(t,ids){
 const store=t.objectStore('settings'),old=await req(store.get(JOURNAL_KEY));
 store.put(appendChange(old,crypto.randomUUID(),ids),JOURNAL_KEY);
}
export async function readCatalog(db,token){
 const t=db.transaction(['photos','albums','settings'],'readonly'),p=done(t);
 try{
  const settings=t.objectStore('settings'),media=t.objectStore('photos');
  const [record,groups,undo,smart,events,people]=await Promise.all([req(settings.get(JOURNAL_KEY)),req(t.objectStore('albums').getAll()),req(settings.get(UNDO_KEY)),req(settings.get(SMART_KEY)),req(settings.get(EVENT_KEY)),req(settings.get(PEOPLE_KEY))]);
  const ids=changesSince(record,token);
  const rows=ids===null?await req(media.getAll()):null;
  const changes=ids===null?null:await Promise.all(ids.map(async id=>({id,photo:await req(media.get(id))||null})));
  await p;return {token:record?.head??null,rows,changes,groups,undo,smart,events,people};
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}
export async function all(db,store){return req(db.transaction(store).objectStore(store).getAll())}
export async function get(db,store,key){return req(db.transaction(store).objectStore(store).get(key))}
export async function put(db,store,value,key){const track=store==='photos'||store==='albums',t=db.transaction(track?[store,'settings']:store,'readwrite'),p=done(t);try{if(key===undefined)t.objectStore(store).put(value);else t.objectStore(store).put(value,key);if(track)await markCatalog(t,store==='photos'?[value.id]:null);await p}catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}}
export async function ingest(db,{id,file,source,thumb,date,dateSource,info}){const t=db.transaction(['photos','originals','thumbs','settings'],'readwrite'),p=done(t);try{const s=t.objectStore('photos'),old=await req(s.get(id));if(old){const key=JSON.stringify(source);if(!old.sources.some(x=>JSON.stringify(x)===key)){old.sources.push(source);s.put(old);await markCatalog(t,[id])}await p;return false}const photo={id,name:file.name,size:file.size,type:file.type,date,dateSource,imported:Date.now(),sources:[source],albums:[],primary:null,tags:[],favorite:false,trashed:false,kind:info?.kind==='video'?'video':'photo',durationMs:info?.durationMs??null,width:info?.width??null,height:info?.height??null,...optionalMetadata(info),...visualMetadata(info)};s.add(photo);t.objectStore('originals').add(file,id);if(thumb)t.objectStore('thumbs').add(thumb,id);await markCatalog(t,[id]);await p;return true}catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}}
export async function edit(db,id,patch){const t=db.transaction(['photos','albums','settings'],'readwrite'),p=done(t);try{const s=t.objectStore('photos'),v=await req(s.get(id));if(v){const next={...v,...patch};if('albums' in patch||'primary' in patch){const known=new Set(await req(t.objectStore('albums').getAllKeys()));if(next.albums.some(a=>!known.has(a))||(next.primary!=null&&!next.albums.includes(next.primary)))throw Error('Album changed in another window; reopen the photo')}s.put(next);await markCatalog(t,[id])}await p;return v!==undefined}catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}}
export async function addMembership(db,ids,album){const t=db.transaction(['photos','albums','settings'],'readwrite'),p=done(t);const a=await req(t.objectStore('albums').get(album));if(!a){t.abort();await p.catch(()=>{});throw Error('Album missing')}const s=t.objectStore('photos');for(const id of ids){const v=await req(s.get(id));if(v&&!v.trashed){v.albums=[...new Set([...v.albums,album])];v.primary??=album;s.put(v)}}await markCatalog(t,ids);await p}
export async function purge(db,id){const t=db.transaction(['photos','originals','thumbs','settings'],'readwrite'),p=done(t);try{const v=await req(t.objectStore('photos').get(id));if(v?.trashed){for(const s of ['photos','originals','thumbs'])t.objectStore(s).delete(id);t.objectStore('settings').delete('thumbnail-access-v1:'+id);t.objectStore('settings').delete('subject-vision-v1:'+id);t.objectStore('settings').delete('document-text-v1:'+id);t.objectStore('settings').delete('document-signature-v1:'+id);t.objectStore('settings').delete('face-regions-v1:'+id);t.objectStore('settings').delete('visual-content-v1:'+id);await markCatalog(t,[id])}await p;return !!v?.trashed}catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}}

// One readonly transaction gives a consistent cross-store snapshot, including concurrent tabs.
export async function backupSnapshot(db,{includeRecognition=false}={}){
 const t=db.transaction(['photos','albums','originals','thumbs','settings'],'readonly'),p=done(t);
 try{
  const [photos,albums,originals,thumbs,originalKeys,thumbKeys,smart,events,people,advanced]=await Promise.all([
   req(t.objectStore('photos').getAll()),req(t.objectStore('albums').getAll()),
   req(t.objectStore('originals').getAll()),req(t.objectStore('thumbs').getAll()),
   req(t.objectStore('originals').getAllKeys()),req(t.objectStore('thumbs').getAllKeys()),req(t.objectStore('settings').get(SMART_KEY)),req(t.objectStore('settings').get(EVENT_KEY)),req(t.objectStore('settings').get(PEOPLE_KEY)),req(t.objectStore('settings').get(ADVANCED_KEY))
  ]);
  const recognition=includeRecognition?await collectRecognition(t.objectStore('settings'),photos):undefined;
  await p;
  const originalsById=new Map(originalKeys.map((id,i)=>[id,originals[i]])),thumbsById=new Map(thumbKeys.map((id,i)=>[id,thumbs[i]])),ids=new Set(photos.map(p=>p.id));
  if(originalKeys.length!==photos.length||originalKeys.some(id=>!ids.has(id))||thumbKeys.some(id=>!ids.has(id)))throw Error('Catalog contains missing or orphaned media; backup aborted');
  return {albums,...(includeRecognition?{recognition}:{}),...(advanced?.rows?.length?{advancedPresets:validatePresets(advanced.rows)}:{}),...(people?.rows?.length?{peopleGroups:validatePeopleGroups(people.rows)}:{}),...(events?.rows?.length?{events:validateEvents(events.rows)}:{}),...(smart?.rows?.length?{smartCollections:validateSmart(smart.rows)}:{}),items:photos.map(photo=>({photo,original:originalsById.get(photo.id),thumb:thumbsById.get(photo.id)||null}))};
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}
// Restore only into an empty catalog; check emptiness and write in one transaction.
export async function restoreEmptyLibrary(db,snapshot){
 const names=['photos','albums','originals','thumbs'],t=db.transaction([...names,'settings'],'readwrite'),p=done(t);
 try{
  const counts=await Promise.all(names.map(name=>req(t.objectStore(name).count())));
  const settings=t.objectStore('settings'),smart=await req(settings.get(SMART_KEY)),events=await req(settings.get(EVENT_KEY)),people=await req(settings.get(PEOPLE_KEY)),advanced=await req(settings.get(ADVANCED_KEY));
  if(counts.some(Boolean)||smart?.rows?.length||events?.rows?.length||people?.rows?.length||advanced?.rows?.length||await recognitionExists(settings))throw Error('Restore requires an empty library; existing data is unchanged');
  if(snapshot.advancedPresets?.length)settings.put({token:crypto.randomUUID(),rows:validatePresets(snapshot.advancedPresets)},ADVANCED_KEY);
  if(snapshot.peopleGroups?.length)settings.put({token:crypto.randomUUID(),rows:validatePeopleGroups(snapshot.peopleGroups)},PEOPLE_KEY);
  if(snapshot.events?.length)settings.put({token:crypto.randomUUID(),rows:validateEvents(snapshot.events)},EVENT_KEY);
  if(snapshot.smartCollections?.length)settings.put({token:crypto.randomUUID(),rows:validateSmart(snapshot.smartCollections)},SMART_KEY);
  for(const a of snapshot.albums)t.objectStore('albums').add(a);
  for(const {photo,original,thumb} of snapshot.items){
   t.objectStore('photos').add(photo);t.objectStore('originals').add(original,photo.id);
   if(thumb)t.objectStore('thumbs').add(thumb,photo.id);
  }
  if(snapshot.recognition!==undefined)restoreRecognition(settings,snapshot.recognition,snapshot.items.map(i=>i.photo));
  await markCatalog(t,null);await p;
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}

export async function changeAlbum(db,action){
 const t=db.transaction(['albums','photos','settings'],'readwrite'),p=done(t);
 try{
  const store=t.objectStore('albums'),rows=await req(store.getAll()),result=albumMutation(rows,action);
  if(result.removed){
   store.delete(result.removed);
   const media=t.objectStore('photos');
   await new Promise((resolve,reject)=>{const request=media.openCursor();request.onerror=()=>reject(request.error);request.onsuccess=()=>{const cursor=request.result;if(!cursor){resolve();return}const previous=cursor.value,next=removeAlbumMembership(previous,result.removed);if(next!==previous)cursor.update(next);cursor.continue()}});
  }
  const old=new Map(rows.map(a=>[a.id,a]));
  for(const a of result.albums){const before=old.get(a.id);if(!before||before.name!==a.name||(before.parentId??null)!==(a.parentId??null))store.put(a)}
  await markCatalog(t,null);await p;return result;
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}

export async function bulkOrganize(db,ids,rawAction,token,progress=()=>{}){
 checkedIds(ids);
 const t=db.transaction(['photos','albums','settings'],'readwrite'),p=done(t);
 try{
  const store=t.objectStore('photos'),settings=t.objectStore('settings');
  const known=new Set(await req(t.objectStore('albums').getAllKeys())),action=normalizeAction(rawAction,known),entries=[];
  for(let i=0;i<ids.length;i++){
   const photo=await req(store.get(ids[i])),entry=applyAction(photo,action);
   if(entry){store.put({...photo,...entry.after});entries.push(entry)}
   progress(i+1,ids.length);
  }
  if(entries.length){settings.put({token,entries,type:action.type},UNDO_KEY);await markCatalog(t,entries.map(e=>e.id))}
  await p;return entries.length;
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}
export async function undoBulk(db,token,progress=()=>{}){
 const t=db.transaction(['photos','albums','settings'],'readwrite'),p=done(t);
 try{
  const settings=t.objectStore('settings'),store=t.objectStore('photos'),record=await req(settings.get(UNDO_KEY));
  if(!record||record.token!==token)throw Error('The latest bulk operation changed; refresh before undoing');
  checkedIds(record.entries.map(e=>e.id));
  const known=new Set(await req(t.objectStore('albums').getAllKeys()));
  for(let i=0;i<record.entries.length;i++){
   const entry=record.entries[i],photo=await req(store.get(entry.id));
   store.put(undoPatch(photo,entry,known));progress(i+1,record.entries.length);
  }
  settings.delete(UNDO_KEY);await markCatalog(t,record.entries.map(e=>e.id));await p;return record.entries.length;
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}

export async function saveFilingRules(db,expected,rules,token){
 const t=db.transaction(['albums','settings'],'readwrite'),p=done(t);
 try{
  const settings=t.objectStore('settings'),old=await req(settings.get(RULES_KEY));
  if((old?.token??null)!==expected)throw Error('Rules changed in another window; reopen');
  const known=new Set(await req(t.objectStore('albums').getAllKeys())),record={token,rules:validateRules(rules,known,true)};
  settings.put(record,RULES_KEY);await p;return record;
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}
export async function applyFilingRules(db,token,entries,undoToken,progress=()=>{}){
 checkedIds(entries.map(e=>e.id));
 const t=db.transaction(['photos','albums','settings'],'readwrite'),p=done(t);
 try{
  const settings=t.objectStore('settings'),store=t.objectStore('photos'),record=await req(settings.get(RULES_KEY));
  if(!record||record.token!==token)throw Error('Rules changed since preview');
  const known=new Set(await req(t.objectStore('albums').getAllKeys())),rules=validateRules(record.rules,known,true).filter(r=>r.enabled),changes=[];
  for(const r of rules)normalizeAction({type:r.action,value:r.value},known);
  for(let i=0;i<entries.length;i++){
   const photo=await req(store.get(entries[i].id)),actual=confirmEntry(photo,entries[i],rules,known);
   store.put({...photo,...actual.after});changes.push(actual);progress(i+1,entries.length);
  }
  settings.put({token:undoToken,entries:changes,type:'filing-rules'},UNDO_KEY);await markCatalog(t,changes.map(e=>e.id));
  await p;return changes.length;
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}

export async function changeSmart(db,token,action,newToken){
 const t=db.transaction('settings','readwrite'),p=done(t);
 try{
  const store=t.objectStore('settings'),current=await req(store.get(SMART_KEY));
  if((current?.token??null)!==token)throw Error('Collections changed in another window; reopen');
  const record={token:newToken,rows:smartMutation(current?.rows||[],action)};
  store.put(record,SMART_KEY);await p;return record;
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}

export async function startImport(db,expected,options){
 const t=db.transaction('settings','readwrite'),p=done(t);
 try{const store=t.objectStore('settings'),old=await req(store.get(IMPORT_KEY));if((old?.token??null)!==expected)throw Error('Import session changed; reopen Import');const record=beginSession(old,options);store.put(record,IMPORT_KEY);await p;return record}
 catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}
export async function ensureManagedBackupIdentity(db){
 const t=db.transaction('settings','readwrite'),p=done(t);
 try{
  const store=t.objectStore('settings'),key=managedCredentialKey;
  let token=await req(store.get(key));
  if(token===undefined){token=Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('');store.add(token,key);}
  if(typeof token!=='string'||!(/^[a-f0-9]{64}$/.test(token)))throw Error('Managed backup identity unavailable');
  await p;return token;
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}
export async function commitImportBatch(db,token,batch,failed=0,{managedBackup=false}={}){
 if(!Array.isArray(batch)||batch.length>BATCH_FILES||batch.length>1&&batch.reduce((n,x)=>n+x.file.size,0)>BATCH_BYTES||!Number.isSafeInteger(failed)||failed<0||failed>BATCH_FILES)throw Error('Invalid import batch');
 const t=db.transaction(['photos','originals','thumbs','settings'],'readwrite'),p=done(t);
 try{
  const settings=t.objectStore('settings'),session=await req(settings.get(IMPORT_KEY));
  if(!session||session.token!==token||session.state!=='running')throw Error('Import session changed in another tab');
  const store=t.objectStore('photos'),changed=[];let added=0,duplicates=0;
  for(const {id,file,source,thumb,date,dateSource,info} of batch){
   const old=await req(store.get(id));
   if(old){const key=JSON.stringify(source);if(!old.sources.some(x=>JSON.stringify(x)===key)){old.sources.push(source);store.put(old);changed.push(id)}duplicates++;
    if(managedBackup===true){
     const managedKey=managedAssetPrefix+id;
     if(!await req(settings.get(managedKey))&&await req(t.objectStore('originals').getKey(id))!==undefined)
      settings.put({kind:managedJobKind,id,size:file.size,state:'waiting',nextAt:0,attempts:0},managedKey);
    }
    continue
   }
   const photo={id,name:file.name,size:file.size,type:file.type,date,dateSource,imported:Date.now(),sources:[source],albums:[],primary:null,tags:[],favorite:false,trashed:false,kind:info?.kind==='video'?'video':'photo',durationMs:info?.durationMs??null,width:info?.width??null,height:info?.height??null,...optionalMetadata(info),...visualMetadata(info)};
   store.add(photo);t.objectStore('originals').add(file,id);if(thumb)t.objectStore('thumbs').add(thumb,id);changed.push(id);added++;
   if(managedBackup===true)settings.put({kind:managedJobKind,id,size:file.size,state:'waiting',nextAt:0,attempts:0},managedAssetPrefix+id);
  }
  const record=advanceSession(session,token,{added,duplicates,failed},Date.now());
  settings.put(record,IMPORT_KEY);if(changed.length)await markCatalog(t,changed);await p;return record;
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}
export async function finishImport(db,token,state){
 const t=db.transaction('settings','readwrite'),p=done(t);
 try{const store=t.objectStore('settings'),old=await req(store.get(IMPORT_KEY)),record=endSession(old,token,state,Date.now());store.put(record,IMPORT_KEY);await p;return record}
 catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}

export async function setGroupReviewed(db,key,reviewed){
 const t=db.transaction('settings','readwrite'),p=done(t);
 try{
  const store=t.objectStore('settings'),history=reviewHistory(await req(store.get(GROUP_REVIEW_KEY)),key,reviewed);
  store.put(history,GROUP_REVIEW_KEY);await p;return history;
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}

export async function startVisualIndex(db,expected,token){
 const t=db.transaction('settings','readwrite'),p=done(t);
 try{const store=t.objectStore('settings'),old=await req(store.get(VISUAL_JOB_KEY));
  if((old?.token??null)!==expected)throw Error('Indexing session changed; reopen Duplicates');
  const next=beginVisualJob(old,token,Date.now());store.put(next,VISUAL_JOB_KEY);await p;return next;
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}
export async function commitVisualIndex(db,token,entries){
 if(!Array.isArray(entries)||!entries.length||entries.length>VISUAL_BATCH)throw Error('Invalid visual indexing batch');
 const t=db.transaction(['photos','settings'],'readwrite'),p=done(t);
 try{
  const settings=t.objectStore('settings'),store=t.objectStore('photos'),job=await req(settings.get(VISUAL_JOB_KEY));
  if(!job||job.token!==token||job.state!=='running')throw Error('Visual indexing session changed in another tab');
  const rows=new Map(await Promise.all(entries.map(async e=>[e.id,await req(store.get(e.id))])));
  const {patches,counts}=visualBatch(rows,entries),next=advanceVisualJob(job,token,counts,Date.now());
  for(const photo of patches)store.put(photo);
  settings.put(next,VISUAL_JOB_KEY);if(patches.length)await markCatalog(t,patches.map(p=>p.id));await p;return next;
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}
export async function stopVisualIndex(db,token,state){
 const t=db.transaction('settings','readwrite'),p=done(t);
 try{const store=t.objectStore('settings'),job=await req(store.get(VISUAL_JOB_KEY)),next=finishVisualJob(job,token,state,Date.now());store.put(next,VISUAL_JOB_KEY);await p;return next}
 catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}

export async function changeEvent(db,expected,action,token){
 const t=db.transaction('settings','readwrite'),p=done(t);
 try{
  const store=t.objectStore('settings'),old=await req(store.get(EVENT_KEY));
  if((old?.token??null)!==expected)throw Error('Events changed in another window; reopen timeline');
  const record={token,rows:eventMutation(old?.rows||[],action)};
  store.put(record,EVENT_KEY);await p;return record;
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}

export async function changePeopleGroup(db,expected,action,token){
 const t=db.transaction('settings','readwrite'),p=done(t);
 try{const store=t.objectStore('settings'),old=await req(store.get(PEOPLE_KEY));
  if((old?.token??null)!==expected)throw Error('People groups changed in another window; reopen People');
  const next={token,rows:peopleMutation(old?.rows||[],action)};store.put(next,PEOPLE_KEY);await p;return next;
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}
