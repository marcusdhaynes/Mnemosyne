import {readCacheState,enforceBudget,touchThumbnail} from './persistent-thumbnail-budget.js';
import {ThumbnailCache} from './thumbnail-cache.js';
import {readLegacy,prepareLegacy} from './legacy-migration.js';
import {encryptBackup,decryptBackup,isEncryptedBackup} from './encrypted-backup.js';
import {wireSubjects,SUBJECTS} from './subject-vision.js';
import {wireOcr} from './local-ocr.js';
import {wireDocumentText,textEligible} from './document-text.js';
import {wireFaceBatch} from './face-batch.js';
import {wireFaces} from './face-regions.js';
import {eligibleContent} from './visual-content.js';
import {wireContentIndex} from './content-index.js';
import {VISUAL_LABELS} from './visual-content.js';
import {wireContent} from './visual-content.js';
import {wireClassification} from './media-classification.js';
import {wireMemories} from './memory-collections.js';
import {wireRelated} from './related-media.js';
import {AdvancedIndex,recentSearches} from './advanced-index.js';
import {wireAdvanced,compileFilter,needsDerived} from './advanced-search.js';
import {wireStorage,validThumbnail} from './storage-management.js';
import {wireDriveBackup,isAudio} from './drive-backup.js';
import {MANAGED_BACKUP_PREVIEW,MANAGED_DISCLOSURE,startManagedBackup} from './managed-backup.js';
import {readSync,inventorySignature,canResume,synchronizeSource} from './source-sync.js';
import {wireSources} from './source-reconciliation.js';
import {wireRecovery} from './library-recovery.js';
import {wireIntegrity,verifyOriginal} from './library-integrity.js';
import {personKey,validatePeopleGroups,matchesPeople} from './people-groups.js';
import {dayKey,dayTime,monthBounds,monthGrid,validateEvents,dateMatches,suggestEvents} from './timeline.js';
import {buildIndexedGroups,groupPage,GROUP_PAGE_SIZE} from './indexed-visual-groups.js';
import {groupKey,GROUP_REVIEW_KEY} from './visual-groups.js';
import {VISUAL_JOB_KEY,VISUAL_BATCH,pendingVisualIds} from './visual-index-job.js';
import {extractVisual,eligible,similarPhotos,validFingerprint} from './visual-fingerprint.js';
import {extractImageMetadata} from './image-metadata.js';
import {IMPORT_KEY,BATCH_FILES,mustFlush,resumable} from './import-session.js';
import {mergeChanges} from './catalog-journal.js';
import {PreviewQueue} from './library-view.js';
import {IndexedLibraryView} from './indexed-library.js';
import {isVideo,inspectVideo,durationLabel} from './media.js';
import {walkDirectory} from './walk.js';
import {SMART_KEY,SMART_BASES,validateSmart,matchesSmart,collectionMatches} from './smart-collections.js';
import {RULES_KEY,validateRules,previewRules} from './filing-rules.js';
import {MAX_BULK,UNDO_KEY} from './bulk-organize.js';
import {orderedAlbums,albumPath} from './album-tree.js';
import {encodeBackup,decodeBackup} from './backup.js';
import {openLibrary,all,get,put,ingest,edit,addMembership,purge,backupSnapshot,restoreEmptyLibrary,changeAlbum,bulkOrganize,undoBulk,saveFilingRules,applyFilingRules,changeSmart,readCatalog,startImport,commitImportBatch,finishImport,setGroupReviewed,startVisualIndex,commitVisualIndex,stopVisualIndex,changeEvent,changePeopleGroup} from './db.js';import {isPhoto,sha256,photoMatches,choosePrimary,searchText} from './fingerprint.js';
const $=id=>document.getElementById(id),db=await openLibrary().catch(e=>{document.getElementById('status').textContent=e.message;document.getElementById('emptyTitle').textContent=e.message;throw e});let photos=[],albums=new Map(),view='all',home=true,pageIndex=0,pageCapacity=6,selected=new Set(),current=null,previewUrl=null,urls=[],generation=0,busy=false,cancel=false,folderHandle=null,searchTimer=null,observer=null,reloadRevision=0,catalogToken=null,undoRecord=null,visibleRows=[],smartRecord={token:null,rows:[]},smartMap=new Map(),eventRecord={token:null,rows:[]},eventMap=new Map(),peopleRecord={token:null,rows:[]},peopleMap=new Map();let subjectMatches=new Set(),visualMatches=new Set(),unknownFaceMatches=new Set(),documentMatches=new Set();let activeDocumentIds=null,advancedMatch=()=>false,advancedFilter={},advancedTitle='Advanced search';const advancedIndex=new AdvancedIndex({schedule:task=>{if(typeof requestIdleCallback==='function')requestIdleCallback(task,{timeout:100});else setTimeout(task,0)}});const matchesCurrent=(p,v,q,a)=>v.startsWith('subject:')?!p.trashed&&subjectMatches.has(p.id):v==='document-text'?!p.trashed&&documentMatches.has(p.id):v==='unassigned-faces'?!p.trashed&&unknownFaceMatches.has(p.id):v.startsWith('visual:')?!p.trashed&&visualMatches.has(p.id):v==='advanced'?advancedMatch(p,a):v.startsWith('person:')||v.startsWith('people:')?matchesPeople(p,v,q,a,peopleMap):v.startsWith('date:')||v.startsWith('event:')?dateMatches(p,v,q,a,eventMap):collectionMatches(p,v,q,a,smartMap);const viewName=()=>view.startsWith('subject:')?(SUBJECTS[view.slice(8)]||'Subject suggestions'):view==='document-text'?'Document text results':view==='unassigned-faces'?'Unassigned face regions':view.startsWith('visual:')?(VISUAL_LABELS[view.slice(7)]||'Visual suggestions'):view==='advanced'?advancedTitle:labels[view]||(view.startsWith('person:')?view.slice(7):null)||(view.startsWith('people:')?peopleMap.get(view.slice(7))?.name:null)||(view.startsWith('date:')?view.slice(5):null)||(view.startsWith('event:')?eventMap.get(view.slice(6))?.name:null)||smartMap.get(view.slice(6))?.name||albums.get(view.slice(6))?.name||'Media';const libraryView=new IndexedLibraryView(matchesCurrent,searchText,{schedule:task=>{if(typeof requestIdleCallback==='function')requestIdleCallback(task,{timeout:100});else setTimeout(task,0)}}),previewQueue=new PreviewQueue(4),thumbnailCache=new ThumbnailCache(loadBudgetPreview);let diskBudget=0,diskRevision=null,regeneration=Promise.resolve();
const driveBackup=MANAGED_BACKUP_PREVIEW?null:wireDriveBackup(db);
let managedBackup=null;
if(MANAGED_BACKUP_PREVIEW){
 const disclosure=document.createElement('p');disclosure.id='managedBackupDisclosure';disclosure.textContent=MANAGED_DISCLOSURE;
 const status=document.createElement('p');status.setAttribute('role','status');
 $('import').before(disclosure);$('import').after(status);
 for(const key of ['import','emptyImport','navImports']){$(key).setAttribute('aria-describedby',disclosure.id);$(key).title=MANAGED_DISCLOSURE;}
 managedBackup=startManagedBackup(db,msg=>{status.textContent=msg;});
}
async function loadBudgetPreview(id){const blob=await get(db,'thumbs',id);if(!diskBudget)return blob;if(validThumbnail(blob)){await touchThumbnail(db,id).catch(()=>{});return blob}const token=catalogToken;const task=regeneration.then(async()=>{if(document.hidden||token!==catalogToken)return null;const photo=await get(db,'photos',id);if(!photo||photo.trashed||photo.kind==='video'||!Number.isFinite(photo.width)||!Number.isFinite(photo.height)||photo.width<=0||photo.height<=0||photo.width*photo.height>32000000||photo.size>25*1024*1024)return null;const original=await get(db,'originals',id);if(await verifyOriginal(id,photo,original)!=='verified'||document.hidden||token!==catalogToken)return null;const preview=await thumbnail(original);return document.hidden||token!==catalogToken?null:preview});regeneration=task.catch(()=>{});return task}
previewQueue.setPaused(document.hidden);const say=s=>$('status').textContent=s;const size=n=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KB':n<1073741824?(n/1048576).toFixed(1)+' MB':(n/1073741824).toFixed(2)+' GB';const labels={all:'All media',images:'Photos',videos:'Videos',shorts:'Shorts (≤3 min)','long-videos':'Long videos','unknown-duration':'Unknown duration',favorites:'Favorites',unfiled:'Unfiled',trash:'Trash'};const worker=typeof Worker!=='undefined'?new Worker('./hash-worker.js',{type:'module'}):null;
function hash(f){if(!worker)return sha256(f);return new Promise((resolve,reject)=>{worker.onmessage=e=>e.data.error?reject(Error(e.data.error)):resolve(e.data.id);worker.onerror=e=>reject(Error(e.message));worker.postMessage(f)})}
async function thumbnail(f){let img;try{img=await createImageBitmap(f,{resizeWidth:320,resizeQuality:'low'});const c=document.createElement('canvas');const k=Math.min(1,320/Math.max(img.width,img.height));c.width=Math.max(1,Math.round(img.width*k));c.height=Math.max(1,Math.round(img.height*k));c.getContext('2d').drawImage(img,0,0,c.width,c.height);return await new Promise(r=>c.toBlob(r,'image/webp',.75))}catch{return null}finally{img?.close()}}
async function reload(force=false){
 const revision=++reloadRevision,snapshot=await readCatalog(db,force?null:catalogToken);
 if(revision!==reloadRevision)return;
 try{let state=await readCacheState(db);if(revision!==reloadRevision)return;if(state.mib)state=await enforceBudget(db);if(revision!==reloadRevision)return;diskBudget=state.mib;diskRevision=state.revision}catch(e){console.warn('Thumbnail budget maintenance failed',e)}
 if(revision!==reloadRevision)return;
 thumbnailCache.clear();
 const {rows,changes,groups,undo,smart,events,people,token}=snapshot;
 const peopleChanged=(people?.token??null)!==peopleRecord.token;if(peopleChanged){peopleRecord=people||{token:null,rows:[]};peopleMap=new Map(validatePeopleGroups(peopleRecord.rows).map(r=>[r.id,r]))}
 const eventChanged=(events?.token??null)!==eventRecord.token;if(eventChanged){eventRecord=events||{token:null,rows:[]};eventMap=new Map(validateEvents(eventRecord.rows).map(r=>[r.id,r]))}
 const sameAlbums=JSON.stringify([...albums.values()])===JSON.stringify(groups);
 if(!sameAlbums)albums=new Map(groups.map(a=>[a.id,a]));
 const smartChanged=(smart?.token??null)!==smartRecord.token;
 if(smartChanged){smartRecord=smart||{token:null,rows:[]};smartMap=new Map(validateSmart(smartRecord.rows).map(r=>[r.id,r]))}
 photos=rows??mergeChanges(photos,changes);catalogToken=token;undoRecord=undo||null;
 if(rows!==null||!sameAlbums)libraryView.clear();else if(changes.length)libraryView.update(photos,albums,changes);
 if(smartChanged||eventChanged||peopleChanged)libraryView.cache.clear();
 if((view.startsWith('smart:')&&!smartMap.has(view.slice(6)))||(view.startsWith('event:')&&!eventMap.has(view.slice(6)))||(view.startsWith('people:')&&!peopleMap.has(view.slice(7)))){view='all';home=true;pageIndex=0;selected.clear()}
 renderNav();render()
}
function renderNav(){for(const b of document.querySelectorAll('[data-view]'))b.classList.toggle('selected',b.dataset.view===view);$('albums').replaceChildren();const sorted=orderedAlbums([...albums.values()]);const count=innerHeight<740||innerWidth<950?2:3;for(const a of sorted.slice(0,count)){const b=document.createElement('button');b.textContent='▱ '+a.path;b.title=a.path;b.classList.toggle('selected',view==='album:'+a.id);b.onclick=()=>switchView('album:'+a.id);$('albums').append(b)}$('moreAlbums').hidden=sorted.length<=count;$('storage').textContent=photos.length.toLocaleString()+' unique originals · '+size(dashboardSummary().bytes)}
function switchView(v,showHome=v==='all'){clearTimeout(searchTimer);home=showHome;view=v;$('editCurrentAlbum').hidden=!v.startsWith('album:');selected.clear();pageIndex=0;renderNav();render()}
function option(value,label){const o=document.createElement('option');o.value=value;o.textContent=label;return o}
async function render(){const g=previewQueue.reset();generation=g;observer?.disconnect();observer=null;for(const u of urls)URL.revokeObjectURL(u);urls=[];$('grid').replaceChildren();const q=$('search').value.trim(),mode=$('sort').value,onHome=home&&!q;document.body.classList.toggle('dashboard-home',onHome);$('dashboardExtras').hidden=!onHome;$('viewAll').hidden=!onHome;const page=view==='advanced'?advancedIndex.page(photos,albums,advancedFilter,q,mode,pageIndex,pageCapacity,activeDocumentIds):libraryView.page(photos,albums,view,q,mode,pageIndex,pageCapacity);pageIndex=page.index;visibleRows=page.rows;const loadVisible=(target,id)=>previewQueue.enqueue(g,()=>thumbnailCache.get(id),blob=>{if(g!==generation||!target.isConnected)return;const u=URL.createObjectURL(blob);urls.push(u);const im=document.createElement('img');im.className='thumb';im.alt='';im.loading='lazy';im.src=u;target.replaceWith(im)});if(typeof IntersectionObserver==='function'){observer=new IntersectionObserver(entries=>{for(const entry of entries){if(g!==generation||!entry.isIntersecting)continue;observer?.unobserve(entry.target);loadVisible(entry.target,entry.target.dataset.photoId)}},{rootMargin:'250px'});}$('heading').textContent=viewName();$('count').textContent=page.total.toLocaleString()+' item'+(page.total===1?'':'s');$('empty').hidden=page.total>0;$('emptyTitle').textContent=photos.length?'Nothing here yet.':'Your memories, organized.';$('pager').hidden=(home&&!q)||page.pages<=1;$('previous').disabled=pageIndex===0;$('more').disabled=pageIndex>=page.pages-1;$('pageNumber').textContent='Page '+(pageIndex+1)+' of '+page.pages;selection();renderDashboard(g,page);const frag=document.createDocumentFragment();const waiting=[];for(const p of page.rows){const tile=document.createElement('article');tile.className='tile';const b=document.createElement('button');b.type='button';b.setAttribute('aria-label','Open '+p.name);const ph=document.createElement('div');ph.className='placeholder';ph.textContent=p.kind==='video'?'Video':'Original';b.append(ph);const name=document.createElement('span');name.className='name';name.textContent=p.name;b.append(name);b.onclick=()=>openPhoto(p.id);const check=document.createElement('input');check.type='checkbox';check.checked=selected.has(p.id);check.setAttribute('aria-label','Select '+p.name);check.onchange=()=>{if(check.checked&&selected.size>=MAX_BULK){check.checked=false;say('Select up to 1,000 items per operation.');return}check.checked?selected.add(p.id):selected.delete(p.id);selection()};tile.append(b,check);if(p.kind==='video'){const badge=document.createElement('span');badge.className='duration';badge.textContent='▶ '+durationLabel(p.durationMs);tile.append(badge)}if(p.favorite){const star=document.createElement('span');star.className='star';star.textContent='★';tile.append(star)}frag.append(tile);ph.dataset.photoId=p.id;waiting.push(ph)}$('grid').append(frag);fitGrid();for(const ph of waiting){if(observer)observer.observe(ph);else loadVisible(ph,ph.dataset.photoId)}}
function selection(){
 $('selection').hidden=!visibleRows.length&&!selected.size&&!undoRecord;
 $('selectedCount').textContent=selected.size?selected.size+' selected':'';
 $('bulkAlbum').hidden=!selected.size;$('bulkClear').hidden=!selected.size;$('bulkUndo').hidden=!undoRecord;
 $('selectPage').disabled=!visibleRows.length||busy;$('selectMatches').disabled=!visibleRows.length||busy;
 $('bulkAlbum').disabled=busy;$('bulkUndo').disabled=busy;
}
let importSession=null,resumeRequested=false;
function updateImportStatus(){
 const r=importSession;
 $('importSessionStatus').textContent=r?r.label+' · '+r.state+' · '+r.added+' new, '+r.duplicates+' duplicates, '+r.failed+' failed (attempt '+r.attempt+')':'No recent import';
 $('resumeImport').hidden=!resumable(r);$('resumeImport').disabled=busy;$('cancelImport').disabled=!busy;
}
async function importFiles(iterable,label,{automatic=false,imagesOnly=false,managed=false}={}){
 if(busy){say('An operation is already running.');return}
 busy=true;cancel=false;let resume=resumeRequested;resumeRequested=false;
 let batch=[],bytes=0,failures=0,audioCount=0,token=crypto.randomUUID(),started=false,stopped=false;const includeLocation=$('importLocation').checked;
 async function flush(){
  if(!batch.length&&!failures)return;
  importSession=await commitImportBatch(db,token,batch,failures,{managedBackup:managed&&!!managedBackup});
  if(managed&&managedBackup)managedBackup.kick();
  if(!managedBackup)await driveBackup.recordBatch(batch).catch(e=>console.warn('Drive backup queue unavailable; local originals retained',e));
  batch=[];bytes=0;failures=0;updateImportStatus();
  say([importSession.scanned+' scanned',importSession.added+' new',importSession.duplicates+' linked',importSession.failed+' failed'].join(' · '));
  await new Promise(r=>setTimeout(r,0));
 }
 try{
  const old=await get(db,'settings',IMPORT_KEY);
  if(resume&&(!resumable(old)||old.token!==importSession?.token))throw Error('Import session changed; reopen Import');
  if(automatic&&!resume&&resumable(old)&&old.label===label){resume=true;importSession=old;}
  if(!automatic&&!resume&&resumable(old)&&!confirm('Start a new import instead of resuming the previous one? Previously imported media will remain safe.'))return;
  importSession=await startImport(db,old?.token??null,{token,label,resume,now:Date.now()});started=true;updateImportStatus();
  for await(const item of iterable){
   if(cancel)break;
   if(item.error){failures++;console.warn('Source entry inaccessible',item.path,item.error);if(failures>=BATCH_FILES)await flush();continue}
   const f=item.file||item;
   if(driveBackup&&!imagesOnly&&isAudio(f)){try{await driveBackup.recordAudio(f,item.path||f.webkitRelativePath||f.name,await hash(f));audioCount++;}catch(e){failures++;console.warn('Audio backup queue failed',e);if(failures>=BATCH_FILES)await flush()}continue}
   if(imagesOnly?(!isPhoto(f)||isVideo(f)):(!isPhoto(f)&&!isVideo(f)))continue;
   if(mustFlush(batch,bytes,f.size))await flush();
   if(cancel)break;
   try{
    const id=await hash(f),exists=await get(db,'photos',id),queued=batch.some(x=>x.id===id);
    const movie=isVideo(f),metadata=!movie&&!exists&&!queued?await extractImageMetadata(f,{includeLocation}):{};
    const media=exists||queued?{thumb:null,info:null}:movie?await inspectVideo(f):{thumb:await thumbnail(f),info:{kind:'photo',...metadata,...await extractVisual(f)}};
    batch.push({id,file:f,thumb:media.thumb,info:media.info,source:{label,path:item.path||f.webkitRelativePath||f.name},date:metadata.date??(f.lastModified||Date.now()),dateSource:metadata.dateSource??(f.lastModified?'file modified':'import')});bytes+=f.size;
   }catch(e){failures++;console.warn('Import preparation failed',f.name,e)}
   if(batch.length>=BATCH_FILES||failures>=BATCH_FILES)await flush();
  }
  await flush();
  importSession=await finishImport(db,token,cancel?'paused':importSession.failed?'issues':'finished');
 }catch(e){
  stopped=true;console.warn('Import stopped',e);
  if(started)try{importSession=await finishImport(db,token,'interrupted')}catch{}
  say('Import interrupted: '+e.message+'. Committed media remain safe. Reopen Import to resume.');
 }finally{
  busy=false;await reload();
  importSession=await get(db,'settings',IMPORT_KEY);updateImportStatus();
  if(started&&!stopped){
   let note='';
   try{
    await driveBackup?.syncNow();
    const b=await driveBackup?.status();
    if(b?.authorized&&b.enabled)note=' Google Drive backup: '+b.verified+' of '+b.total+' files verified in Drive'+(b.pending+b.failed?'; the rest are copying automatically — see Google Drive Backup for live progress.':'.');
    else if(b?.authorized)note=' Google Drive backup is connected but not enabled for this library, so nothing was copied to Drive. Enable it once in Settings \u2192 Google Drive backup & receipts and every future import will copy to Drive automatically.';
    else note=' Google Drive backup is not set up, so nothing was copied to Drive. Set it up once in Settings \u2192 Google Drive backup & receipts and every future import will copy to Drive automatically.';
   }catch{note=' Google Drive backup status could not be checked; see Google Drive Backup for details.'}
   say((cancel?'Paused':importSession.failed?'Finished with issues':'Finished')+': '+importSession.added+' new, '+importSession.duplicates+' duplicates, '+importSession.failed+' failed. '+(audioCount?audioCount+' audio files queued for backup. ':'')+'Source files untouched.'+note);
  }
 }
}

let folderPickerPending=false;
let nativeFolder=null;
const NATIVE_LABEL='Minternet native folder';
const NATIVE_DRIVES_LABEL='Minternet local drives';
const NATIVE_MAX=256*1024*1024;
function wakeNative(s){if(s.wake){const wake=s.wake;s.wake=null;wake()}}
function stopNative(s){s.done=true;s.file=null;wakeNative(s)}
async function* nativeItems(s){
 try{
  while(!cancel){
   if(s.queue.length){yield s.queue.shift();continue}
   if(s.done)break;
   await new Promise(resolve=>{s.wake=resolve});
  }
  if(!cancel&&s.skipped)yield {error:s.skipped+' entries skipped or unreadable',path:'Native folder scan'};
 }finally{stopNative(s)}
}
function requestNativeFolder(resume=false,automatic=false,managed=false){
 if(window.__minternetMnemosyne!==true||busy||nativeFolder)return;
 if(automatic&&window.__minternetMnemosyneWholeDrive!==true){folderNotice('Update Minternet to enable automatic whole-drive photo import. No folder selection is needed in the updated browser.');return;}
 const token=crypto.randomUUID().replaceAll('-','');
 const s={token,queue:[],file:null,started:false,done:false,skipped:0,resume,automatic,managed,wake:null,last:Date.now()};
 nativeFolder=s;
 folderNotice(automatic?'Scanning accessible local drives for photos, videos and audio. Source files remain untouched.':'Choose a local folder in Minternet. Only supported photos and videos are imported; source files remain untouched.');
 const watchdog=setInterval(()=>{
  if(nativeFolder!==s){clearInterval(watchdog);return}
  if(Date.now()-s.last>180000){stopNative(s);nativeFolder=null;folderNotice('Native folder selection or transfer timed out. Try again.');clearInterval(watchdog)}
 },1000);
 s.watchdog=watchdog;
 window.open('https://minternet-mnemosyne.invalid/__import?token='+token+'&scope='+(automatic?'drives':'folder'),'_blank');
}
function nativeReceive(token,m){
 const s=nativeFolder;
 if(!s||token!==s.token||!m||typeof m.type!=='string'||s.done)return false;
 s.last=Date.now();
 if(m.type==='alive')return !s.started||!cancel;
 if(m.type==='cancel'||m.type==='error'){
  const message=m.type==='cancel'?'No folder was selected.':String(m.message||'Native folder import failed');
  folderNotice(message);
  if(s.started){s.queue.push({error:message,path:'Native folder scan'});stopNative(s)}
  else{stopNative(s);clearInterval(s.watchdog);nativeFolder=null}
  return true;
 }
 if(m.type==='begin'){
  if(s.started||busy)return false;
  s.started=true;resumeRequested=s.resume;closeImportSettings();
  void importFiles(nativeItems(s),s.automatic?NATIVE_DRIVES_LABEL:NATIVE_LABEL,{automatic:s.automatic,managed:s.managed}).finally(()=>{
   stopNative(s);clearInterval(s.watchdog);if(nativeFolder===s)nativeFolder=null;
   if(s.skipped)say('Native folder import completed; '+s.skipped+' entries skipped or unreadable. Previously committed media retained.');
  });
  return true;
 }
 if(!s.started||cancel)return false;
 if(m.type==='ready')return !s.file&&!s.queue.length;
 if(m.type==='file'){
  if(s.file||s.queue.length||typeof m.name!=='string'||typeof m.path!=='string'||!Number.isSafeInteger(m.size)||m.size<0||m.size>NATIVE_MAX)return false;
  if(m.name.includes('/')||m.name.includes('\\')||m.path.split('/').some(p=>!p||p==='.'||p==='..'))return false;
  s.file={name:m.name,path:m.path,size:m.size,modified:Number(m.modified)||0,chunks:[],received:0};return true;
 }
 if(m.type==='chunk'){
  const f=s.file;
  if(!f||typeof m.data!=='string'||m.data.length>300000)return false;
  try{
   const bytes=Uint8Array.from(atob(m.data),c=>c.charCodeAt(0));
   if(f.received+bytes.length>f.size)return false;
   f.chunks.push(bytes);f.received+=bytes.length;return true;
  }catch{return false}
 }
 if(m.type==='discard'){s.file=null;return true}
 if(m.type==='end'){
  const f=s.file;if(!f||f.received!==f.size||s.queue.length)return false;
  const extension=f.name.split('.').pop().toLowerCase();
  const types={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',gif:'image/gif',webp:'image/webp',bmp:'image/bmp',avif:'image/avif',mp4:'video/mp4',webm:'video/webm',mov:'video/quicktime',m4v:'video/mp4',mp3:'audio/mpeg',m4a:'audio/mp4',wav:'audio/wav',flac:'audio/flac',ogg:'audio/ogg',opus:'audio/opus',aac:'audio/aac',amr:'audio/amr'};
  s.queue.push({file:new File(f.chunks,f.name,{type:types[extension]||'',lastModified:f.modified}),path:f.path});
  s.file=null;wakeNative(s);return true;
 }
 if(m.type==='finish'){
  s.skipped=Number.isSafeInteger(m.skipped)&&m.skipped>=0?m.skipped:0;
  stopNative(s);return true;
 }
 return false;
}
Object.defineProperty(window,'__mnemosyneNativeReceive',{value:nativeReceive});
$('chooseNativeFolder').hidden=window.__minternetMnemosyne!==true;
$('chooseNativeFolder').onclick=()=>requestNativeFolder();
function folderNotice(message=''){$('folderNotice').textContent=message;$('folderNotice').hidden=!message;if(message)say(message)}
async function pickFolder({automatic=false,managed=false}={}){
 if(busy||folderPickerPending)return;
 folderNotice();
 if(typeof window.showDirectoryPicker!=='function'){
  folderNotice('Connected folders are not supported by this browser. Use Import folder once or Choose media.');
  return;
 }
 folderPickerPending=true;
 let chosen;
 try{chosen=await window.showDirectoryPicker({mode:'read'})}
 catch(e){
  // Chromium may report either AbortError or a security/permission error
  // after a protected directory is rejected. Do not assume the user cancelled.
  if(e?.name==='AbortError')folderNotice('No folder was connected. If the browser blocked this folder, select a normal photo subfolder or use Import folder once / Choose media.');
  else folderNotice('The browser could not grant folder access. Protected system folders and some drive roots cannot be connected. Select a photo subfolder or use Import folder once / Choose media.');
  return;
 }finally{folderPickerPending=false}
 if(!chosen)return;
 if(resumeRequested&&chosen.name!==importSession?.label){folderNotice('Select the same connected folder to resume, or start a new import.');return}
 folderHandle=chosen;
 await put(db,'settings',folderHandle,'folder').catch(()=>{});
 closeImportSettings();await importFiles(walk(folderHandle),folderHandle.name,{automatic,managed});
}
async function rescan(prompt=true,automatic=false,managed=false){if(busy)return;if(!folderHandle){if(prompt)say('Choose a folder first.');return}try{let p=await folderHandle.queryPermission({mode:'read'});if(p!=='granted'&&prompt)p=await folderHandle.requestPermission({mode:'read'});if(p!=='granted'){if(prompt)say('Folder permission required.');return}await importFiles(walk(folderHandle),folderHandle.name,{automatic,managed})}catch(e){say('Folder disconnected or unavailable. Reconnect and rescan.')}}
function resetPreview(){const player=$('videoPreview');player.onerror=null;$('preview').onerror=null;player.pause();player.removeAttribute('src');player.load();player.hidden=true;$('preview').removeAttribute('src');$('preview').hidden=true;if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=null}
async function openPhoto(id){const p=await get(db,'photos',id);if(!p)return;current=p;const blob=await get(db,'originals',id);resetPreview();previewUrl=blob?URL.createObjectURL(blob):null;const isMovie=p.kind==='video'||(!p.kind&&isVideo(p)),player=isMovie?$('videoPreview'):$('preview');player.hidden=!blob;$('previewFallback').hidden=!!blob;player.onerror=()=>{player.hidden=true;$('previewFallback').hidden=false};if(previewUrl)player.src=previewUrl;$('photoTitle').textContent=p.name;$('photoInfo').textContent=[size(p.size),...(isMovie?[durationLabel(p.durationMs)]:[]),...(p.width&&p.height?[p.width+' × '+p.height]:[]),...[p.cameraMake,p.cameraModel].filter(Boolean),...(p.location?['GPS '+p.location.latitude.toFixed(5)+', '+p.location.longitude.toFixed(5)]:[]),(p.dateSource==='EXIF capture (timezone unknown)'?new Date(p.date).toISOString().slice(0,19).replace('T',' '):new Date(p.date).toLocaleString())+' ('+p.dateSource+')',p.sources.length+' source reference(s)','SHA-256 '+p.id.slice(0,12)+'…'].join(' · ');$('tags').value=p.tags.join(', ');$('primary').replaceChildren(option('','Unfiled'),...[...albums.values()].map(a=>option(a.id,albumPath(albums,a.id))));$('primary').value=p.primary||'';$('membership').replaceChildren();for(const a of albums.values()){const l=document.createElement('label'),c=document.createElement('input');c.type='checkbox';c.value=a.id;c.checked=p.albums.includes(a.id);c.onchange=()=>{if(!c.checked&&$('primary').value===a.id)$('primary').value=''};l.append(c,document.createTextNode(a.name));$('membership').append(l)}$('findSimilar').hidden=isMovie||p.trashed;$('findRelated').hidden=p.trashed;$('findFaces').hidden=!eligibleContent(p);$('findText').hidden=!textEligible(p);$('favoritePhoto').textContent=p.favorite?'Unfavorite':'Favorite';$('trashPhoto').textContent=p.trashed?'Restore':'Move to trash';$('purgePhoto').hidden=!p.trashed;if(!$('detail').open){setPhotoPane('preview');$('detail').showModal()}paginateList($('membership'),true)}
$('savePhoto').onclick=async()=>{if(!current)return;const members=[...$('membership').querySelectorAll('input:checked')].map(c=>c.value),wanted=$('primary').value;if(wanted&&!members.includes(wanted))members.push(wanted);await edit(db,current.id,{tags:[...new Set($('tags').value.split(',').map(x=>x.trim()).filter(Boolean))],albums:members,primary:choosePrimary(members,wanted)});closeDetail();await reload()};$('favoritePhoto').onclick=async()=>{await edit(db,current.id,{favorite:!current.favorite});await openPhoto(current.id);await reload()};$('trashPhoto').onclick=async()=>{await edit(db,current.id,{trashed:!current.trashed});closeDetail();await reload()};$('purgePhoto').onclick=async()=>{if(confirm('Permanently delete this Mnemosyne copy? Source files will not be changed.')){await purge(db,current.id);closeDetail();await reload()}};$('downloadPhoto').onclick=async()=>{const blob=await get(db,'originals',current.id);if(!blob)return;const u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download=current.name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)};function closeDetail(){resetPreview();current=null;$('detail').close()}
$('detail').onclose=()=>{if(!$('detail').open){resetPreview();current=null}};$('detail').addEventListener('cancel',()=>{resetPreview();current=null});

let editingAlbum=null;
function openAlbumEditor(id=null){
 editingAlbum=id;const a=id?albums.get(id):null;
 if(id&&!a)return;
 $('albumTitle').textContent=a?'Edit album':'New album';
 $('albumName').value=a?.name||'';$('albumError').textContent='';
 $('albumParent').replaceChildren(option('','Library (root)'),...orderedAlbums([...albums.values()]).filter(x=>x.id!==id).map(x=>option(x.id,x.path)));
 $('albumParent').value=a?.parentId||'';$('deleteAlbum').hidden=!a;
 if($('albumsOverview').open)$('albumsOverview').close();
 $('albumDialog').showModal();
}
$('newAlbum').onclick=()=>openAlbumEditor();
$('editCurrentAlbum').onclick=()=>view.startsWith('people:')?editPeopleGroup(peopleMap.get(view.slice(7))):view.startsWith('event:')?editEvent(eventMap.get(view.slice(6))):view.startsWith('smart:')?editSmart(smartMap.get(view.slice(6))):openAlbumEditor(view.slice(6));
$('saveAlbum').onclick=async()=>{
 if(busy)return;
 const id=editingAlbum||crypto.randomUUID();busy=true;$('saveAlbum').disabled=$('deleteAlbum').disabled=true;
 try{await changeAlbum(db,{type:'save',id,create:!editingAlbum,name:$('albumName').value,parentId:$('albumParent').value});$('albumDialog').close();await reload()}
 catch(e){$('albumError').textContent=e.message}finally{busy=false;$('saveAlbum').disabled=$('deleteAlbum').disabled=false}
};
$('deleteAlbum').onclick=async()=>{
 if(busy||!editingAlbum||!confirm('Delete this album? Photos and videos stay in the library. Child albums move to the parent folder.'))return;
 busy=true;$('saveAlbum').disabled=$('deleteAlbum').disabled=true;
 try{const id=editingAlbum;await changeAlbum(db,{type:'delete',id});$('albumDialog').close();if(view==='album:'+id)switchView('all');await reload()}
 catch(e){$('albumError').textContent=e.message}finally{busy=false;$('saveAlbum').disabled=$('deleteAlbum').disabled=false}
};

function selectRows(rows){
 const next=new Set([...selected,...rows.map(p=>p.id)]);
 if(next.size>MAX_BULK){say('Select up to 1,000 items. Narrow your search or select individual pages.');return}
 selected=next;render();
}
$('selectPage').onclick=()=>selectRows(visibleRows);
$('selectMatches').onclick=()=>{
 const rows=(view==='advanced'?advancedIndex.result(photos,albums,advancedFilter,$('search').value.trim(),$('sort').value,activeDocumentIds):libraryView.result(photos,albums,view,$('search').value.trim(),$('sort').value));
 selectRows(rows);
};
function bulkFields(){
 const type=$('bulkAction').value;
 $('bulkAlbumField').hidden=!['add-album','remove-album','primary'].includes(type);
 $('bulkTagsField').hidden=!['add-tags','remove-tags'].includes(type);
}
$('bulkAction').onchange=bulkFields;
$('bulkAlbum').onclick=()=>{
 if(busy||!selected.size)return;
 $('bulkTarget').replaceChildren(...orderedAlbums([...albums.values()]).map(a=>option(a.id,a.path)));
 $('bulkAction').value=view==='trash'?'restore':albums.size?'add-album':'add-tags';
 $('bulkSummary').textContent=selected.size+' items selected. Originals will not be changed.';
 $('bulkStatus').textContent='';$('bulkTags').value='';$('bulkProgress').hidden=true;bulkFields();present('bulkDialog');
};
function bulkBusy(value){
 busy=value;
 for(const id of ['bulkSave','bulkCancel','bulkAction','bulkTarget','bulkTags'])$(id).disabled=value;
 selection();
}
$('bulkDialog').addEventListener('cancel',e=>{if(busy)e.preventDefault()});
$('bulkSave').onclick=async()=>{
 if(busy||!selected.size)return;
 const type=$('bulkAction').value,value=type.includes('tags')?$('bulkTags').value:$('bulkTarget').value;
 if(type==='trash'&&!confirm('Move '+selected.size+' items to trash? You can undo this operation.'))return;
 bulkBusy(true);$('bulkProgress').hidden=false;$('bulkProgress').value=0;
 try{
  const n=await bulkOrganize(db,[...selected],{type,value},crypto.randomUUID(),(i,total)=>{$('bulkProgress').value=i/total*100});
  selected.clear();$('bulkDialog').close();await reload();say(n+' items updated. '+(n?'Undo is available.':'No changes needed.'));
 }catch(e){$('bulkStatus').textContent=e.message;$('bulkProgress').hidden=true}finally{bulkBusy(false)}
};
$('bulkUndo').onclick=async()=>{
 if(busy||!undoRecord)return;
 const token=undoRecord.token;bulkBusy(true);
 try{const n=await undoBulk(db,token);await reload();say('Undid changes to '+n+' items.')}
 catch(e){say('Undo failed: '+e.message);await reload()}finally{bulkBusy(false)}
};
$('bulkClear').onclick=()=>{selected.clear();render()};
$('export').onclick=()=>{const u=URL.createObjectURL(new Blob([JSON.stringify({schema:1,photos,albums:[...albums.values()]},null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=u;a.download='iris-catalog.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)};
for(const b of document.querySelectorAll('[data-view]'))b.onclick=()=>switchView(b.dataset.view);function closeImportSettings(){const settings=$('settingsOverview');if(settings?.open)settings.close();const legacy=$('importDialog');if(legacy?.open)legacy.close();}
let directFolderPending=false;
$('folder').addEventListener('cancel',()=>{directFolderPending=false});
async function importDevicePhotos(){
 if(busy||folderPickerPending||nativeFolder)return;
 resumeRequested=false;folderNotice();
 try{
  if(window.__minternetMnemosyne===true){if(managedBackup)requestNativeFolder(false,true,true);else requestNativeFolder(false,true);return;}
  if(folderHandle){let granted=await folderHandle.queryPermission({mode:'read'});if(granted!=='granted')granted=await folderHandle.requestPermission({mode:'read'});if(granted==='granted'){if(managedBackup)await rescan(false,true,true);else await rescan(false,true);return;}await pickFolder({automatic:true,managed:true});return;}
  if(typeof window.showDirectoryPicker==='function'){await pickFolder({automatic:true,managed:true});return;}
  directFolderPending=true;$('folder').click();
 }catch(e){say('Import could not start: '+String(e.message||e));}
}
for(const id of ['import','emptyImport'])$(id).onclick=()=>void importDevicePhotos();for(const b of document.querySelectorAll('[data-close]'))b.onclick=()=>{const dialog=b.closest('dialog');if(dialog.id==='detail')closeDetail();else dialog.close()};$('resumeImport').onclick=()=>{if(busy||!resumable(importSession))return;resumeRequested=true;const label=importSession.label;if(label===NATIVE_LABEL||label===NATIVE_DRIVES_LABEL){if(window.__minternetMnemosyne===true){requestNativeFolder(true,label===NATIVE_DRIVES_LABEL)}else{resumeRequested=false;folderNotice('Open this library in the updated Windows Minternet browser to resume native import.')}}else if(label==='Selected media'||label==='Dropped files'){$('files').click()}else if(label==='Selected folder'){$('folder').click()}else if(folderHandle?.name===label){closeImportSettings();rescan()}else pickFolder()};$('chooseFiles').onclick=()=>{resumeRequested=false;$('files').click()};$('chooseFolder').onclick=()=>{resumeRequested=false;pickFolder()};$('chooseFolderCopy').onclick=()=>{directFolderPending=false;if(busy||folderPickerPending)return;resumeRequested=false;folderNotice('Select an accessible folder to import its files once. This does not replace your connected folder.');$('folder').click()};$('cancelImport').onclick=()=>{cancel=true;if(nativeFolder){stopNative(nativeFolder);if(!nativeFolder.started){clearInterval(nativeFolder.watchdog);nativeFolder=null}}closeImportSettings()};$('files').onchange=()=>{const f=[...$('files').files];$('files').value='';if(!f.length)return;closeImportSettings();importFiles(f,resumeRequested&&importSession?.label==='Dropped files'?'Dropped files':'Selected media')};$('folder').onchange=()=>{const automatic=directFolderPending;directFolderPending=false;const f=[...$('folder').files];$('folder').value='';if(!f.length)return;closeImportSettings();importFiles(f,'Selected folder',{automatic,managed:automatic})};$('rescan').onclick=()=>rescan();$('search').oninput=()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>{selected.clear();pageIndex=0;render()},250)};$('sort').onchange=()=>{clearTimeout(searchTimer);pageIndex=0;render()};$('more').onclick=()=>{clearTimeout(searchTimer);pageIndex++;render()};$('previous').onclick=()=>{clearTimeout(searchTimer);pageIndex--;render()};document.addEventListener('dragover',e=>{e.preventDefault();document.body.classList.add('dragging')});document.addEventListener('dragleave',e=>{if(!e.relatedTarget)document.body.classList.remove('dragging')});document.addEventListener('drop',e=>{e.preventDefault();document.body.classList.remove('dragging');importFiles([...e.dataTransfer.files],'Dropped files')});

function node(tag,cls,text){const el=document.createElement(tag);if(cls)el.className=cls;if(text!==undefined)el.textContent=text;return el}
function navButton(text,action,cls=''){const b=node('button',cls,text);b.onclick=action;return b}
function present(id){if(!$(id).open)$(id).showModal();for(const list of $(id).querySelectorAll('.dialog-list'))paginateList(list,true)}
let highlighted=null;
function dashboardThumb(g,id,host){if(!id)return;previewQueue.enqueue(g,()=>thumbnailCache.get(id),blob=>{if(g!==generation||!host.isConnected)return;const u=URL.createObjectURL(blob);urls.push(u);const img=node('img','dashboard-thumb');img.alt='';img.src=u;host.replaceChildren(img)})}
const smartViews=[['images','Photos','▧'],['videos','Videos','▷'],['shorts','Shorts','◷'],['favorites','Favorites','♡']];

let summaryCache=null;
function dashboardSummary(){
 if(summaryCache?.rows===photos&&summaryCache?.albums===albums&&summaryCache?.smart===smartRecord)return summaryCache;
 const active=[],members=new Map(),people=new Map(),duplicates=[],counts=Object.fromEntries(smartViews.map(([v])=>[v,0]));let bytes=0,duplicateCount=0;
 for(const p of photos){
  bytes+=p.size;if(p.trashed)continue;active.push(p);
  for(const id of p.albums||[]){const a=members.get(id)||{count:0,cover:null};a.count++;if(!a.cover||p.date>a.cover.date)a.cover=p;members.set(id,a)}
  for(const tag of p.tags||[]){if(!/^person:/i.test(tag))continue;const name=tag.slice(7).trim();if(!name)continue;const key=personKey(name),item=people.get(key)||{name,photos:new Set(),cover:p};item.photos.add(p.id);people.set(key,item)}
  for(const [v] of smartViews)if(photoMatches(p,v,'',albums))counts[v]++;
  if(p.sources.length>1){duplicates.push(p);duplicateCount+=p.sources.length-1}
 }
 const smartCounts=new Map(smartRecord.rows.map(r=>[r.id,active.filter(p=>matchesSmart(p,r,albums)).length]));
 summaryCache={rows:photos,albums,smart:smartRecord,bytes,members,people:[...people.values()].sort((a,b)=>a.name.localeCompare(b.name)),duplicates,duplicateCount,counts,smartCounts,groups:orderedAlbums([...albums.values()])};
 return summaryCache;
}

function renderDashboard(g,page){
 const onHome=home&&!$('search').value.trim();$('dashboardExtras').hidden=!onHome;$('viewAll').hidden=!onHome;$('mediaHeading').textContent=onHome?'Recent Photos':viewName();$('saveSearch').hidden=!$('search').value.trim()||!SMART_BASES.includes(view);$('editCurrentAlbum').hidden=!view.startsWith('album:')&&!view.startsWith('smart:')&&!view.startsWith('event:')&&!view.startsWith('people:');$('editCurrentAlbum').textContent=view.startsWith('people:')?'Edit people group':view.startsWith('event:')?'Edit event / trip':view.startsWith('smart:')?'Edit smart album':'Edit album';const hour=new Date().getHours();$('heading').textContent=onHome?(hour<12?'Good morning! 👋':hour<18?'Good afternoon! 👋':'Good evening! 👋'):$('mediaHeading').textContent;$('welcome').hidden=!onHome;document.body.classList.toggle('dashboard-home',onHome);
 const summary=dashboardSummary(),{groups,members,duplicates}=summary;renderPeople(g,summary.people,onHome);
 const cards=$('albumCards');cards.replaceChildren();for(const a of groups.slice(0,3)){const info=members.get(a.id)||{count:0};const b=navButton('',()=>switchView('album:'+a.id),'album-card');const cover=node('div','album-cover','▱');b.append(cover,node('strong','',a.name),node('small','',info.count+' items'));cards.append(b);if(onHome)dashboardThumb(g,info.cover?.id,cover)}
 if(!groups.length)cards.append(navButton('+ Create your first album',()=>$('newAlbum').click(),'album-card empty-album'));
 setVirtualList($('albumOverviewList'),groups,a=>{const row=node('div','album-tree-row');const open=navButton(a.path+' · '+(members.get(a.id)?.count||0)+' items',()=>{$('albumsOverview').close();switchView('album:'+a.id)});open.title=a.path;const edit=navButton('Edit',()=>openAlbumEditor(a.id));edit.setAttribute('aria-label','Edit '+a.path);row.append(open,edit);return row},summary);
 const smart=smartViews.map(([v,label,icon])=>({v,label,icon,count:summary.counts[v]}));
 $('smartCards').replaceChildren(...smart.map(a=>{const b=navButton('',()=>switchView(a.v),'smart-card');b.append(node('span','smart-icon',a.icon),node('strong','',a.label),node('small','',a.count.toLocaleString()));return b}));
 $('smartOverviewList').replaceChildren(...smartRecord.rows.map(r=>{const row=node('div','album-tree-row'),count=summary.smartCounts.get(r.id)||0;const open=navButton(r.name+' · '+count,()=>{$('smartOverview').close();$('search').value='';switchView('smart:'+r.id,false)});open.setAttribute('aria-label','Open smart album '+r.name);const edit=navButton('Edit',()=>editSmart(r));edit.setAttribute('aria-label','Edit smart album '+r.name);row.append(open,edit);return row}),...smart.map(a=>navButton(a.label+' · '+a.count,()=>{$('smartOverview').close();switchView(a.v)})));
 $('duplicateCount').textContent=summary.duplicateCount.toLocaleString();setVirtualList($('duplicateList'),duplicates.length?duplicates:[null],p=>p?navButton(p.name+' · '+p.sources.length+' references',()=>{$('duplicatesOverview').close();openPhoto(p.id)}):node('p','','No duplicate references found.'),summary);
 highlighted=page.rows[0]||null;const image=$('highlightImage');image.replaceChildren(node('span','','▧'));$('highlightTitle').textContent=highlighted?.name||'Your memories';$('highlightMeta').textContent=highlighted?size(highlighted.size)+' · '+new Date(highlighted.date).toLocaleDateString():'Import a photo to get started.';for(const id of ['inspectPhoto','inspectDownload','inspectFavorite','inspectSlideshow','inspectShare'])$(id).disabled=!highlighted;$('inspectFavorite').textContent=highlighted?.favorite?'♡ Remove from favorites →':'♡ Add to favorites →';if(highlighted)dashboardThumb(g,highlighted.id,image);$('folderStatus').textContent=folderHandle?.name||'Choose a folder';
}
$('viewAll').onclick=()=>switchView('all',false);$('moreAlbums').onclick=()=>present('albumsOverview');
for(const id of ['navAlbums','albumQuick'])$(id).onclick=()=>present('albumsOverview');
for(const id of ['navPeople','peopleQuick'])$(id).onclick=()=>present('peopleOverview');
$('smartQuick').onclick=$('smartViewAll').onclick=()=>present('smartOverview');

let visualAnchor=null;

let groupResults=[],groupReviewed=new Set(),groupRun=null,groupRevision=null;
function groupButtons(running){
 for(const id of ['runGroups','groupThreshold','closeGroups'])$(id).disabled=running;
 $('cancelGroups').hidden=!running;$('groupProgress').hidden=!running;
}
function renderGroupMembers(){
 const group=groupResults[Number($('groupSelect').value)];
 if(!group){$('groupReview').hidden=true;return}
 $('groupReview').hidden=false;
 $('markGroupReviewed').textContent=groupReviewed.has(group.key)?'Mark unreviewed':'Mark reviewed';
 $('markGroupReviewed').disabled=busy;
 setVirtualList($('groupMembers'),group.members,(p)=>{
  const label=p.name+(p.id===group.members[0].id?' · Reference':'')+(p.width&&p.height?' · '+p.width+' × '+p.height:'');
  const button=navButton(label,()=>{$('visualGroupsDialog').close();openPhoto(p.id)});
  button.title=label;return button;
 },{});
}
function renderGroupChoices(keep=0){
 const page=groupPage(groupResults,keep);
 $('groupSelect').replaceChildren(...page.items.map((g,i)=>option(String(page.start+i),'Group '+(page.start+i+1)+' · '+g.members.length+' photos'+(groupReviewed.has(g.key)?' · Reviewed':''))));
 $('groupPageNav').hidden=groupResults.length<=GROUP_PAGE_SIZE;$('groupPagePrev').disabled=!page.previous;$('groupPageNext').disabled=!page.next;
 $('groupPageLabel').textContent=(page.start+1)+'–'+Math.min(page.start+GROUP_PAGE_SIZE,groupResults.length)+' / '+groupResults.length;
 if(groupResults.length){$('groupSelect').value=String(page.selected);renderGroupMembers()}else $('groupReview').hidden=true;
}
$('groupSelect').onchange=renderGroupMembers;
$('groupPagePrev').onclick=()=>renderGroupChoices(groupPage(groupResults,Number($('groupSelect').value)).start-GROUP_PAGE_SIZE);
$('groupPageNext').onclick=()=>renderGroupChoices(groupPage(groupResults,Number($('groupSelect').value)).start+GROUP_PAGE_SIZE);
$('openVisualGroups').onclick=()=>{
 if(busy)return;
 $('duplicatesOverview').close();groupResults=[];groupRevision=null;$('groupReview').hidden=true;$('groupStatus').textContent='Select sensitivity, then scan the current collection. Unindexed photos will be reported separately.';groupButtons(false);present('visualGroupsDialog');
};
$('closeGroups').onclick=()=>{if(!groupRun)$('visualGroupsDialog').close()};
$('cancelGroups').onclick=()=>{if(groupRun)groupRun.cancel=true};
$('visualGroupsDialog').addEventListener('cancel',e=>{if(groupRun){e.preventDefault();groupRun.cancel=true}});
$('groupThreshold').onchange=()=>{groupResults=[];groupRevision=null;$('groupReview').hidden=true;$('groupStatus').textContent='Find groups again with this sensitivity.'};
$('runGroups').onclick=async()=>{
 if(busy)return;busy=true;const run={cancel:false};groupRun=run;groupButtons(true);$('groupReview').hidden=true;groupResults=[];groupRevision=null;$('groupProgress').value=0;
 try{
  await reload();
  const revision=catalogToken,threshold=Number($('groupThreshold').value),rows=(view==='advanced'?advancedIndex.result(photos,albums,advancedFilter,$('search').value.trim(),$('sort').value,activeDocumentIds):libraryView.result(photos,albums,view,$('search').value.trim(),$('sort').value));
  const work=buildIndexedGroups(rows,threshold);
  let result;
  while(!run.cancel){
   const start=performance.now();let state,units=0;
   do{state=work.next();units++}while(!state.done&&units<256&&performance.now()-start<8);
   if(state.done){result=state.value;break}
   $('groupProgress').value=state.value.total?100*state.value.processed/state.value.total:0;
   $('groupStatus').textContent=state.value.processed+' / '+state.value.total+' indexed photos · '+state.value.work.toLocaleString()+' work units';
   await new Promise(r=>setTimeout(r,0));
  }
  if(run.cancel){$('groupStatus').textContent='Scan cancelled. No changes made.';return}
  if(!result)throw Error('Group scan did not finish');
  const records=[];
  for(let i=0;i<result.groups.length&&!run.cancel;i+=16){const members=result.groups.slice(i,i+16);records.push(...await Promise.all(members.map(async group=>({key:await groupKey(group,threshold),members:group}))));$('groupStatus').textContent='Preparing review groups '+records.length+' / '+result.groups.length;await new Promise(r=>setTimeout(r,0))}
  if(run.cancel){$('groupStatus').textContent='Scan cancelled. No changes made.';return}
  const latest=await readCatalog(db,revision);
  if(latest.token!==revision||(latest.smart?.token??null)!==smartRecord.token)throw Error('Catalog changed during scan; run again.');
  groupReviewed=new Set(await get(db,'settings',GROUP_REVIEW_KEY)||[]);groupResults=records;groupRevision=revision;
  $('groupStatus').textContent=records.length+' groups · '+result.indexed+' indexed · '+result.pending+' awaiting indexing · '+result.excluded+' unsupported or low detail';
  renderGroupChoices();
 }catch(e){$('groupStatus').textContent=e.message}
 finally{groupRun=null;busy=false;groupButtons(false);$('markGroupReviewed').disabled=false}
};
$('markGroupReviewed').onclick=async()=>{
 if(busy)return;const index=Number($('groupSelect').value),group=groupResults[index];if(!group)return;
 busy=true;$('markGroupReviewed').disabled=true;
 try{
  const latest=await readCatalog(db,groupRevision);
  if(latest.token!==groupRevision)throw Error('Catalog changed. Find groups again before reviewing.');
  groupReviewed=new Set(await setGroupReviewed(db,group.key,!groupReviewed.has(group.key)));
  renderGroupChoices(index);
 }catch(e){$('groupStatus').textContent=e.message}
 finally{busy=false;$('markGroupReviewed').disabled=false}
};

let visualJob=null,visualRun=null,visualError='';
function visualScanStatus(){
 const pending=photos.filter(eligible).length,r=visualJob;
 const message=visualRun?'Indexing library · '+visualRun.done+' / '+visualRun.total+' processed':pending.toLocaleString()+' photos awaiting visual indexing';
 const saved=r?' · '+r.indexed+' indexed, '+r.excluded+' excluded, '+r.skipped+' skipped in last session':'';
 $('visualScanStatus').textContent=visualError||message+saved+(!visualRun&&r?.state==='running'?' · interrupted session can be resumed':'');
 $('scanVisual').textContent=r&&r.state!=='finished'?'Resume visual indexing':'Index entire library';
 $('scanVisual').disabled=busy||pending===0;$('pauseVisual').hidden=!visualRun;$('pauseVisual').disabled=!!visualRun?.cancel;
 $('visualScanProgress').hidden=!visualRun;if(visualRun)$('visualScanProgress').value=visualRun.total?100*visualRun.done/visualRun.total:0;
 $('openVisualGroups').disabled=!!visualRun;
}
async function runVisualIndex(){
 if(busy)return;busy=true;visualError='';const token=crypto.randomUUID(),run={cancel:false,done:0,total:0};visualRun=run;let started=false,entries=[];
 async function flush(){
  if(!entries.length)return;
  visualJob=await commitVisualIndex(db,token,entries);run.done+=entries.length;entries=[];visualScanStatus();
  await new Promise(r=>setTimeout(r,0));
 }
 try{
  await reload();
  const queue=pendingVisualIds(photos);run.total=queue.length;
  if(!queue.length)return;
  const old=await get(db,'settings',VISUAL_JOB_KEY);
  if(old?.state==='running'&&!confirm('Resume the unfinished indexing session? Any older session will stop safely.'))return;
  visualJob=await startVisualIndex(db,old?.token??null,token);started=true;visualScanStatus();
  for(const id of queue){
   if(run.cancel)break;
   const photo=await get(db,'photos',id);
   if(!eligible(photo)){run.done++;continue}
   const blob=await get(db,'originals',id);
   if(!blob)throw Error('Missing original: '+photo.name+'. Previously completed batches remain safe.');
   entries.push({id,meta:await extractVisual(blob)});
   if(entries.length>=VISUAL_BATCH)await flush();
   if(document.hidden)await new Promise(r=>setTimeout(r,50));
   else await new Promise(r=>setTimeout(r,0));
  }
  await flush();visualJob=await stopVisualIndex(db,token,run.cancel?'paused':'finished');
 }catch(e){
  visualError='Visual indexing stopped: '+e.message;
  if(started)try{visualJob=await stopVisualIndex(db,token,'interrupted')}catch{}
 }finally{
  visualRun=null;busy=false;
  try{await reload();visualJob=await get(db,'settings',VISUAL_JOB_KEY)}catch(e){visualError='Index refresh failed: '+e.message}
  visualScanStatus();say(visualError||(visualJob?.state==='finished'?'Visual indexing finished.':visualJob?.state==='paused'?'Visual indexing paused. Resume from Duplicates.':'Visual indexing session unchanged.'))
 }
}
$('scanVisual').onclick=runVisualIndex;
$('pauseVisual').onclick=()=>{if(visualRun){visualRun.cancel=true;visualScanStatus()}};

function renderSimilar(){
 const result=similarPhotos(visualAnchor,photos,Number($('similarThreshold').value));
 $('similarAnchor').textContent='Reference: '+visualAnchor.name;
 $('similarSummary').textContent=result.total+' possible matches · '+result.indexed+' other indexed photos · '+result.pending+' awaiting indexing'+(result.total>100?' · showing closest 100':'');
 setVirtualList($('similarList'),result.matches.length?result.matches:[null],hit=>{
  if(!hit)return node('p','','No matching indexed photos.');
  const button=navButton(hit.photo.name+' · '+hit.distance+' / 128 difference bits',()=>{$('similarDialog').close();openPhoto(hit.photo.id)});
  button.title='Heuristic similarity, not proof of duplication';return button;
 },{});
}
$('similarThreshold').onchange=()=>{if(visualAnchor)renderSimilar()};
$('similarOriginal').onclick=()=>{if(visualAnchor){$('similarDialog').close();openPhoto(visualAnchor.id)}};
$('findSimilar').onclick=async()=>{
 if(busy||!current)return;const id=current.id;busy=true;$('findSimilar').disabled=true;
 try{
  let anchor=await get(db,'photos',id);if(!anchor||anchor.trashed||anchor.kind==='video')return;
  if(!validFingerprint(anchor.visualFingerprint)&&eligible(anchor)){
   const meta=await extractVisual(await get(db,'originals',id));await edit(db,id,meta);anchor=await get(db,'photos',id);await reload();
  }
  if(!validFingerprint(anchor?.visualFingerprint)){say('Visual comparison unavailable for this photo (unsupported or low detail).');return}
  visualAnchor=anchor;closeDetail();renderSimilar();present('similarDialog');
 }catch(e){say('Visual comparison failed: '+e.message)}finally{busy=false;$('findSimilar').disabled=false}
};

for(const id of ['navDuplicates','duplicatesQuick'])$(id).onclick=()=>{visualScanStatus();present('duplicatesOverview');if(!visualRun)get(db,'settings',VISUAL_JOB_KEY).then(r=>{if(!visualRun){visualJob=r;visualScanStatus()}}).catch(e=>say(e.message))};
for(const id of ['navSettings','headerSettings'])$(id).onclick=()=>present('settingsOverview');
$('navSearch').onclick=()=>{switchView('all',false);$('search').focus()};$('navImports').onclick=()=>void importDevicePhotos();$('createAlbumQuick').onclick=()=>$('newAlbum').click();$('albumOverviewCreate').onclick=()=>{$('albumsOverview').close();$('newAlbum').click()};$('sourceQuick').onclick=$('cloudQuick').onclick=()=>{if($('inspectorDialog').open)$('inspectorDialog').close();void importDevicePhotos()};$('settingsRescan').onclick=()=>{$('settingsOverview').close();rescan()};$('settingsExport').onclick=()=>$('export').click();
$('inspectPhoto').onclick=()=>{if(highlighted){if($('inspectorDialog').open)$('inspectorDialog').close();openPhoto(highlighted.id)}};$('inspectFavorite').onclick=async()=>{if(highlighted){await edit(db,highlighted.id,{favorite:!highlighted.favorite});await reload()}};$('inspectDownload').onclick=async()=>{const p=highlighted;if(!p)return;const blob=await get(db,'originals',p.id);if(!blob)return;const u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download=p.name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)};
document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&!document.querySelector('dialog[open]')){e.preventDefault();switchView('all',false);$('search').focus()}});
navigator.storage?.estimate?.().then(({usage,quota})=>{if(quota){$('storageFill').style.width=Math.min(100,100*(usage||0)/quota)+'%';$('quotaInfo').textContent=size(usage||0)+' of '+size(quota)+' browser quota'}}).catch(()=>{});


function renderPeople(g,entries,onHome){
 const cards=$('peopleCards'),list=$('peopleOverviewList');cards.replaceChildren();
 function openPerson(item){if($('peopleOverview').open)$('peopleOverview').close();$('search').value='';switchView('person:'+item.name,false)}
 for(const item of entries.slice(0,4)){const b=navButton('',()=>openPerson(item),'person-card'),face=node('div','person-face',item.name.slice(0,1).toUpperCase());b.append(face,node('strong','',item.name),node('small','',item.photos.size+' photos'));cards.append(b);if(onHome)dashboardThumb(g,item.cover.id,face)}
 setVirtualList(list,entries.length?entries:[null],item=>item?navButton(item.name+' · '+item.photos.size+' photos',()=>openPerson(item)):node('p','','No named people yet.'),dashboardSummary());
 const add=navButton('',()=>present('peopleOverview'),'person-card');add.append(node('div','person-face add-person','+'),node('strong','','Add Person'));cards.append(add);

}
for(const b of document.querySelectorAll('#mediaFilters button'))$('settingsFilters').append(navButton(b.textContent,()=>{$('settingsOverview').close();switchView(b.dataset.view)}));
$('settingsSort').onchange=()=>{$('sort').value=$('settingsSort').value;$('sort').dispatchEvent(new Event('change'))};
let slides=[],slideIndex=0,slideUrl=null,slideGeneration=0;
async function showSlide(){const generation=++slideGeneration,p=slides[slideIndex];if(!p)return;const blob=await get(db,'originals',p.id);if(generation!==slideGeneration||!$('slideshow').open)return;if(slideUrl)URL.revokeObjectURL(slideUrl);slideUrl=blob?URL.createObjectURL(blob):null;if(slideUrl)$('slideImage').src=slideUrl;else $('slideImage').removeAttribute('src');$('slideTitle').textContent=p.name;$('slideCount').textContent=(slideIndex+1)+' / '+slides.length;$('slidePrev').disabled=slideIndex===0;$('slideNext').disabled=slideIndex===slides.length-1;}
$('inspectSlideshow').onclick=()=>{slides=photos.filter(p=>!p.trashed&&p.kind!=='video'&&!isVideo(p)).sort((a,b)=>b.date-a.date);if(!slides.length){say('No photos to display.');return}slideIndex=Math.max(0,slides.findIndex(p=>p.id===highlighted?.id));if($('inspectorDialog').open)$('inspectorDialog').close();present('slideshow');showSlide()};
$('slidePrev').onclick=()=>{if(slideIndex>0){slideIndex--;showSlide()}};
$('slideNext').onclick=()=>{if(slideIndex<slides.length-1){slideIndex++;showSlide()}};
$('slideshow').onclose=()=>{slideGeneration++;if(slideUrl)URL.revokeObjectURL(slideUrl);slideUrl=null;$('slideImage').removeAttribute('src');slides=[]};
$('inspectShare').onclick=async()=>{const p=highlighted;if(!p)return;const blob=await get(db,'originals',p.id);if(!blob)return;const file=new File([blob],p.name,{type:blob.type});if(navigator.canShare?.({files:[file]})){try{await navigator.share({files:[file]})}catch(e){if(e.name!=='AbortError')say('Share unavailable; download the original instead.')}}else $('inspectDownload').click()};


const listPages=new WeakMap(),virtualLists=new WeakMap();
function setVirtualList(list,rows,make,revision){const prev=virtualLists.get(list);if(prev?.revision===revision)return;virtualLists.set(list,{rows,make,revision});list.replaceChildren();if(list.closest('dialog')?.open)paginateList(list,true)}
function paginateList(list,reset=false){
 const virtual=virtualLists.get(list),rows=virtual?virtual.rows:[...list.children];let state=listPages.get(list);
 if(!state){
  const controls=node('div','list-pager');const previous=navButton('‹ Previous',()=>{state.index--;paginateList(list)}),next=navButton('Next ›',()=>{state.index++;paginateList(list)}),label=node('span','','');controls.append(previous,label,next);list.after(controls);state={index:0,controls,previous,next,label};listPages.set(list,state);
 }
 const height=window.visualViewport?.height||innerHeight;
 const limit=list.id==='groupMembers'?Math.max(1,Math.min(5,Math.floor((height-490)/46))):list.id==='membership'?Math.max(1,Math.min(5,Math.floor((height-490)/32))):Math.max(1,Math.min(10,Math.floor((height-300)/46)));
 if(reset)state.index=0;
 const pages=Math.max(1,Math.ceil(rows.length/limit));state.index=Math.max(0,Math.min(pages-1,state.index));
 if(virtual)list.replaceChildren(...rows.slice(state.index*limit,(state.index+1)*limit).map(virtual.make));else rows.forEach((row,i)=>row.hidden=i<state.index*limit||i>=(state.index+1)*limit);
 state.controls.hidden=pages<=1;state.previous.disabled=state.index===0;state.next.disabled=state.index===pages-1;state.label.textContent=(state.index+1)+' / '+pages;
}
function setPhotoPane(pane){$('detail').dataset.pane=pane;$('photoPreviewTab').setAttribute('aria-pressed',String(pane==='preview'));$('photoOrganizeTab').setAttribute('aria-pressed',String(pane==='organize'))}
$('photoPreviewTab').onclick=()=>setPhotoPane('preview');$('photoOrganizeTab').onclick=()=>setPhotoPane('organize');
const inspector=$('inspector'),shell=document.querySelector('.app-shell'),storageParent=$('storage').parentNode;
$('openInspector').onclick=()=>present('inspectorDialog');
function measureViewport(){
 document.documentElement.style.setProperty('--visible-height',Math.max(1,Math.floor(innerHeight))+'px');
 for(const list of document.querySelectorAll('dialog[open] .dialog-list, #detail[open] #membership'))paginateList(list);
 renderNav();
}
let fitFrame=0;
function fitGrid(){
 cancelAnimationFrame(fitFrame);fitFrame=requestAnimationFrame(()=>{
  const grid=$('grid'),width=grid.clientWidth,height=grid.clientHeight;if(!width||!height)return;
  const onHome=home&&!$('search').value.trim();
  const density=parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--unit'))||1;
  const gap=parseFloat(getComputedStyle(grid).columnGap)||0;
  const edge=(innerWidth<650?96:128)*density,rowEdge=(innerWidth<650?92:118)*density;
  const cols=Math.max(1,Math.min(onHome?6:12,Math.floor((width+gap)/(edge+gap))));
  const rows=onHome?Math.max(1,Math.min(2,Math.ceil(6/cols),Math.floor((height+gap)/(75*density+gap)))):Math.max(1,Math.min(12,Math.floor((height+gap)/(rowEdge+gap))));
  grid.style.setProperty('--tile-cols',cols);grid.style.setProperty('--tile-rows',rows);
  const next=Math.min(120,onHome?Math.min(6,cols*rows):cols*rows);
  if(next!==pageCapacity){const first=pageIndex*pageCapacity;pageCapacity=next;pageIndex=onHome?0:Math.floor(first/next);render()}
 });
}
// Cache maintenance is local to this origin; never send media or identifiers.
let cacheDirty=false;
let cacheChannel=null;
try{if(typeof BroadcastChannel==='function')cacheChannel=new BroadcastChannel('mnemosyne-thumbnail-maintenance-v1')}catch{}
function refreshChangedCache(){cacheDirty=false;thumbnailCache.clear();return reload().catch(e=>{cacheDirty=true;say('Cache refresh failed: '+e.message)})}
if(cacheChannel)cacheChannel.onmessage=e=>{if(e.data!=='cache-changed')return;cacheDirty=true;thumbnailCache.clear();if(!document.hidden)void refreshChangedCache()};
function cacheMaintenanceChanged(){try{cacheChannel?.postMessage('cache-changed')}catch{}}
function checkCacheOnReturn(redraw=false){
 if(document.hidden)return;
 if(cacheDirty){void refreshChangedCache();return}
 const revision=reloadRevision;
 void readCacheState(db).then(state=>{
  if(document.hidden||revision!==reloadRevision)return;
  if(cacheDirty||state.mib!==diskBudget||state.revision!==diskRevision)return refreshChangedCache();
  if(redraw)render();
 }).catch(()=>{if(redraw&&!document.hidden&&revision===reloadRevision)render()});
}
document.addEventListener('visibilitychange',()=>{
 if(document.hidden){previewQueue.setPaused(true);thumbnailCache.clear();return}
 previewQueue.reset();thumbnailCache.clear();previewQueue.setPaused(false);
 checkCacheOnReturn(true);
});
window.addEventListener('focus',()=>checkCacheOnReturn());
window.addEventListener('resize',()=>{measureViewport();fitGrid()});
window.visualViewport?.addEventListener('resize',()=>{measureViewport();fitGrid()});
new ResizeObserver(fitGrid).observe($('grid'));
measureViewport();
// Check for a newer shell independently of catalog initialization. Never
// reload automatically while an import or unsaved dialog may be active.
if('serviceWorker'in navigator){
 const sw=navigator.serviceWorker;let previousController=sw.controller,updatePending=false;
 const reveal=()=>{updatePending=true;$('updateShell').hidden=false};
 sw.addEventListener('controllerchange',()=>{if(previousController&&sw.controller!==previousController)reveal();previousController=sw.controller});
 $('updateShell').onclick=()=>{if(updatePending&&confirm('Reload to use the updated application? Saved library items remain on this device. Finish active imports or unsaved edits first.'))location.reload()};
 sw.register('./sw.js',{updateViaCache:'none'}).then(reg=>{
  reg.update().catch(()=>{});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)reg.update().catch(()=>{})});
 }).catch(console.warn);
}

$('settingsBackup').onclick=()=>{$('settingsOverview').close();$('backupStatus').textContent='';present('backupDialog')};
let legacyPlan=null;
function backupBusy(value){
 busy=value;for(const id of ['saveBackup','chooseBackup','closeBackup','backupRecognition','backupEncrypt','backupPassword','backupConfirm','legacyPreview','legacyMigrate'])$(id).disabled=value;
}
$('backupDialog').addEventListener('cancel',e=>{if(busy)e.preventDefault()});
$('backupDialog').addEventListener('close',()=>{legacyPlan=null;$('legacyReport').textContent='';$('legacyMigrate').hidden=true;$('backupPassword').value='';$('backupConfirm').value='';$('backupEncrypt').checked=false;$('backupRecognition').checked=false});
$('saveBackup').onclick=async()=>{
 if(busy)return;backupBusy(true);
 try{
  $('backupStatus').textContent='Reading library…';
  const encrypted=$('backupEncrypt').checked,password=$('backupPassword').value;
  if(encrypted&&(password!==$('backupConfirm').value||[...password].length<12))throw Error('Enter matching passwords of at least 12 characters');
  const snapshot=await backupSnapshot(db,{includeRecognition:$('backupRecognition').checked});
  const plain=await encodeBackup(snapshot,(n,total)=>{$('backupStatus').textContent='Verifying '+n+' / '+total});
  const archive=encrypted?await encryptBackup(plain,password,(n,total)=>{$('backupStatus').textContent='Encrypting '+n+' / '+total}):plain;
  const url=URL.createObjectURL(archive),a=document.createElement('a');a.href=url;a.download='mnemosyne-'+new Date().toISOString().slice(0,10)+(encrypted?'.mnbenc':'.mnbweb');a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
  $('backupStatus').textContent='Verified backup download started.';
 }catch(e){$('backupStatus').textContent='Backup failed: '+e.message}finally{$('backupPassword').value='';$('backupConfirm').value='';backupBusy(false)}
};
$('legacyPreview').onclick=async()=>{if(busy)return;legacyPlan=null;$('legacyMigrate').hidden=true;backupBusy(true);try{$('legacyReport').textContent='Reading old library…';const raw=await readLegacy();if(!raw){$('legacyReport').textContent='No pre-replacement library found in this browser profile and origin.';return}const plan=await prepareLegacy(raw,(n,total)=>{$('legacyReport').textContent='Verifying '+n+' / '+total});const r=plan.report;legacyPlan=plan;$('legacyReport').textContent=r.rows+' old records → '+r.originals+' unique originals; '+r.albums+' albums; '+r.duplicateRows+' duplicate rows combined; '+r.renamedAlbums+' album names disambiguated. '+r.legacyEdits+' edited previews and '+r.reviewRecords+' old analysis records are not transferred. '+r.uncachedThumbs+' incompatible thumbnails omitted; '+r.missingHashes+' originals newly hashed; '+r.conflicts+' duplicate metadata conflicts resolved (earliest date, any favorite, trash only if all copies trashed). Old database remains untouched.';$('legacyMigrate').hidden=!r.rows&&!r.albums}catch(e){$('legacyReport').textContent='Legacy preview failed: '+e.message}finally{backupBusy(false)}};
$('legacyMigrate').onclick=async()=>{if(busy||!legacyPlan||!confirm('Restore the verified legacy preview into an empty current library? Old files and metadata remain untouched; unsupported preview edits and analysis are not transferred.'))return;backupBusy(true);try{await restoreEmptyLibrary(db,legacyPlan.snapshot);legacyPlan=null;$('legacyMigrate').hidden=true;selected.clear();view='all';home=true;pageIndex=0;$('search').value='';await reload();$('legacyReport').textContent='Legacy library restored. Original legacy database preserved.'}catch(e){$('legacyReport').textContent='Migration failed: '+e.message}finally{backupBusy(false)}};
$('chooseBackup').onclick=()=>{if(!busy){$('backupFile').value='';$('backupFile').click()}};
$('backupFile').onchange=async()=>{
 const file=$('backupFile').files[0];if(!file||busy)return;backupBusy(true);
 try{
  $('backupStatus').textContent='Checking archive…';
  const archive=await isEncryptedBackup(file)?await decryptBackup(file,$('backupPassword').value,(n,total)=>{$('backupStatus').textContent='Authenticating '+n+' / '+total}):file;
  const snapshot=await decodeBackup(archive,(n,total)=>{$('backupStatus').textContent='Verifying '+n+' / '+total});
  if(snapshot.recognition!==undefined&&!confirm('Restore private recognition records, including hidden transcriptions and face-region names, from this archive?')){ $('backupStatus').textContent='Restore cancelled; library unchanged.';return; }
  await restoreEmptyLibrary(db,snapshot);
  selected.clear();view='all';home=true;pageIndex=0;$('search').value='';await reload();
  $('backupStatus').textContent='Restored '+snapshot.items.length+' originals and '+snapshot.albums.length+' albums.';
 }catch(e){$('backupStatus').textContent='Restore failed: '+e.message}finally{$('backupPassword').value='';$('backupConfirm').value='';backupBusy(false);$('backupFile').value=''}
};


let filing={token:null,rules:[]},editingRule=null,filingPlan=null;
function refreshRuleList(id=$('ruleList').value){
 $('ruleList').replaceChildren(...filing.rules.map((r,i)=>option(r.id,(i+1)+'. '+(r.enabled?'':'[Off] ')+r.name)));
 if(filing.rules.some(r=>r.id===id))$('ruleList').value=id;
 const i=filing.rules.findIndex(r=>r.id===$('ruleList').value);
 for(const k of ['editRule','toggleRule','deleteRule'])$(k).disabled=i<0||busy;
 $('upRule').disabled=i<=0||busy;$('downRule').disabled=i<0||i>=filing.rules.length-1||busy;$('newRule').disabled=filing.rules.length>=50||busy;$('previewRules').disabled=busy||!filing.rules.some(r=>r.enabled);
}
$('ruleList').onchange=()=>refreshRuleList();
$('settingsRules').onclick=async()=>{if(busy)return;try{filing=(await get(db,'settings',RULES_KEY))||{token:null,rules:[]};$('settingsOverview').close();$('rulesStatus').textContent='';refreshRuleList();present('rulesDialog')}catch(e){say(e.message)}};
function ruleFields(){const type=$('ruleAction').value;$('ruleAlbumField').hidden=!['add-album','primary'].includes(type);$('ruleTagsField').hidden=type!=='add-tags';$('ruleMatch').placeholder=$('ruleField').value.startsWith('date-')?'YYYY-MM-DD':'Match value'}
$('ruleAction').onchange=$('ruleField').onchange=ruleFields;
function editFiling(r=null){
 editingRule=r?.id||null;$('ruleName').value=r?.name||'';$('ruleField').value=r?.field||'path';$('ruleMatch').value=r?.match||'';$('ruleAction').value=r?.action||(albums.size?'add-album':'add-tags');$('ruleTags').value=r?.action==='add-tags'?r.value:'';
 $('ruleAlbum').replaceChildren(...orderedAlbums([...albums.values()]).map(a=>option(a.id,a.path)));
 if(r&&['primary','add-album'].includes(r.action))$('ruleAlbum').value=r.value;
 $('ruleError').textContent='';ruleFields();$('rulesDialog').close();present('ruleEditor');
}
$('newRule').onclick=()=>editFiling();$('editRule').onclick=()=>editFiling(filing.rules.find(r=>r.id===$('ruleList').value));$('cancelRule').onclick=()=>{if(!busy){$('ruleEditor').close();present('rulesDialog')}};
async function persistFiling(rows,id,err){
 if(busy)return false;busy=true;$('saveRule').disabled=true;
 try{filing=await saveFilingRules(db,filing.token,rows,crypto.randomUUID());return true}catch(e){$(err).textContent=e.message;return false}finally{busy=false;$('saveRule').disabled=false;refreshRuleList(id)}
}
$('saveRule').onclick=async()=>{
 if(busy)return;
 try{
  const existing=filing.rules.find(r=>r.id===editingRule),action=$('ruleAction').value;
  const [r]=validateRules([{id:editingRule||crypto.randomUUID(),name:$('ruleName').value,enabled:existing?.enabled??true,field:$('ruleField').value,match:$('ruleMatch').value,action,value:action==='add-tags'?$('ruleTags').value:$('ruleAlbum').value}],new Set(albums.keys()));
  if(await persistFiling(existing?filing.rules.map(x=>x.id===r.id?r:x):[...filing.rules,r],r.id,'ruleError')){$('ruleEditor').close();present('rulesDialog')}
 }catch(e){$('ruleError').textContent=e.message}
};
async function modifyFiling(kind){
 if(busy)return;const id=$('ruleList').value,i=filing.rules.findIndex(r=>r.id===id),rows=filing.rules.slice();if(i<0)return;
 if(kind==='delete'){if(!confirm('Delete rule? Existing media organization stays unchanged.'))return;rows.splice(i,1)}
 else if(kind==='toggle')rows[i]={...rows[i],enabled:!rows[i].enabled};
 else{const k=i+(kind==='up'?-1:1);if(k<0||k>=rows.length)return;[rows[i],rows[k]]=[rows[k],rows[i]]}
 await persistFiling(rows,id,'rulesStatus');
}
$('toggleRule').onclick=()=>modifyFiling('toggle');$('upRule').onclick=()=>modifyFiling('up');$('downRule').onclick=()=>modifyFiling('down');$('deleteRule').onclick=()=>modifyFiling('delete');
$('previewRules').onclick=async()=>{
 if(busy)return;
 try{
  await reload();const rows=(view==='advanced'?advancedIndex.result(photos,albums,advancedFilter,$('search').value.trim(),$('sort').value,activeDocumentIds):libraryView.result(photos,albums,view,$('search').value.trim(),$('sort').value));
  filingPlan={...previewRules(rows,filing.rules,new Set(albums.keys())),token:filing.token};
  $('ruleSummary').textContent=filingPlan.matched+' matched · '+filingPlan.changed+' would change'+(filingPlan.tooMany?' — narrow your search to 1,000 changes or fewer.':'');
  $('ruleResults').replaceChildren(...filing.rules.filter(r=>r.enabled).map(r=>node('div','rule-preview-row',r.name+': '+(filingPlan.counts[r.id]||0)+' matches')),...filingPlan.entries.map(e=>node('div','rule-preview-row',e.name+' — '+(e.before.primary!==e.after.primary?'primary album; ':'')+(e.before.albums.length!==e.after.albums.length?'album; ':'')+(e.before.tags.length!==e.after.tags.length?'tags; ':'')+(e.before.favorite!==e.after.favorite?'favorite':''))));
  $('applyRules').disabled=!filingPlan.changed||filingPlan.tooMany;$('ruleProgress').hidden=true;$('ruleApplyStatus').textContent='';$('rulesDialog').close();present('rulePreview');
 }catch(e){$('rulesStatus').textContent=e.message}
};
$('backRules').onclick=()=>{if(!busy){$('rulePreview').close();present('rulesDialog')}};
for(const id of ['ruleEditor','rulePreview'])$(id).addEventListener('cancel',e=>{if(busy)e.preventDefault()});
$('applyRules').onclick=async()=>{
 if(busy||!filingPlan||filingPlan.tooMany||!filingPlan.changed)return;
 busy=true;$('applyRules').disabled=$('backRules').disabled=true;$('ruleProgress').hidden=false;$('ruleProgress').value=0;
 try{const n=await applyFilingRules(db,filingPlan.token,filingPlan.entries,crypto.randomUUID(),(i,total)=>{$('ruleProgress').value=i/total*100});$('rulePreview').close();filingPlan=null;await reload();say(n+' items filed. Undo is available.')}
 catch(e){$('ruleApplyStatus').textContent=e.message;filingPlan=null}finally{busy=false;$('backRules').disabled=false;selection()}
};


let smartEditing=null;
function smartDraft(){
 return {id:smartEditing||'draft',name:$('smartName').value.trim()||'Untitled',base:$('smartBase').value,query:$('smartQuery').value,tags:$('smartTags').value,favorite:$('smartFavorite').value};
}
function previewSmart(){
 try{const [r]=validateSmart([smartDraft()]);$('smartMatchCount').textContent=photos.filter(p=>matchesSmart(p,r,albums)).length+' matching items';$('smartError').textContent=''}
 catch(e){$('smartMatchCount').textContent='';$('smartError').textContent=e.message}
}
for(const id of ['smartName','smartQuery','smartTags','smartBase','smartFavorite'])$(id).oninput=previewSmart;
function editSmart(r=null,saveSearch=false){
 if(busy)return;
 smartEditing=r?.id||null;
 $('smartTitle').textContent=r?'Edit smart album':'New smart album';$('smartName').value=r?.name||'';
 const current=smartMap.get(view.slice(6));
 $('smartBase').value=r?.base||(saveSearch?(current?.base||view):'all');
 $('smartQuery').value=r?.query??(saveSearch?$('search').value.trim():'');
 $('smartTags').value=r?.tags??(saveSearch?current?.tags||'':'');$('smartFavorite').value=r?.favorite??(saveSearch?current?.favorite||'any':'any');
 $('deleteSmart').hidden=!r;
 if($('smartOverview').open)$('smartOverview').close();previewSmart();present('smartEditor');
}
$('newSmart').onclick=()=>editSmart();
$('saveSearch').onclick=()=>{if(view.startsWith('smart:')){say('Edit the existing smart album or save a search from a standard collection.');return}editSmart(null,true)};
$('cancelSmart').onclick=()=>{if(!busy)$('smartEditor').close()};
$('smartEditor').addEventListener('cancel',e=>{if(busy)e.preventDefault()});
async function writeSmart(action){
 if(busy)return;busy=true;for(const id of ['saveSmart','deleteSmart','cancelSmart'])$(id).disabled=true;
 try{
  await changeSmart(db,smartRecord.token,action,crypto.randomUUID());$('smartEditor').close();await reload();
  if(action.type==='save'){$('search').value='';switchView('smart:'+action.id,false)}
  say(action.type==='save'?'Smart album saved. Membership updates automatically.':'Smart album deleted; originals unchanged.');
 }catch(e){$('smartError').textContent=e.message}
 finally{busy=false;for(const id of ['saveSmart','deleteSmart','cancelSmart'])$(id).disabled=false;selection()}
}
$('saveSmart').onclick=()=>{
 if(!$('smartName').value.trim()){$('smartError').textContent='Enter a collection name';return}
 const id=smartEditing||crypto.randomUUID();
 writeSmart({type:'save',id,create:!smartEditing,record:{...smartDraft(),id}});
};
$('deleteSmart').onclick=()=>{if(smartEditing&&confirm('Delete this smart album? No media or physical albums will be deleted.'))writeSmart({type:'delete',id:smartEditing})};


let eventEditing=null;
function timelineMonth(){return $('timelineMonth').value}
function browseDate(key){for(const id of ['timelineDialog','eventsDialog','eventEditor'])if($(id).open)$(id).close();$('search').value='';$('sort').value='old';switchView(key,false)}
function drawCalendar(){
 try{
  const month=timelineMonth(),result=monthGrid(photos,month);
  const children=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(x=>node('span','calendar-weekday',x));
  for(let i=0;i<result.offset;i++)children.push(node('span','calendar-empty',''));
  result.counts.forEach((count,i)=>{const day=month+'-'+String(i+1).padStart(2,'0'),button=navButton(String(i+1)+(count?' · '+count:''),()=>browseDate('date:'+day));button.setAttribute('aria-label',day+' · '+count+' items');button.disabled=!count;children.push(button)});
  $('calendarDays').replaceChildren(...children);$('timelineStatus').textContent=result.total+' media items in this month';$('browseMonth').disabled=!result.total;
 }catch(e){$('timelineStatus').textContent=e.message;$('browseMonth').disabled=true;$('calendarDays').replaceChildren()}
}
function openTimeline(){
 for(const id of ['smartOverview','settingsOverview','eventsDialog'])if($(id).open)$(id).close();
 if(!timelineMonth()){let latest=0;for(const p of photos)if(!p.trashed&&dayKey(p.date)&&p.date>latest)latest=p.date;$('timelineMonth').value=(dayKey(latest||Date.now())).slice(0,7)}
 drawCalendar();present('timelineDialog');
}
$('openTimeline').onclick=$('settingsTimeline').onclick=$('backTimeline').onclick=openTimeline;
$('timelineMonth').onchange=drawCalendar;$('browseMonth').onclick=()=>browseDate('date:'+timelineMonth());
function showEvents(){
 for(const id of ['timelineDialog','eventSuggestions','eventEditor'])if($(id).open)$(id).close();
 const rows=eventRecord.rows.slice().sort((a,b)=>b.from.localeCompare(a.from)||a.name.localeCompare(b.name));
 $('eventStatus').textContent=rows.length+' saved events and trips · dynamic date ranges';
 setVirtualList($('eventList'),rows.length?rows:[null],r=>{
  if(!r)return node('p','','No saved events or trips.');
  const row=node('div','album-tree-row'),open=navButton(r.name+' · '+r.from+' – '+r.through,()=>browseDate('event:'+r.id)),edit=navButton('Edit',()=>editEvent(r));
  open.setAttribute('aria-label','Open event '+r.name);edit.setAttribute('aria-label','Edit event '+r.name);row.append(open,edit);return row;
 },{});present('eventsDialog');
}
$('timelineEvents').onclick=$('backEvents').onclick=showEvents;
$('suggestEvents').onclick=()=>{
 const rows=suggestEvents(photos,timelineMonth());
 $('eventsDialog').close();setVirtualList($('eventSuggestionList'),rows.length?rows:[null],r=>r?navButton(r.from+' – '+r.through+' · '+r.count+' items',()=>editEvent(null,r)):node('p','','No suggestions for this month.'),{});present('eventSuggestions');
};
function editEvent(r=null,suggestion=null){
 if(busy)return;
 eventEditing=r?.id||null;const day=timelineMonth()?timelineMonth()+'-01':dayKey(Date.now());
 $('eventEditorTitle').textContent=r?'Edit event / trip':'New event / trip';$('eventName').value=r?.name||'';$('eventKind').value=r?.kind||'event';$('eventFrom').value=r?.from||suggestion?.from||day;$('eventThrough').value=r?.through||suggestion?.through||day;$('eventError').textContent='';$('deleteEvent').hidden=!r;
 for(const id of ['eventsDialog','eventSuggestions'])if($(id).open)$(id).close();present('eventEditor');
}
$('newEvent').onclick=()=>editEvent();$('cancelEvent').onclick=()=>{if(!busy)showEvents()};
$('eventEditor').addEventListener('cancel',e=>{if(busy)e.preventDefault()});
async function writeEvent(action){
 if(busy)return;busy=true;$('saveEvent').disabled=$('deleteEvent').disabled=true;
 try{await changeEvent(db,eventRecord.token,action,crypto.randomUUID());$('eventEditor').close();await reload();if(action.type==='save')browseDate('event:'+action.id);else showEvents();say('Event collection updated. Originals unchanged.')}
 catch(e){$('eventError').textContent=e.message}finally{busy=false;$('saveEvent').disabled=$('deleteEvent').disabled=false;selection()}
}
$('saveEvent').onclick=()=>{const id=eventEditing||crypto.randomUUID();writeEvent({type:'save',id,create:!eventEditing,record:{id,name:$('eventName').value,kind:$('eventKind').value,from:$('eventFrom').value,through:$('eventThrough').value}})};
$('deleteEvent').onclick=()=>{if(eventEditing&&confirm('Delete this date collection? Originals remain unchanged.'))writeEvent({type:'delete',id:eventEditing})};


let peopleEditing=null;
function openPeopleGroupView(id){for(const name of ['peopleGroupsDialog','peopleGroupEditor'])if($(name).open)$(name).close();$('search').value='';switchView('people:'+id,false)}
function showPeopleGroups(){
 for(const id of ['peopleOverview','peopleGroupEditor'])if($(id).open)$(id).close();
 const groups=peopleRecord.rows.slice().sort((a,b)=>a.name.localeCompare(b.name));
 setVirtualList($('peopleGroupList'),groups.length?groups:[null],r=>{
  if(!r)return node('p','','No saved people groups.');
  const row=node('div','album-tree-row'),open=navButton(r.name+' · '+r.members.length+' people · '+(r.mode==='all'?'Everyone':'Anyone'),()=>openPeopleGroupView(r.id)),edit=navButton('Edit',()=>editPeopleGroup(r));
  open.setAttribute('aria-label','Open people group '+r.name);edit.setAttribute('aria-label','Edit people group '+r.name);row.append(open,edit);return row;
 },{});present('peopleGroupsDialog');
}
function peopleDraft(){return {id:peopleEditing||'draft',name:$('peopleGroupName').value.trim()||'Untitled',mode:$('peopleGroupMode').value,members:$('peopleGroupMembers').value.split(',').map(x=>x.trim()).filter(Boolean)}}
let peoplePreviewTimer=null;
function previewPeopleGroup(){
 clearTimeout(peoplePreviewTimer);
 peoplePreviewTimer=setTimeout(()=>{
  if(!$('peopleGroupEditor').open)return;
  try{const [r]=validatePeopleGroups([peopleDraft()]),map=new Map([[r.id,r]]);
   $('peopleGroupPreview').textContent=photos.filter(p=>matchesPeople(p,'people:'+r.id,'',albums,map)).length+' matching media items';$('peopleGroupError').textContent=''
  }catch(e){$('peopleGroupPreview').textContent='';$('peopleGroupError').textContent=e.message}
 },150);
}
function editPeopleGroup(r=null){
 if(busy)return;peopleEditing=r?.id||null;
 $('peopleGroupTitle').textContent=r?'Edit people group':'New people group';$('peopleGroupName').value=r?.name||'';$('peopleGroupMembers').value=r?.members.join(', ')||'';$('peopleGroupMode').value=r?.mode||'all';$('deletePeopleGroup').hidden=!r;$('peopleGroupError').textContent='';$('peopleGroupPreview').textContent='';
 if($('peopleGroupsDialog').open)$('peopleGroupsDialog').close();present('peopleGroupEditor');previewPeopleGroup();
}
$('openPeopleGroups').onclick=showPeopleGroups;$('backPeople').onclick=()=>{$('peopleGroupsDialog').close();present('peopleOverview')};
$('newPeopleGroup').onclick=()=>editPeopleGroup();$('cancelPeopleGroup').onclick=()=>{if(!busy)showPeopleGroups()};
for(const id of ['peopleGroupName','peopleGroupMembers','peopleGroupMode'])$(id).oninput=previewPeopleGroup;
$('peopleGroupEditor').addEventListener('cancel',e=>{if(busy)e.preventDefault()});
async function writePeopleGroup(action){
 if(busy)return;busy=true;clearTimeout(peoplePreviewTimer);$('savePeopleGroup').disabled=$('deletePeopleGroup').disabled=true;
 try{await changePeopleGroup(db,peopleRecord.token,action,crypto.randomUUID());$('peopleGroupEditor').close();await reload();if(action.type==='save')openPeopleGroupView(action.id);else showPeopleGroups();say('People group updated. Original media and tags unchanged.')}
 catch(e){$('peopleGroupError').textContent=e.message}finally{busy=false;$('savePeopleGroup').disabled=$('deletePeopleGroup').disabled=false;selection()}
}
$('savePeopleGroup').onclick=()=>{if(!$('peopleGroupName').value.trim()){$('peopleGroupError').textContent='Enter a group name';return}const id=peopleEditing||crypto.randomUUID();writePeopleGroup({type:'save',id,create:!peopleEditing,record:{...peopleDraft(),id}})};
$('deletePeopleGroup').onclick=()=>{if(peopleEditing&&confirm('Delete this group? Original media and person tags will remain.'))writePeopleGroup({type:'delete',id:peopleEditing})};

document.getElementById('buildInfo').textContent='v0.3.2 · '+(await import('./build-info.js')).build.commit.slice(0,12)+' · schema '+db.version+' · '+(await import('./build-info.js')).build.channel;
folderHandle=await get(db,'settings','folder').catch(()=>null);importSession=await get(db,'settings',IMPORT_KEY);updateImportStatus();visualJob=await get(db,'settings',VISUAL_JOB_KEY);await reload();visualScanStatus();say('Local library ready.');navigator.storage?.persist?.().catch(()=>{});
wireIntegrity(db);

wireRecovery(db,()=>reload(true));

wireSources(db,()=>reload(true),{
 read:()=>readSync(db),signature:inventorySignature,canResume,
 run:async(snapshot,plan,options)=>{
  if(busy)throw Error('Another library operation is running');busy=true;
  try{return await synchronizeSource(db,snapshot,plan,async f=>{
   const movie=isVideo(f),metadata=movie?{}:await extractImageMetadata(f,{includeLocation:false});
   const media=movie?await inspectVideo(f):{thumb:await thumbnail(f),info:{kind:'photo',...metadata,...await extractVisual(f)}};
   return {thumb:media.thumb,info:media.info,date:metadata.date??(f.lastModified||Date.now()),dateSource:metadata.dateSource??(f.lastModified?'file modified':'import')};
  },options)}finally{busy=false}
 }
});

wireStorage(db,async(file,photo)=>{
 if(file.size>40*1024*1024)return null;
 if(photo.kind==='video'||isVideo(file))return (await inspectVideo(file)).thumb;
 if(Number.isFinite(photo.width)&&Number.isFinite(photo.height)&&photo.width*photo.height>32000000)return null;
 return thumbnail(file);
},async()=>{cacheMaintenanceChanged();await reload(true)});

wireAdvanced(db,{photos:()=>photos,albums:()=>albums,index:advancedIndex,recentSearches,apply:(filter,name,ids)=>{advancedFilter=filter;activeDocumentIds=ids;advancedMatch=compileFilter(filter,ids);advancedTitle=name||'Advanced search';libraryView.cache.clear();$('search').value='';switchView('advanced',false)}});

wireRelated({db,getAnchor:()=>current,getRows:()=>photos,getEvents:()=>eventRecord.rows,getRevision:()=>catalogToken,openPhoto,closeDetail});

wireMemories({db,getRows:()=>photos,getRevision:()=>catalogToken,refresh:()=>reload(true),openAlbum:id=>{$('search').value='';switchView('album:'+id,false)}});

wireClassification({db,getRows:()=>photos,getRevision:()=>catalogToken,refresh:()=>reload(true),openAlbum:id=>{$('search').value='';switchView('album:'+id,false)}});

wireContent({db,getRows:()=>photos,getRevision:()=>catalogToken,refresh:()=>reload(true)});

wireContentIndex({db,getRows:()=>photos,getRevision:()=>catalogToken,isBusy:()=>busy,browse:(label,ids)=>{visualMatches=ids;libraryView.cache.clear();$('search').value='';switchView('visual:'+label,false)}});

wireFaces({db,getAnchor:()=>current,getRows:()=>photos,getRevision:()=>catalogToken,closeDetail,openPhoto,refresh:()=>reload(true),browse:ids=>{unknownFaceMatches=ids;libraryView.cache.clear();$('search').value='';switchView('unassigned-faces',false)}});

wireFaceBatch({db,getRows:()=>photos,getRevision:()=>catalogToken,openPhoto});

wireDocumentText({db,getAnchor:()=>current,getRows:()=>photos,getRevision:()=>catalogToken,closeDetail,openPhoto,browse:ids=>{documentMatches=ids;libraryView.cache.clear();$('search').value='';switchView('document-text',false)}});

wireOcr({db,getRows:()=>photos,getRevision:()=>catalogToken});

window.addEventListener('mnemosyne-text-changed',()=>{activeDocumentIds=null;documentMatches=new Set();libraryView.cache.clear();if(view==='document-text'||view==='advanced'&&needsDerived(advancedFilter)){selected.clear();switchView('all',false);say('Document text changed; reopen search to refresh results.')}});

wireSubjects({db,getRows:()=>photos,getRevision:()=>catalogToken,browse:(key,ids)=>{subjectMatches=ids;libraryView.cache.clear();$('search').value='';switchView('subject:'+key,false)}});

window.addEventListener('mnemosyne-subject-changed',()=>{subjectMatches=new Set();libraryView.cache.clear();if(view.startsWith('subject:')||view==='advanced'&&advancedFilter.subjectConcept&&advancedFilter.subjectConcept!=='any'){activeDocumentIds=null;selected.clear();switchView('all',false);say('Subject suggestions changed; reopen search to refresh results.')}});
