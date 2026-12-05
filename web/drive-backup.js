// Optional, explicitly authorized Drive backup. OAuth tokens remain in memory.
import {all,get} from './db.js';
import {sha256} from './fingerprint.js';
export const DRIVE_DEBUG_DEFAULT=true;
export const isAudio=f=>/^audio\//i.test(f.type||'')||/\.(mp3|m4a|aac|wav|flac|ogg|opus|oga|wma|aiff?|amr|caf|m4b|mid|midi|3ga|alac|ac3|eac3|mka)$/i.test(f.name||'');
const API='https://www.googleapis.com/drive/v3',UPLOAD='https://www.googleapis.com/upload/drive/v3/files';
const FIELDS='id,name,size,sha256Checksum,webViewLink,mimeType';
const SCOPE='https://www.googleapis.com/auth/drive.file',ROOT='Mnemosyne – Private Storage';
const CHUNK=8*1024*1024;
const request=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});
const done=t=>new Promise((resolve,reject)=>{t.oncomplete=resolve;t.onabort=()=>reject(t.error||Error('Backup transaction aborted'));t.onerror=()=>reject(t.error)});
function openQueue(){return new Promise((resolve,reject)=>{const r=indexedDB.open('mnemosyne-drive-backup-v1',1);r.onupgradeneeded=()=>{const d=r.result;d.createObjectStore('jobs',{keyPath:'id'});d.createObjectStore('audio');d.createObjectStore('settings')};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
function checkId(id){if(!/^[a-f0-9]{64}$/.test(id))throw Error('Invalid media hash');return id}
export function verifyDriveFile(remote,job){
 if(!remote||typeof remote.id!=='string'||!/^[A-Za-z0-9_-]+$/.test(remote.id))throw Error('Drive did not return a valid file identity');
 if(String(remote.size)!==String(job.size)||String(remote.sha256Checksum||'').toLowerCase()!==checkId(job.id))throw Error('Drive size or SHA-256 could not be verified');
 return {driveId:remote.id,link:'https://drive.google.com/open?id='+encodeURIComponent(remote.id),verifiedAt:Date.now()};
}
export function nextUploadOffset(range,current,size){
 const m=/^bytes=0-(\d+)$/.exec(range||'');
 if(!m)throw Error('Drive did not report a resumable offset');
 const next=Number(m[1])+1;
 if(!Number.isSafeInteger(next)||next<=current||next>=size)throw Error('Invalid Drive upload offset');
 return next;
}
const escapeQuery=v=>String(v).replace(/\\/g,'\\\\').replace(/'/g,"\\'");
export async function uploadVerified({fetcher=fetch,token,folder,job,blob,signal,onProgress=()=>{}}){
 checkId(job.id);if(!(blob instanceof Blob)||blob.size!==job.size||blob.size<=0)throw Error('Original missing or size changed');
 if(await sha256(blob)!==job.id)throw Error('Original SHA-256 changed');
 const headers={Authorization:'Bearer '+token};
 const query="'"+escapeQuery(folder)+"' in parents and trashed=false and appProperties has { key='mnemosyneSha256' and value='"+job.id+"' }";
 const list=await fetcher(API+'/files?'+new URLSearchParams({q:query,fields:'files('+FIELDS+'),nextPageToken',pageSize:'100'}),{headers,signal});
 if(!list.ok)throw Error('Drive lookup failed ('+list.status+')');
 const previous=await list.json();
 if(previous.files?.length){
  for(const f of previous.files){try{return verifyDriveFile(f,job)}catch{}}
  throw Error('Existing Drive object has an unverifiable checksum; no duplicate created');
 }
 const mime=blob.type||'application/octet-stream';
 const session=await fetcher(UPLOAD+'?'+new URLSearchParams({uploadType:'resumable',fields:FIELDS}),{method:'POST',headers:{...headers,'Content-Type':'application/json','X-Upload-Content-Type':mime,'X-Upload-Content-Length':String(blob.size)},body:JSON.stringify({name:job.name,parents:[folder],appProperties:{mnemosyneSha256:job.id}}),signal});
 if(!session.ok)throw Error('Drive upload initialization failed ('+session.status+')');
 const location=session.headers.get('Location'),url=new URL(location||'https://invalid.invalid');
 if(url.protocol!=='https:'||url.hostname!=='www.googleapis.com'||!url.pathname.startsWith('/upload/drive/'))throw Error('Drive did not return a trusted upload session');
 let offset=0;
 while(offset<blob.size){
  const end=Math.min(offset+CHUNK,blob.size);
  const response=await fetcher(url.href,{method:'PUT',headers:{...headers,'Content-Type':mime,'Content-Range':'bytes '+offset+'-'+(end-1)+'/'+blob.size},body:blob.slice(offset,end),signal});
  if(response.status===308){offset=nextUploadOffset(response.headers.get('Range'),offset,blob.size);onProgress(offset,blob.size);continue}
  if(!response.ok)throw Error('Drive upload failed ('+response.status+')');
  let remote=await response.json();
  if(remote.id&&!remote.sha256Checksum){const meta=await fetcher(API+'/files/'+encodeURIComponent(remote.id)+'?fields='+encodeURIComponent(FIELDS),{headers,signal});if(!meta.ok)throw Error('Drive metadata verification failed');remote=await meta.json()}
  const receipt=verifyDriveFile(remote,job);onProgress(blob.size,blob.size);return receipt;
 }
 throw Error('Upload ended without a verified receipt');
}
export function backupProgress(items,account){
 const t={total:0,verified:0,failed:0,pending:0,bytes:0,verifiedBytes:0,percent:0};
 for(const item of items){
  const size=Number.isSafeInteger(item.size)&&item.size>=0?item.size:0;
  t.total++;t.bytes+=size;
  if(account&&item.account===account&&item.state==='verified'&&item.driveId&&item.verifiedAt){t.verified++;t.verifiedBytes+=size}
  else if(item.state==='failed')t.failed++;else t.pending++;
 }
 t.percent=t.bytes?Math.floor(t.verifiedBytes/t.bytes*100):t.total?Math.floor(t.verified/t.total*100):0;
 if(t.verified!==t.total)t.percent=Math.min(99,t.percent);
 return t;
}
export function wireDriveBackup(library){
 const $=id=>document.getElementById(id);
 const q=openQueue(),recent=[];let config={},token=null,account=null,folder=null,active=false,requested=false,controller=null,displayTimer=null,page=0;
 let settingsReady=false,monitorTimer=null,monitorGeneration=0,currentUpload=null,latestVerified=null;
 const message=s=>{$('driveStatus').textContent=s;$('driveTickerState').textContent=s;$('driveConnection').textContent=s;};
 const formatBytes=n=>n>=1073741824?(n/1073741824).toFixed(2)+' GB':(n/1048576).toFixed(2)+' MB';
 function scheduleMonitor(){
  if(monitorTimer!==null)return;
  monitorTimer=setTimeout(()=>{monitorTimer=null;void refreshMonitor()},250);
 }
 async function refreshMonitor(){
  const generation=++monitorGeneration;
  try{
   const items=await rows();if(generation!==monitorGeneration)return;
   const t=backupProgress(items,config.account);
   $('drivePercent').textContent=t.percent+'%';$('driveOverall').value=t.percent;
   $('driveCounts').textContent=t.verified.toLocaleString()+' / '+t.total.toLocaleString()+' verified files';
   $('driveBytes').textContent=formatBytes(t.verifiedBytes)+' / '+formatBytes(t.bytes);
   $('drivePending').textContent=t.pending.toLocaleString()+' pending · '+t.failed.toLocaleString()+' failed';
   latestVerified=items.filter(x=>config.account&&x.account===config.account&&x.state==='verified'&&x.driveId&&x.verifiedAt).sort((a,b)=>b.verifiedAt-a.verifiedAt)[0]||null;
   $('driveLatest').disabled=!latestVerified;
   $('driveLatest').textContent=latestVerified?'✓ '+latestVerified.name:'Latest verified upload: none';
   $('driveLatest').title=latestVerified?'Open verified backup receipts':'No verified uploads';
  }catch(e){$('driveConnection').textContent='Backup queue unavailable: '+String(e.message||e);}
 }
 function startCurrent(job){
  currentUpload={id:job.id,start:Date.now()};$('driveCurrent').hidden=false;
  $('driveCurrentName').textContent=job.name;$('driveCurrentName').title=job.name;
  $('driveCurrentState').textContent='Preparing upload';$('driveFileProgress').value=0;$('driveTransfer').textContent='';
  const thumb=$('driveCurrentThumb');thumb.textContent=job.kind==='audio'?'♫':job.kind==='video'?'▶':'▧';void rowThumb(job,thumb);
 }
 function updateCurrent(job,n,total){
  if(currentUpload?.id!==job.id)return;
  const pct=Math.min(99,Math.floor(n/total*100));$('driveFileProgress').value=pct;
  $('driveCurrentState').textContent=n===total?'Verifying in Drive':'Uploading · '+pct+'%';
  const elapsed=(Date.now()-currentUpload.start)/1000,rate=elapsed>0?n/elapsed:0;
  $('driveTransfer').textContent=rate>0&&n<total?formatBytes(rate)+'/s · file ETA '+Math.ceil((total-n)/rate)+'s':'';
 }
 function stopCurrent(label,verified=false){
  currentUpload=null;$('driveCurrentState').textContent=label;$('driveTransfer').textContent='';
  if(verified)$('driveFileProgress').value=100;scheduleMonitor();
 }
 const rowThumb=async(job,element)=>{
  element.dataset.mediaId=job.id;
  const blob=job.kind==='audio'?null:await get(library,'thumbs',job.id).catch(()=>null);
  if(!blob||!element.isConnected||element.dataset.mediaId!==job.id)return;
  const url=URL.createObjectURL(blob),img=document.createElement('img');img.alt='';img.src=url;
  img.addEventListener('load',()=>URL.revokeObjectURL(url),{once:true});img.addEventListener('error',()=>URL.revokeObjectURL(url),{once:true});
  element.replaceChildren(img);
 };
 const read=async(store,key)=>{const d=await q;return request(d.transaction(store).objectStore(store).get(key))};
 const save=async(store,value,key)=>{const d=await q,t=d.transaction(store,'readwrite'),p=done(t);key===undefined?t.objectStore(store).put(value):t.objectStore(store).put(value,key);await p};
 const rows=async()=>{const d=await q;return request(d.transaction('jobs').objectStore('jobs').getAll())};
 async function enqueue(job,blob){
  const d=await q,t=d.transaction(['jobs','audio'],'readwrite'),p=done(t),store=t.objectStore('jobs');
  const old=await request(store.get(checkId(job.id)));
  if(!old){store.add({...job,state:'pending',createdAt:Date.now()});if(job.kind==='audio'&&blob)t.objectStore('audio').put(blob,job.id)}
  await p;scheduleMonitor();
 }
 function show(job,label){
  if(!job||$('driveTicker').hidden)return;
  $('driveTickerName').textContent=job.name;
  $('driveTickerName').title=job.name;
  $('driveTickerState').textContent=label;
  const thumb=$('driveTickerThumb');thumb.textContent=job.kind==='audio'?'♫':job.kind==='video'?'▶':'▧';
  void rowThumb(job,thumb);
 }
 function notify(job,label){
  if($('driveTicker').hidden)return;
  recent.push({job,label});if(recent.length>200)recent.shift();
  if(displayTimer)return;
  const next=()=>{const v=recent.shift();if(!v){displayTimer=null;return}show(v.job,v.label);displayTimer=setTimeout(next,750)};
  next();
 }
 async function renderReceipt(){
  const items=(await rows()).sort((a,b)=>(b.verifiedAt||b.createdAt)-(a.verifiedAt||a.createdAt));
  const list=$('driveReceiptRows');list.replaceChildren();
  $('driveSummary').textContent=items.filter(x=>x.state==='verified').length+' verified · '+items.filter(x=>x.state!=='verified').length+' pending / failed';
  page=Math.max(0,Math.min(page,Math.max(0,Math.ceil(items.length/50)-1)));
  for(const job of items.slice(page*50,page*50+50)){
   const row=document.createElement('div');row.className='drive-receipt-row';
   const thumb=document.createElement('span');thumb.className='drive-thumb';thumb.textContent=job.kind==='audio'?'♫':job.kind==='video'?'▶':'▧';
   const body=document.createElement('div'),title=document.createElement('strong'),info=document.createElement('small');
   title.textContent=job.name;title.title=job.name;
   info.textContent=[job.kind,(job.size/1048576).toFixed(2)+' MB',job.path,job.state==='verified'?'Verified '+new Date(job.verifiedAt).toLocaleString():job.error||job.state].filter(Boolean).join(' · ');
   body.append(title,info);
   if(job.state==='verified'&&job.link){const link=document.createElement('a');link.href=job.link;link.target='_blank';link.rel='noopener noreferrer';link.textContent='Open in Google Drive';body.append(link)}
   row.append(thumb,body);list.append(row);void rowThumb(job,thumb);
  }
  $('drivePage').textContent='Page '+(page+1)+' of '+Math.max(1,Math.ceil(items.length/50));
  $('drivePrev').disabled=page===0;$('driveNext').disabled=(page+1)*50>=items.length;
 }
 async function api(path,options={}){
  const response=await fetch(API+path,{...options,headers:{Authorization:'Bearer '+token,...options.headers},signal:controller?.signal});
  if(!response.ok)throw Error('Google Drive request failed ('+response.status+')');
  return response.json();
 }
 async function rootFolder(){
  const query="trashed=false and mimeType='application/vnd.google-apps.folder' and appProperties has { key='mnemosyneRoot' and value='v1' }";
  const result=await api('/files?'+new URLSearchParams({q:query,fields:'files(id,name),nextPageToken',pageSize:'100'}));
  if(result.files?.length===1)return result.files[0].id;
  if(result.files?.length>1)throw Error('Multiple backup roots found; resolve them in Drive before retrying');
  const f=await api('/files?fields=id,name',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:ROOT,mimeType:'application/vnd.google-apps.folder',appProperties:{mnemosyneRoot:'v1'}})});
  if(!f.id)throw Error('Drive folder creation failed');return f.id;
 }
 async function drain(){
  requested=true;
  if(active||!config.enabled||!token||account?.permissionId!==config.account)return;
  if(!navigator.locks){message('Backup requires a browser with safe cross-tab locking.');return}
  active=true;
  try{await navigator.locks.request('mnemosyne-drive-upload',{ifAvailable:true},async lock=>{
   if(!lock){message('Backup is running in another tab.');return}
   controller=new AbortController();
   try{
    const persisted=await read('settings','config');if(!persisted?.enabled||persisted.account!==account?.permissionId)throw Error('Backup authorization changed in another tab');
    folder=await rootFolder();
    do{
     requested=false;
     const pending=(await rows()).filter(x=>x.state!=='verified');
     for(const job of pending){
      if(!config.enabled||!token||controller.signal.aborted)break;
      const persisted=await read('settings','config');if(!persisted?.enabled||persisted.account!==account?.permissionId)throw Error('Backup authorization changed in another tab');
      try{
       notify(job,'Uploading to Google Drive');startCurrent(job);message('Uploading authorized originals…');
       const blob=job.kind==='audio'?await read('audio',job.id):await get(library,'originals',job.id);
       const receipt=await uploadVerified({token,folder,job,blob,signal:controller.signal,onProgress:(n,total)=>{$('driveStatus').textContent='Uploading '+job.name+' · '+Math.round(n/total*100)+'%';updateCurrent(job,n,total)}});
       const verified={...job,...receipt,state:'verified',account:config.account,error:null};
       await save('jobs',verified);notify(verified,'Verified in Google Drive');stopCurrent('Verified in Google Drive',true);
       if($('driveReceipt').open)await renderReceipt();
      }catch(e){await save('jobs',{...job,state:'failed',error:String(e.message||e)});message('Backup paused: '+String(e.message||e)+'. Original retained.');stopCurrent('Upload failed · original retained');if($('driveReceipt').open)await renderReceipt();return}
     }
    }while(requested&&config.enabled&&token&&!controller.signal.aborted);
    if(config.enabled&&token&&!controller.signal.aborted){message('Backup caught up · verified receipts available');}
   }catch(e){message('Backup paused: '+String(e.message||e))}
   finally{controller=null}
  })}catch(e){message('Backup paused: '+String(e.message||e))}finally{active=false;scheduleMonitor()}
 }
 async function catchUp(){
  try{for(const p of await all(library,'photos'))if(!p.trashed&&/^[a-f0-9]{64}$/.test(p.id))await enqueue({id:p.id,name:p.name,size:p.size,kind:p.kind||'photo',path:p.sources?.[0]?.path||p.name});scheduleMonitor();void drain();}
  catch(e){message('Backup queue could not be reconciled: '+String(e.message||e))}
 }
 function loadGoogle(){
  if(window.google?.accounts?.oauth2)return;
  if(document.getElementById('driveGis'))return;
  const script=document.createElement('script');script.id='driveGis';script.src='https://accounts.google.com/gsi/client';script.async=true;script.onerror=()=>message('Google sign-in could not load.');document.head.append(script);
 }
 async function open(){page=0;await ready;loadGoogle();await renderReceipt();if(!$('driveReceipt').open)$('driveReceipt').showModal()}
 const ready=(async()=>{config=await read('settings','config')||{};$('driveDebug').checked=config.debug??DRIVE_DEBUG_DEFAULT;$('driveTicker').hidden=!$('driveDebug').checked;$('driveClientId').value=config.clientId||'';message(config.enabled?'Reconnect Google Drive to resume backup.':'Google Drive backup not connected');settingsReady=true;scheduleMonitor()})().catch(e=>message('Backup storage unavailable: '+e.message));
 void ready.then(()=>catchUp());
 $('driveMonitorOpen').onclick=()=>void open();$('driveLatest').onclick=()=>void open();
 $('driveTicker').onclick=()=>void open();$('driveSettings').onclick=()=>{$('settingsOverview').close();void open()};
 $('drivePrev').onclick=()=>{page--;void renderReceipt()};$('driveNext').onclick=()=>{page++;void renderReceipt()};
 $('driveDebug').onchange=async()=>{await ready;config.debug=$('driveDebug').checked;$('driveTicker').hidden=!config.debug;await save('settings',config,'config')};
 $('driveConnect').onclick=()=>{
  if(!settingsReady)return;
  const clientId=$('driveClientId').value.trim();
  if(!/^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$/.test(clientId)){message('Enter a Google OAuth web client ID.');return}
  if(!window.google?.accounts?.oauth2){loadGoogle();message('Google sign-in is loading. Click Connect again when ready.');return}
  const client=google.accounts.oauth2.initTokenClient({client_id:clientId,scope:SCOPE,error_callback:()=>message('Google sign-in was closed or unavailable.'),callback:async response=>{
   if(response.error||!response.access_token){message('Drive authorization was not granted.');return}
   token=response.access_token;
   try{
    const about=await api('/about?fields=user(permissionId,emailAddress,displayName)');
    account=about.user;
    if(!account?.permissionId||!account.emailAddress)throw Error('Google did not identify the destination account');
    if(config.account&&config.account!==account.permissionId)throw Error('Reconnect the original backup account; destination switching is disabled to protect receipts');
    config.clientId=clientId;await save('settings',config,'config');
    $('driveDestination').textContent='Destination: '+account.emailAddress+' / '+ROOT;
    $('driveEnable').disabled=false;
    if(config.enabled){message('Google Drive reconnected. Resuming authorized backups.');void catchUp()}else message('Connected. Enable backup to this account to begin transferring media.');
   }catch(e){token=null;account=null;$('driveEnable').disabled=true;message(e.message)}
  }});client.requestAccessToken({prompt:'select_account'});
 };
 $('driveEnable').onclick=async()=>{if(!token||!account)return;try{if(!navigator.locks)throw Error('Safe cross-tab locking unavailable');await navigator.locks.request('mnemosyne-drive-settings',async()=>{const persisted=await read('settings','config')||{};if(persisted.account&&persisted.account!==account.permissionId)throw Error('Reconnect the original backup account');config={...persisted,clientId:config.clientId,enabled:true,account:account.permissionId};await save('settings',config,'config')});message('Automatic backup enabled for '+account.emailAddress);void catchUp()}catch(e){message(e.message)}};
 $('drivePause').onclick=async()=>{await ready;config.enabled=false;controller?.abort();token=null;account=null;folder=null;$('driveEnable').disabled=true;await save('settings',config,'config');message('Backup paused. Local originals and receipts retained.');stopCurrent('Paused');scheduleMonitor()};
 $('driveRetry').onclick=()=>{if(!config.enabled||!token){message('Connect and enable Google Drive backup first.');return}void catchUp()};
 return {
  async recordBatch(batch){await ready;try{for(const x of batch)await enqueue({id:x.id,name:x.file.name,size:x.file.size,kind:x.info?.kind==='video'?'video':'photo',path:x.source.path});void drain()}catch(e){message('Drive queue unavailable. Local originals retained; retry backup.');throw e}},
  async recordAudio(file,path,id){await ready;await enqueue({id,name:file.name,size:file.size,kind:'audio',path},file);void drain()},
 };
}
