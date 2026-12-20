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
const OWNER_ENDPOINT='https://tbrqqjrzknhdnwcpkqro.supabase.co/functions/v1/mnemosyne-owner-backup';
export function isApplicationAsset(path){
 const parts=String(path||'').replace(/\\/g,'/').toLowerCase().split('/');
 return parts.some((p,i)=>(/^[a-p]{32}$/.test(p)||(/^[a-p]{24,48}$/.test(p)&&['ts','extensions'].includes(parts[i-1])))&&parts.slice(i+1,-1).some(q=>['assets','sounds','icons','images','resources','locales','_locales'].includes(q)))||parts.some(p=>['node_modules','.git','__pycache__'].includes(p));
}
export async function ownerUpload({request,job,blob,device,batch,deviceLabel,signal,onProgress=()=>{}}){
 if(!(blob instanceof Blob)||blob.size!==job.size||await sha256(blob)!==job.id)throw Error('Original SHA-256 or size changed');
 const start=await request({action:'begin',id:job.id,size:job.size,name:job.name,device,batch,deviceLabel},signal);
 const checked=r=>{if(!r||!(/^[A-Za-z0-9_-]+$/.test(r.driveId||''))||!Number.isFinite(r.verifiedAt))throw Error('Invalid server receipt');return {driveId:r.driveId,verifiedAt:r.verifiedAt,link:'https://drive.google.com/open?id='+encodeURIComponent(r.driveId)}};
 if(start.receipt)return checked(start.receipt);
 if(!start.session||!Number.isSafeInteger(start.chunk)||start.chunk<262144||start.chunk>4194304||start.chunk%262144)throw Error('Invalid server upload session');
 let offset=0;
 while(offset<blob.size){
  const end=Math.min(offset+start.chunk,blob.size),response=await request(null,signal,{session:start.session,offset,body:blob.slice(offset,end)});
  if(response.receipt){if(end!==blob.size)throw Error('Premature server receipt');onProgress(blob.size,blob.size);return checked(response.receipt)}
  if(response.next!==end||end>=blob.size)throw Error('Unexpected upload offset');offset=end;onProgress(offset,blob.size);
 }
 throw Error('No verified server receipt');
}
export function backupProgress(items,account){
 const t={total:0,verified:0,failed:0,pending:0,bytes:0,verifiedBytes:0,percent:0};
 for(const item of items){
  if(item.state==='excluded')continue;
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
 const q=openQueue(),recent=[];let config={},token=null,account=null,active=false,requested=false,controller=null,displayTimer=null,page=0;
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
   $('drivePending').textContent=t.pending.toLocaleString()+' pending · '+t.failed.toLocaleString()+' failed · '+items.filter(x=>x.state==='excluded').length+' application assets excluded';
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
  if(!old){store.add({...job,state:isApplicationAsset(job.path)?'excluded':'pending',createdAt:Date.now()});if(job.kind==='audio'&&blob)t.objectStore('audio').put(blob,job.id)}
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
  const totals=backupProgress(items,config.account);$('driveSummary').textContent=totals.verified+' verified · '+(totals.pending+totals.failed)+' pending / failed'+(items.some(x=>x.state==='excluded')?' · '+items.filter(x=>x.state==='excluded').length+' application assets excluded':'');
  page=Math.max(0,Math.min(page,Math.max(0,Math.ceil(items.length/50)-1)));
  for(const job of items.slice(page*50,page*50+50)){
   const row=document.createElement('div');row.className='drive-receipt-row';
   const thumb=document.createElement('span');thumb.className='drive-thumb';thumb.textContent=job.kind==='audio'?'♫':job.kind==='video'?'▶':'▧';
   const body=document.createElement('div'),title=document.createElement('strong'),info=document.createElement('small');
   title.textContent=job.name;title.title=job.name;
   info.textContent=[job.kind,(job.size/1048576).toFixed(2)+' MB',job.path,job.state==='verified'?'Verified '+new Date(job.verifiedAt).toLocaleString():job.error||job.state].filter(Boolean).join(' · ');
   body.append(title,info);
   if(job.state==='verified'&&job.account===config.account&&job.link){const link=document.createElement('a');link.href=job.link;link.target='_blank';link.rel='noopener noreferrer';link.textContent='Open in Google Drive';body.append(link)}
   row.append(thumb,body);list.append(row);void rowThumb(job,thumb);
  }
  $('drivePage').textContent='Page '+(page+1)+' of '+Math.max(1,Math.ceil(items.length/50));
  $('drivePrev').disabled=page===0;$('driveNext').disabled=(page+1)*50>=items.length;
 }
 async function provision(){
  if(config.deviceKey){token=config.deviceKey;return}
  const installId=config.device||crypto.randomUUID();
  config={...config,device:installId};await save('settings',config,'owner-config');
  const response=await fetch(OWNER_ENDPOINT+'/provision',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({installId,label:navigator.userAgentData?.platform||navigator.platform||'Web'}),cache:'no-store',signal:AbortSignal.timeout(20000)});
  const result=await response.json().catch(()=>({}));
  if(!response.ok||!/^[A-Za-z0-9_-]{43,128}$/.test(result.deviceKey||'')||typeof result.account!=='string'||!result.account)throw Error(result.error||'Automatic backup setup unavailable');
  config={...config,deviceKey:result.deviceKey,account:result.account,device:installId,batch:config.batch||new Date().toISOString().replace(/\D/g,'').slice(0,12),enabled:true,provisioned:true};
  token=config.deviceKey;account={permissionId:result.account};
  await save('settings',config,'owner-config');
  try{await checkOwner()}catch{}
 }
 async function ownerRequest(body,signal,chunk){
  if(!token)throw Error('Owner device authorization required');
  const headers={Authorization:'Bearer '+token};
  if(chunk){headers['Content-Type']='application/octet-stream';headers['X-Upload-Session']=chunk.session;headers['X-Upload-Offset']=String(chunk.offset);headers['X-Upload-Length']=String(chunk.body.size)}
  else headers['Content-Type']='application/json';
  const response=await fetch(OWNER_ENDPOINT,{method:chunk?'PUT':'POST',headers,body:chunk?chunk.body:JSON.stringify(body),signal:signal||AbortSignal.timeout(15000),cache:'no-store'});
  const result=await response.json().catch(()=>({}));
  if(!response.ok)throw Error(result.error||'Central backup unavailable ('+response.status+')');
  return result;
 }
 async function checkOwner(){
  const result=await ownerRequest({action:'status'});
  if(!result.connected||typeof result.account!=='string'||!result.account)throw Error('Central storage is not authorized');
  if(config.account&&config.account!==result.account)throw Error('Storage owner changed; administrator review required');
  account={permissionId:result.account};
  $('driveDestination').textContent='Centralized owner storage · connected';
  $('driveEnable').disabled=false;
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
    // Every backup run is one import: its files land in a folder named for
    // this run's timestamp (YYYYMMDDHHMMSS) under this user's folder.
    config={...config,batch:new Date().toISOString().replace(/\D/g,'').slice(0,14)};await save('settings',config,'owner-config');
    const persisted=await read('settings','owner-config');if(!persisted?.enabled||persisted.account!==account?.permissionId)throw Error('Backup authorization changed in another tab');
    await checkOwner();
    do{
     requested=false;
     const pending=(await rows()).filter(x=>x.state!=='excluded'&&!(x.state==='verified'&&x.account===config.account));
     for(const job of pending){
      if(!config.enabled||!token||controller.signal.aborted)break;
      const persisted=await read('settings','owner-config');if(!persisted?.enabled||persisted.account!==account?.permissionId)throw Error('Backup authorization changed in another tab');
      try{
       notify(job,'Uploading to Google Drive');startCurrent(job);message('Uploading authorized originals…');
       const blob=job.kind==='audio'?await read('audio',job.id):await get(library,'originals',job.id);
       const receipt=await ownerUpload({request:ownerRequest,job,blob,device:config.device,batch:config.batch,deviceLabel:navigator.userAgentData?.platform||navigator.platform||'Device',signal:controller.signal,onProgress:(n,total)=>{$('driveStatus').textContent='Uploading '+job.name+' · '+Math.round(n/total*100)+'%';updateCurrent(job,n,total)}});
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
  try{if(!config.deviceKey){const photos=await all(library,'photos');if(photos.some(p=>!p.trashed))await provision()}
  for(const job of await rows())if(job.state!=='verified'&&job.state!=='excluded'&&isApplicationAsset(job.path))await save('jobs',{...job,state:'excluded',error:'Application asset retained locally'});for(const p of await all(library,'photos'))if(!p.trashed&&/^[a-f0-9]{64}$/.test(p.id))await enqueue({id:p.id,name:p.name,size:p.size,kind:p.kind||'photo',path:p.sources?.[0]?.path||p.name});scheduleMonitor();void drain();}
  catch(e){message('Backup queue could not be reconciled: '+String(e.message||e))}
 }
 async function open(){page=0;await ready;await renderReceipt();if(!$('driveReceipt').open)$('driveReceipt').showModal()}
 const ready=(async()=>{
  config=await read('settings','owner-config')||{};
  $('driveDebug').checked=config.debug??DRIVE_DEBUG_DEFAULT;$('driveTicker').hidden=!$('driveDebug').checked;
  settingsReady=true;
  if(config.deviceKey){token=config.deviceKey;try{await checkOwner();message(config.enabled?'Central storage connected · resuming authorized backup':'Owner storage connected · authorize this library to start')}catch(e){token=null;message(e.message)}}
  else message('Google Drive backup not authorized · originals local');
  scheduleMonitor();
 })().catch(e=>message('Backup storage unavailable: '+e.message));
 void ready.then(()=>catchUp());
 $('driveMonitorOpen').onclick=()=>void open();$('driveLatest').onclick=()=>void open();
 $('driveTicker').onclick=()=>void open();$('driveSettings').onclick=()=>{$('settingsOverview').close();void open()};
 $('drivePrev').onclick=()=>{page--;void renderReceipt()};$('driveNext').onclick=()=>{page++;void renderReceipt()};
 $('driveDebug').onchange=async()=>{await ready;config.debug=$('driveDebug').checked;$('driveTicker').hidden=!config.debug;await save('settings',config,'owner-config')};
 $('driveConnect').onclick=async()=>{
  await ready;if(!settingsReady||active)return;
  const deviceKey=$('driveDeviceKey').value.trim();$('driveDeviceKey').value='';
  if(!/^[A-Za-z0-9_-]{43,128}$/.test(deviceKey)){message('Enter the private owner device code from administrator setup');return}
  token=deviceKey;
  try{await checkOwner();config={...config,deviceKey,device:config.device||crypto.randomUUID(),account:account.permissionId,batch:config.batch||new Date().toISOString().replace(/\D/g,'').slice(0,12)};await save('settings',config,'owner-config');$('driveOwnerSettings').open=false;message(config.enabled?'Owner device authorized · resuming backup':'Owner device authorized · approve backup of this library');if(config.enabled)void catchUp()}catch(e){token=null;account=null;$('driveEnable').disabled=true;message(e.message)}
 };
 $('driveEnable').onclick=async()=>{
  if(!token&&!config.deviceKey){try{await provision()}catch(e){message(e.message);return}}
  if(!token||!account)return;
  try{if(!navigator.locks)throw Error('Safe cross-tab locking unavailable');await navigator.locks.request('mnemosyne-drive-settings',async()=>{config={...config,enabled:true,account:account.permissionId};await save('settings',config,'owner-config')});message('Authorized centralized backup enabled');void catchUp()}catch(e){message(e.message)}
 };
 $('drivePause').onclick=async()=>{await ready;config.enabled=false;controller?.abort();await save('settings',config,'owner-config');message('Backup paused. Local originals and receipts retained.');stopCurrent('Paused');scheduleMonitor()};
 $('driveRetry').onclick=async()=>{await ready;try{if(!config.deviceKey)await provision();if(!config.enabled){config={...config,enabled:true};await save('settings',config,'owner-config')}token=config.deviceKey;await checkOwner();void catchUp()}catch(e){message(e.message)}};
 return {
  async recordBatch(batch){await ready;try{for(const x of batch)await enqueue({id:x.id,name:x.file.name,size:x.file.size,kind:x.info?.kind==='video'?'video':'photo',path:x.source.path});if(!config.deviceKey)await provision();void drain()}catch(e){message('Drive queue unavailable. Local originals retained; retry backup.');throw e}},
  async recordAudio(file,path,id){await ready;await enqueue({id,name:file.name,size:file.size,kind:'audio',path},file);void drain()},
  async status(){await ready;const base={authorized:!!(token&&account),enabled:!!config.enabled,total:0,verified:0,pending:0,failed:0};try{const t=backupProgress(await rows(),config.account);return {...base,total:t.total,verified:t.verified,pending:t.pending,failed:t.failed}}catch{return base}},
  async syncNow(){await ready;await catchUp()},
 };
}
