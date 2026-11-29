import {VAULT_KEY,createVault,unlockVault,encryptMedia,decryptMedia,mediaInfo,serializeVault,readVaultBackup,verifyVault,validateVault} from './private-vault.js';
import {COLORS,classification} from './classification.js';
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
import {openLibrary,all,get,put,ingest,edit,addMembership,purge,backupSnapshot,restoreEmptyLibrary,changeAlbum,bulkOrganize,undoBulk,saveFilingRules,applyFilingRules,changeSmart,readCatalog,startImport,commitImportBatch,finishImport,setGroupReviewed,startVisualIndex,commitVisualIndex,stopVisualIndex,changeEvent,changePeopleGroup,savePrivateVault} from './db.js';import {isPhoto,sha256,photoMatches,choosePrimary,searchText} from './fingerprint.js';
const $=id=>document.getElementById(id),db=await openLibrary().catch(e=>{document.getElementById('status').textContent=e.message;document.getElementById('emptyTitle').textContent=e.message;throw e});let photos=[],albums=new Map(),view='all',home=true,pageIndex=0,pageCapacity=6,selected=new Set(),current=null,previewUrl=null,urls=[],generation=0,busy=false,cancel=false,folderHandle=null,searchTimer=null,observer=null,reloadRevision=0,catalogToken=null,undoRecord=null,visibleRows=[],smartRecord={token:null,rows:[]},smartMap=new Map(),eventRecord={token:null,rows:[]},eventMap=new Map(),peopleRecord={token:null,rows:[]},peopleMap=new Map();const matchesCurrent=(p,v,q,a)=>v.startsWith('person:')||v.startsWith('people:')?matchesPeople(p,v,q,a,peopleMap):v.startsWith('date:')||v.startsWith('event:')?dateMatches(p,v,q,a,eventMap):collectionMatches(p,v,q,a,smartMap);const viewName=()=>labels[view]||(view.startsWith('rating:')?(view.slice(7)==='0'?'Unrated':view.slice(7)+'-star media'):null)||(view.startsWith('color:')?'Color: '+view.slice(6):null)||(view.startsWith('person:')?view.slice(7):null)||(view.startsWith('people:')?peopleMap.get(view.slice(7))?.name:null)||(view.startsWith('date:')?view.slice(5):null)||(view.startsWith('event:')?eventMap.get(view.slice(6))?.name:null)||smartMap.get(view.slice(6))?.name||albums.get(view.slice(6))?.name||'Media';const libraryView=new IndexedLibraryView(matchesCurrent,searchText,{schedule:task=>{if(typeof requestIdleCallback==='function')requestIdleCallback(task,{timeout:100});else setTimeout(task,0)}}),previewQueue=new PreviewQueue(4);const say=s=>$('status').textContent=s;const size=n=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KB':n<1073741824?(n/1048576).toFixed(1)+' MB':(n/1073741824).toFixed(2)+' GB';const labels={all:'All media',images:'Photos',videos:'Videos',shorts:'Shorts (≤3 min)','long-videos':'Long videos','unknown-duration':'Unknown duration',favorites:'Favorites',unfiled:'Unfiled',trash:'Trash',archive:'Archive'};const worker=typeof Worker!=='undefined'?new Worker('./hash-worker.js',{type:'module'}):null;
function hash(f){if(!worker)return sha256(f);return new Promise((resolve,reject)=>{worker.onmessage=e=>e.data.error?reject(Error(e.data.error)):resolve(e.data.id);worker.onerror=e=>reject(Error(e.message));worker.postMessage(f)})}
async function thumbnail(f){let img;try{img=await createImageBitmap(f,{resizeWidth:320,resizeQuality:'low'});const c=document.createElement('canvas');const k=Math.min(1,320/Math.max(img.width,img.height));c.width=Math.max(1,Math.round(img.width*k));c.height=Math.max(1,Math.round(img.height*k));c.getContext('2d').drawImage(img,0,0,c.width,c.height);return await new Promise(r=>c.toBlob(r,'image/webp',.75))}catch{return null}finally{img?.close()}}
async function reload(force=false){
 const revision=++reloadRevision,snapshot=await readCatalog(db,force?null:catalogToken);
 if(revision!==reloadRevision)return;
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
async function render(){const g=previewQueue.reset();generation=g;observer?.disconnect();observer=null;for(const u of urls)URL.revokeObjectURL(u);urls=[];$('grid').replaceChildren();const q=$('search').value.trim(),mode=$('sort').value,onHome=home&&!q;document.body.classList.toggle('dashboard-home',onHome);$('dashboardExtras').hidden=!onHome;$('viewAll').hidden=!onHome;const page=libraryView.page(photos,albums,view,q,mode,pageIndex,pageCapacity);pageIndex=page.index;visibleRows=page.rows;const loadVisible=(target,id)=>previewQueue.enqueue(g,()=>get(db,'thumbs',id),blob=>{if(g!==generation||!target.isConnected)return;const u=URL.createObjectURL(blob);urls.push(u);const im=document.createElement('img');im.className='thumb';im.alt='';im.loading='lazy';im.src=u;target.replaceWith(im)});if(typeof IntersectionObserver==='function'){observer=new IntersectionObserver(entries=>{for(const entry of entries){if(g!==generation||!entry.isIntersecting)continue;observer?.unobserve(entry.target);loadVisible(entry.target,entry.target.dataset.photoId)}},{rootMargin:'250px'});}$('heading').textContent=viewName();$('count').textContent=page.total.toLocaleString()+' item'+(page.total===1?'':'s');$('empty').hidden=page.total>0;$('emptyTitle').textContent=photos.length?'Nothing here yet.':'Your memories, organized.';$('pager').hidden=(home&&!q)||page.pages<=1;$('previous').disabled=pageIndex===0;$('more').disabled=pageIndex>=page.pages-1;$('pageNumber').textContent='Page '+(pageIndex+1)+' of '+page.pages;selection();renderDashboard(g,page);const frag=document.createDocumentFragment();const waiting=[];for(const p of page.rows){const tile=document.createElement('article');tile.className='tile';const b=document.createElement('button');b.type='button';b.setAttribute('aria-label','Open '+p.name);const ph=document.createElement('div');ph.className='placeholder';ph.textContent=p.kind==='video'?'Video':'Original';b.append(ph);const name=document.createElement('span');name.className='name';name.textContent=p.name;b.append(name);b.onclick=()=>openPhoto(p.id);const check=document.createElement('input');check.type='checkbox';check.checked=selected.has(p.id);check.setAttribute('aria-label','Select '+p.name);check.onchange=()=>{if(check.checked&&selected.size>=MAX_BULK){check.checked=false;say('Select up to 1,000 items per operation.');return}check.checked?selected.add(p.id):selected.delete(p.id);selection()};tile.append(b,check);if(p.kind==='video'){const badge=document.createElement('span');badge.className='duration';badge.textContent='▶ '+durationLabel(p.durationMs);tile.append(badge)}if(p.rating||p.color&&p.color!=='none'){const mark=node('span','classification-mark',(p.rating?'★ '+p.rating:'')+(p.color&&p.color!=='none'?' · '+p.color:''));mark.dataset.color=p.color||'none';tile.append(mark)}if(p.favorite){const star=document.createElement('span');star.className='star';star.textContent='★';tile.append(star)}frag.append(tile);ph.dataset.photoId=p.id;waiting.push(ph)}$('grid').append(frag);fitGrid();for(const ph of waiting){if(observer)observer.observe(ph);else loadVisible(ph,ph.dataset.photoId)}}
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
async function importFiles(iterable,label){
 if(busy){say('An operation is already running.');return}
 busy=true;cancel=false;const resume=resumeRequested;resumeRequested=false;
 let batch=[],bytes=0,failures=0,token=crypto.randomUUID(),started=false,stopped=false;const includeLocation=$('importLocation').checked;
 async function flush(){
  if(!batch.length&&!failures)return;
  importSession=await commitImportBatch(db,token,batch,failures);
  batch=[];bytes=0;failures=0;updateImportStatus();
  say([importSession.scanned+' scanned',importSession.added+' new',importSession.duplicates+' linked',importSession.failed+' failed'].join(' · '));
  await new Promise(r=>setTimeout(r,0));
 }
 try{
  const old=await get(db,'settings',IMPORT_KEY);
  if(resume&&(!resumable(old)||old.token!==importSession?.token))throw Error('Import session changed; reopen Import');
  if(!resume&&resumable(old)&&!confirm('Start a new import instead of resuming the previous one? Previously imported media will remain safe.'))return;
  importSession=await startImport(db,old?.token??null,{token,label,resume,now:Date.now()});started=true;updateImportStatus();
  for await(const item of iterable){
   if(cancel)break;
   if(item.error){failures++;console.warn('Source entry inaccessible',item.path,item.error);if(failures>=BATCH_FILES)await flush();continue}
   const f=item.file||item;if(!isPhoto(f)&&!isVideo(f))continue;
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
  if(started&&!stopped)say((cancel?'Paused':importSession.failed?'Finished with issues':'Finished')+': '+importSession.added+' new, '+importSession.duplicates+' duplicates, '+importSession.failed+' failed. Source files untouched.');
 }
}

async function pickFolder(){if(typeof showDirectoryPicker==='function'){try{folderHandle=await showDirectoryPicker({mode:'read'});await put(db,'settings',folderHandle,'folder').catch(()=>{});$('importDialog').close();await importFiles(walk(folderHandle),folderHandle.name);return}catch(e){if(e.name==='AbortError')return;say('Folder access unavailable; choose files instead.')}}$('folder').click()}
async function rescan(prompt=true){if(busy)return;if(!folderHandle){if(prompt)say('Choose a folder first.');return}try{let p=await folderHandle.queryPermission({mode:'read'});if(p!=='granted'&&prompt)p=await folderHandle.requestPermission({mode:'read'});if(p!=='granted'){if(prompt)say('Folder permission required.');return}await importFiles(walk(folderHandle),folderHandle.name)}catch(e){say('Folder disconnected or unavailable. Reconnect and rescan.')}}
function resetPreview(){const player=$('videoPreview');player.onerror=null;$('preview').onerror=null;player.pause();player.removeAttribute('src');player.load();player.hidden=true;$('preview').removeAttribute('src');$('preview').hidden=true;if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=null}
async function openPhoto(id){const p=await get(db,'photos',id);if(!p)return;current=p;const blob=await get(db,'originals',id);resetPreview();previewUrl=blob?URL.createObjectURL(blob):null;const isMovie=p.kind==='video'||(!p.kind&&isVideo(p)),player=isMovie?$('videoPreview'):$('preview');player.hidden=!blob;$('previewFallback').hidden=!!blob;player.onerror=()=>{player.hidden=true;$('previewFallback').hidden=false};if(previewUrl)player.src=previewUrl;$('photoTitle').textContent=p.name;$('photoInfo').textContent=[size(p.size),...(isMovie?[durationLabel(p.durationMs)]:[]),...(p.width&&p.height?[p.width+' × '+p.height]:[]),...[p.cameraMake,p.cameraModel].filter(Boolean),...(p.location?['GPS '+p.location.latitude.toFixed(5)+', '+p.location.longitude.toFixed(5)]:[]),(p.dateSource==='EXIF capture (timezone unknown)'?new Date(p.date).toISOString().slice(0,19).replace('T',' '):new Date(p.date).toLocaleString())+' ('+p.dateSource+')',p.sources.length+' source reference(s)','SHA-256 '+p.id.slice(0,12)+'…'].join(' · ');$('tags').value=p.tags.join(', ');$('primary').replaceChildren(option('','Unfiled'),...[...albums.values()].map(a=>option(a.id,albumPath(albums,a.id))));$('primary').value=p.primary||'';$('membership').replaceChildren();for(const a of albums.values()){const l=document.createElement('label'),c=document.createElement('input');c.type='checkbox';c.value=a.id;c.checked=p.albums.includes(a.id);c.onchange=()=>{if(!c.checked&&$('primary').value===a.id)$('primary').value=''};l.append(c,document.createTextNode(a.name));$('membership').append(l)}$('classifyPhoto').hidden=p.trashed;$('findSimilar').hidden=isMovie||p.trashed;$('favoritePhoto').textContent=p.favorite?'Unfavorite':'Favorite';$('trashPhoto').textContent=p.trashed?'Restore':'Move to trash';$('purgePhoto').hidden=!p.trashed;if(!$('detail').open){setPhotoPane('preview');$('detail').showModal()}paginateList($('membership'),true)}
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
 const rows=libraryView.result(photos,albums,view,$('search').value.trim(),$('sort').value);
 selectRows(rows);
};
function bulkFields(){
 const type=$('bulkAction').value;
 $('bulkAlbumField').hidden=!['add-album','remove-album','primary'].includes(type);
 $('bulkTagsField').hidden=!['add-tags','remove-tags'].includes(type);
 $('bulkClassField').hidden=!['rating','color'].includes(type);if(type==='rating')$('bulkClassValue').replaceChildren(...Array.from({length:6},(_,i)=>option(String(i),i?i+' stars':'Unrated')));else if(type==='color')$('bulkClassValue').replaceChildren(...COLORS.map(x=>option(x,x)));
}
$('bulkAction').onchange=bulkFields;
$('bulkAlbum').onclick=()=>{
 if(busy||!selected.size)return;
 $('bulkTarget').replaceChildren(...orderedAlbums([...albums.values()]).map(a=>option(a.id,a.path)));
 $('bulkAction').value=view==='trash'?'restore':view==='archive'?'unarchive':albums.size?'add-album':'add-tags';
 $('bulkSummary').textContent=selected.size+' items selected. Originals will not be changed.';
 $('bulkStatus').textContent='';$('bulkTags').value='';$('bulkProgress').hidden=true;bulkFields();present('bulkDialog');
};
function bulkBusy(value){
 busy=value;
 for(const id of ['bulkSave','bulkCancel','bulkAction','bulkTarget','bulkTags','bulkClassValue'])$(id).disabled=value;
 selection();
}
$('bulkDialog').addEventListener('cancel',e=>{if(busy)e.preventDefault()});
$('bulkSave').onclick=async()=>{
 if(busy||!selected.size)return;
 const type=$('bulkAction').value,value=type.includes('tags')?$('bulkTags').value:['rating','color'].includes(type)?$('bulkClassValue').value:$('bulkTarget').value;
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
for(const b of document.querySelectorAll('[data-view]'))b.onclick=()=>switchView(b.dataset.view);for(const id of ['import','emptyImport'])$(id).onclick=()=>{resumeRequested=false;updateImportStatus();present('importDialog');get(db,'settings',IMPORT_KEY).then(record=>{if($('importDialog').open&&!busy){importSession=record;updateImportStatus()}}).catch(e=>say(e.message))};for(const b of document.querySelectorAll('[data-close]'))b.onclick=()=>{const dialog=b.closest('dialog');if(dialog.id==='detail')closeDetail();else dialog.close()};$('resumeImport').onclick=()=>{if(busy||!resumable(importSession))return;resumeRequested=true;const label=importSession.label;if(label==='Selected media'||label==='Dropped files'){$('files').click()}else if(label==='Selected folder'){$('folder').click()}else if(folderHandle?.name===label){$('importDialog').close();rescan()}else pickFolder()};$('chooseFiles').onclick=()=>{resumeRequested=false;$('files').click()};$('chooseFolder').onclick=()=>{resumeRequested=false;pickFolder()};$('cancelImport').onclick=()=>{cancel=true;$('importDialog').close()};$('files').onchange=()=>{const f=[...$('files').files];$('files').value='';$('importDialog').close();importFiles(f,resumeRequested&&importSession?.label==='Dropped files'?'Dropped files':'Selected media')};$('folder').onchange=()=>{const f=[...$('folder').files];$('folder').value='';$('importDialog').close();importFiles(f,'Selected folder')};$('rescan').onclick=()=>rescan();$('search').oninput=()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>{selected.clear();pageIndex=0;render()},250)};$('sort').onchange=()=>{clearTimeout(searchTimer);pageIndex=0;render()};$('more').onclick=()=>{clearTimeout(searchTimer);pageIndex++;render()};$('previous').onclick=()=>{clearTimeout(searchTimer);pageIndex--;render()};document.addEventListener('dragover',e=>{e.preventDefault();document.body.classList.add('dragging')});document.addEventListener('dragleave',e=>{if(!e.relatedTarget)document.body.classList.remove('dragging')});document.addEventListener('drop',e=>{e.preventDefault();document.body.classList.remove('dragging');importFiles([...e.dataTransfer.files],'Dropped files')});

function node(tag,cls,text){const el=document.createElement(tag);if(cls)el.className=cls;if(text!==undefined)el.textContent=text;return el}
function navButton(text,action,cls=''){const b=node('button',cls,text);b.onclick=action;return b}
function present(id){if(!$(id).open)$(id).showModal();for(const list of $(id).querySelectorAll('.dialog-list'))paginateList(list,true)}
let highlighted=null;
function dashboardThumb(g,id,host){if(!id)return;previewQueue.enqueue(g,()=>get(db,'thumbs',id),blob=>{if(g!==generation||!host.isConnected)return;const u=URL.createObjectURL(blob);urls.push(u);const img=node('img','dashboard-thumb');img.alt='';img.src=u;host.replaceChildren(img)})}
const smartViews=[['images','Photos','▧'],['videos','Videos','▷'],['shorts','Shorts','◷'],['favorites','Favorites','♡']];

let summaryCache=null;
function dashboardSummary(){
 if(summaryCache?.rows===photos&&summaryCache?.albums===albums&&summaryCache?.smart===smartRecord)return summaryCache;
 const active=[],members=new Map(),people=new Map(),duplicates=[],counts=Object.fromEntries(smartViews.map(([v])=>[v,0]));let bytes=0,duplicateCount=0;
 for(const p of photos){
  bytes+=p.size;if(p.trashed||p.archived)continue;active.push(p);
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
  const revision=catalogToken,threshold=Number($('groupThreshold').value),rows=libraryView.result(photos,albums,view,$('search').value.trim(),$('sort').value);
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
$('navSearch').onclick=()=>{switchView('all',false);$('search').focus()};$('navImports').onclick=()=>$('import').click();$('createAlbumQuick').onclick=()=>$('newAlbum').click();$('albumOverviewCreate').onclick=()=>{$('albumsOverview').close();$('newAlbum').click()};$('sourceQuick').onclick=$('cloudQuick').onclick=()=>{if($('inspectorDialog').open)$('inspectorDialog').close();$('import').click()};$('settingsRescan').onclick=()=>{$('settingsOverview').close();rescan()};$('settingsExport').onclick=()=>$('export').click();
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
$('inspectSlideshow').onclick=()=>{slides=photos.filter(p=>!p.trashed&&(view==='archive'?p.archived:!p.archived)&&p.kind!=='video'&&!isVideo(p)).sort((a,b)=>b.date-a.date);if(!slides.length){say('No photos to display.');return}slideIndex=Math.max(0,slides.findIndex(p=>p.id===highlighted?.id));if($('inspectorDialog').open)$('inspectorDialog').close();present('slideshow');showSlide()};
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
function fitViewport(){
 const height=Math.floor(window.visualViewport?.height||innerHeight);document.documentElement.style.setProperty('--visible-height',height+'px');
 const compact=innerWidth<1000||height<620;document.body.classList.toggle('compact-screen',compact);
 if(compact&&inspector.parentNode!==$('inspectorHost')){$('inspectorHost').append(inspector);$('compactStorage').append($('storage'))}
 if(!compact&&inspector.parentNode!==shell){$('inspectorDialog').close();shell.append(inspector);storageParent.insertBefore($('storage'),storageParent.querySelector('.storage-track'))}
 for(const list of document.querySelectorAll('dialog[open] .dialog-list, #detail[open] #membership'))paginateList(list);
 renderNav();
}
let fitFrame=0;
function fitGrid(){
 cancelAnimationFrame(fitFrame);fitFrame=requestAnimationFrame(()=>{
  const grid=$('grid'),width=grid.clientWidth,height=grid.clientHeight;if(!width||!height)return;
  const onHome=home&&!$('search').value.trim();
  const cols=Math.max(1,Math.min(onHome?6:12,Math.floor(width/(innerWidth<650?96:128))));
  const rows=onHome?Math.max(1,Math.min(2,Math.ceil(6/cols),Math.floor(height/75))):Math.max(1,Math.min(12,Math.floor(height/(innerWidth<650?92:118))));
  grid.style.setProperty('--tile-cols',cols);grid.style.setProperty('--tile-rows',rows);
  const next=Math.min(120,onHome?Math.min(6,cols*rows):cols*rows);
  if(next!==pageCapacity){const first=pageIndex*pageCapacity;pageCapacity=next;pageIndex=onHome?0:Math.floor(first/next);render()}
 });
}
window.addEventListener('resize',()=>{fitViewport();fitGrid()});
window.visualViewport?.addEventListener('resize',()=>{fitViewport();fitGrid()});
new ResizeObserver(fitGrid).observe($('grid'));
fitViewport();


$('settingsBackup').onclick=()=>{$('settingsOverview').close();$('backupStatus').textContent='';present('backupDialog')};
function backupBusy(value){
 busy=value;for(const id of ['saveBackup','chooseBackup','closeBackup'])$(id).disabled=value;
}
$('backupDialog').addEventListener('cancel',e=>{if(busy)e.preventDefault()});
$('saveBackup').onclick=async()=>{
 if(busy)return;backupBusy(true);
 try{
  $('backupStatus').textContent='Reading library…';
  const snapshot=await backupSnapshot(db);
  const archive=await encodeBackup(snapshot,(n,total)=>{$('backupStatus').textContent='Verifying '+n+' / '+total});
  const url=URL.createObjectURL(archive),a=document.createElement('a');a.href=url;a.download='mnemosyne-'+new Date().toISOString().slice(0,10)+'.mnbweb';a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
  $('backupStatus').textContent='Verified backup download started.';
 }catch(e){$('backupStatus').textContent='Backup failed: '+e.message}finally{backupBusy(false)}
};
$('chooseBackup').onclick=()=>{if(!busy){$('backupFile').value='';$('backupFile').click()}};
$('backupFile').onchange=async()=>{
 const file=$('backupFile').files[0];if(!file||busy)return;backupBusy(true);
 try{
  $('backupStatus').textContent='Checking archive…';
  const snapshot=await decodeBackup(file,(n,total)=>{$('backupStatus').textContent='Verifying '+n+' / '+total});
  await restoreEmptyLibrary(db,snapshot);
  selected.clear();view='all';home=true;pageIndex=0;$('search').value='';await reload();
  $('backupStatus').textContent='Restored '+snapshot.items.length+' originals and '+snapshot.albums.length+' albums.';
 }catch(e){$('backupStatus').textContent='Restore failed: '+e.message}finally{backupBusy(false);$('backupFile').value=''}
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
  await reload();const rows=libraryView.result(photos,albums,view,$('search').value.trim(),$('sort').value);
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


let classificationId=null;
$('classColor').replaceChildren(...COLORS.map(x=>option(x,x)));
$('openClassification').onclick=()=>{
 $('smartOverview').close();
 const views=[['archive','Archive'],...Array.from({length:6},(_,i)=>['rating:'+i,i?i+' stars':'Unrated']),...COLORS.map(x=>['color:'+x,'Color: '+x])];
 const counts=new Map(views.map(([v])=>[v,0]));
 for(const p of photos){if(p.trashed)continue;const v=classification(p);if(v.archived)counts.set('archive',counts.get('archive')+1);else{for(const key of ['rating:'+v.rating,'color:'+v.color])counts.set(key,counts.get(key)+1)}}
 setVirtualList($('classificationList'),views,([v,label])=>navButton(label+' · '+counts.get(v),()=>{$('classificationOverview').close();$('search').value='';switchView(v,false)}),{});present('classificationOverview');
};
$('classifyPhoto').onclick=()=>{
 if(busy||!current||current.trashed)return;
 classificationId=current.id;const values=classification(current);
 $('classificationName').textContent=current.name;$('classRating').value=String(values.rating);$('classColor').value=values.color;$('classArchived').checked=values.archived;$('classificationError').textContent='';
 closeDetail();present('classificationEditor');
};
$('cancelClassification').onclick=()=>{if(!busy){$('classificationEditor').close();if(classificationId)openPhoto(classificationId)}};
$('classificationEditor').addEventListener('cancel',e=>{if(busy)e.preventDefault()});
$('saveClassification').onclick=async()=>{
 if(busy||!classificationId)return;busy=true;$('saveClassification').disabled=$('cancelClassification').disabled=true;
 try{
  const value={rating:Number($('classRating').value),color:$('classColor').value,archived:$('classArchived').checked};
  const n=await bulkOrganize(db,[classificationId],{type:'classify',value},crypto.randomUUID());
  $('classificationEditor').close();await reload();say(n?'Classification saved. Undo is available.':'No changes needed.');
 }catch(e){$('classificationError').textContent=e.message}finally{busy=false;$('saveClassification').disabled=$('cancelClassification').disabled=false;selection()}
};


let vaultRecord=null,vaultKey=null,vaultGeneration=0,vaultTimer=null,vaultBusy=false,vaultNames=[];
function vaultStatus(msg){$('vaultStatus').textContent=msg}
function touchVault(){clearTimeout(vaultTimer);if(vaultKey)vaultTimer=setTimeout(()=>lockVault('Locked after 2 minutes of inactivity.'),120000)}
function vaultControls(){
 const unlocked=!!vaultKey;
 $('vaultLocked').hidden=unlocked;$('vaultUnlocked').hidden=!unlocked;
 $('vaultConfirmLabel').hidden=!!vaultRecord;$('vaultUnlock').textContent=vaultRecord?'Unlock':'Create vault';
 $('vaultRestore').hidden=!!vaultRecord;
 for(const id of ['vaultUnlock','vaultRestore','vaultImport','vaultExport'])$(id).disabled=vaultBusy;
}
function lockVault(message='Vault locked.'){
 vaultGeneration++;vaultKey=null;vaultNames=[];clearTimeout(vaultTimer);
 $('vaultPassword').value='';$('vaultConfirm').value='';$('vaultFiles').value='';$('vaultBackupFile').value='';
 $('vaultList').replaceChildren();setVirtualList($('vaultList'),[],()=>node('span','',''),{});
 $('vaultCapacity').textContent='';vaultStatus(message);vaultControls();
}
async function renderVault(g){
 const record=vaultRecord,key=vaultKey;if(!key||g!==vaultGeneration)return;
 const names=[];
 for(const item of record.vault.items){
  const meta=await mediaInfo(record.vault,key,item);
  if(g!==vaultGeneration||!vaultKey)return;
  names.push({item,meta});
 }
 vaultNames=names;
 const usage=validateVault(record.vault);
 $('vaultCapacity').textContent=usage.items+' encrypted media · '+(usage.cipherBytes/1048576).toFixed(1)+' / 32 MiB';
 setVirtualList($('vaultList'),names.length?names:[null],entry=>{
  if(!entry)return node('p','','No private media yet.');
  const row=node('div','album-tree-row'),download=navButton(entry.meta.name,()=>downloadVaultEntry(entry.item.id));
  download.setAttribute('aria-label','Download private '+entry.meta.name);
  const remove=navButton('Remove',()=>removeVaultEntry(entry.item.id));remove.setAttribute('aria-label','Remove private '+entry.meta.name);
  row.append(download,remove);return row;
 },{});vaultControls();touchVault();
}
async function vaultWork(fn){
 if(vaultBusy)return;vaultBusy=true;vaultControls();const g=vaultGeneration;
 try{await fn(g)}catch(e){if(g===vaultGeneration)vaultStatus(e.message)}
 finally{vaultBusy=false;vaultControls()}
}
function stillUnlocked(g){return g===vaultGeneration&&!!vaultKey&&$('vaultDialog').open}
$('settingsVault').onclick=async()=>{
 if(busy||vaultBusy)return;
 $('settingsOverview').close();lockVault('');present('vaultDialog');
 const g=vaultGeneration;
 await vaultWork(async()=>{const r=await get(db,'settings',VAULT_KEY);if(g!==vaultGeneration)return;vaultRecord=r||null;vaultControls();vaultStatus(r?'Enter your password.':'Create a password of at least 12 characters. No password recovery.');});
};
$('vaultUnlock').onclick=()=>vaultWork(async g=>{
 const password=$('vaultPassword').value,confirmation=$('vaultConfirm').value;
 $('vaultPassword').value='';$('vaultConfirm').value='';
 const old=await get(db,'settings',VAULT_KEY);if(g!==vaultGeneration)return;
 if(old){const key=await unlockVault(old.vault,password);if(g!==vaultGeneration)return;vaultRecord=old;vaultKey=key}
 else{
  if(password!==confirmation)throw Error('Passwords do not match');
  const {vault,key}=await createVault(password);if(g!==vaultGeneration)return;
  const record=await savePrivateVault(db,null,vault,crypto.randomUUID());if(g!==vaultGeneration)return;vaultRecord=record;vaultKey=key;
 }
 vaultStatus('Vault unlocked. Locks on close, tab switch or 2 minutes of inactivity.');
 try{await renderVault(g)}catch(e){lockVault('Vault verification failed: '+e.message)}
});
$('vaultLock').onclick=()=>lockVault();
$('vaultClose').onclick=()=>{lockVault();$('vaultDialog').close()};
$('vaultDialog').addEventListener('close',()=>lockVault());
$('vaultDialog').addEventListener('cancel',()=>lockVault());
document.addEventListener('visibilitychange',()=>{if(document.hidden&&$('vaultDialog').open)lockVault('Locked when leaving the tab.')});
window.addEventListener('pagehide',()=>lockVault());
for(const event of ['pointerdown','keydown'])$('vaultDialog').addEventListener(event,touchVault);
$('vaultImport').onclick=()=>{if(vaultKey&&!vaultBusy)$('vaultFiles').click()};
$('vaultFiles').onchange=()=>{const file=$('vaultFiles').files[0];$('vaultFiles').value='';if(!file)return;vaultWork(async g=>{
 if(!stillUnlocked(g))return;const old=vaultRecord,key=vaultKey;
 const item=await encryptMedia(old.vault,key,file);if(!stillUnlocked(g))return;
 const record=await savePrivateVault(db,old.token,{...old.vault,items:[...old.vault.items,item]},crypto.randomUUID());
 if(!stillUnlocked(g))return;vaultRecord=record;await renderVault(g);vaultStatus('Encrypted media saved. Source file unchanged.');
})};
async function downloadVaultEntry(id){
 await vaultWork(async g=>{
  if(!stillUnlocked(g))return;const old=vaultRecord,item=old.vault.items.find(x=>x.id===id);if(!item)return;
  if(!confirm('Download a decrypted copy? The downloaded file is not protected by the vault.'))return;
  const {meta,blob}=await decryptMedia(old.vault,vaultKey,item);if(!stillUnlocked(g))return;
  // Explicit plaintext export only. Revoke immediately after initiating download.
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=meta.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),0);touchVault();
 });
}
async function removeVaultEntry(id){
 await vaultWork(async g=>{
  if(!stillUnlocked(g)||!confirm('Remove this encrypted copy? Source files are not changed.'))return;
  const old=vaultRecord,record=await savePrivateVault(db,old.token,{...old.vault,items:old.vault.items.filter(x=>x.id!==id)},crypto.randomUUID());
  if(!stillUnlocked(g))return;vaultRecord=record;await renderVault(g);vaultStatus('Encrypted copy removed.');
 });
}
$('vaultExport').onclick=()=>vaultWork(async g=>{
 if(!stillUnlocked(g))return;
 const blob=new Blob([serializeVault(vaultRecord.vault)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');
 a.href=url;a.download='mnemosyne-private.mnvault';a.click();setTimeout(()=>URL.revokeObjectURL(url),0);touchVault();vaultStatus('Encrypted backup exported. Keep the password separately.');
});
$('vaultRestore').onclick=()=>{if(!vaultRecord&&!vaultBusy)$('vaultBackupFile').click()};
$('vaultBackupFile').onchange=()=>{const file=$('vaultBackupFile').files[0];$('vaultBackupFile').value='';if(!file)return;
 vaultWork(async g=>{
  if(vaultRecord)throw Error('Restore requires an empty private vault');
  const password=$('vaultPassword').value;$('vaultPassword').value='';$('vaultConfirm').value='';
  const vault=await readVaultBackup(file),key=await unlockVault(vault,password);await verifyVault(vault,key);
  if(g!==vaultGeneration||!$('vaultDialog').open)return;
  const record=await savePrivateVault(db,null,vault,crypto.randomUUID());if(g!==vaultGeneration)return;
  vaultRecord=record;vaultKey=key;await renderVault(g);vaultStatus('Encrypted backup restored and authenticated.');
 });
};

document.getElementById('buildInfo').textContent='v0.3.2 · '+(await import('./build-info.js')).build.commit.slice(0,12)+' · schema '+db.version+' · '+(await import('./build-info.js')).build.channel;
folderHandle=await get(db,'settings','folder').catch(()=>null);importSession=await get(db,'settings',IMPORT_KEY);updateImportStatus();visualJob=await get(db,'settings',VISUAL_JOB_KEY);await reload();visualScanStatus();say('Local library ready.');navigator.storage?.persist?.().catch(()=>{});if('serviceWorker'in navigator)navigator.serviceWorker.register('./sw.js').catch(console.warn);