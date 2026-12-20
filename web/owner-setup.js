const ENDPOINT='https://tbrqqjrzknhdnwcpkqro.supabase.co/functions/v1/mnemosyne-owner-backup/oauth/';
const $=id=>document.getElementById(id);
const status=s=>$('status').textContent=s;
const b64=a=>btoa(String.fromCharCode(...a)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const hash=async s=>b64(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))));
async function call(path,body){
 const r=await fetch(ENDPOINT+path,{method:body?'POST':'GET',...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{}),cache:'no-store',signal:AbortSignal.timeout(20000)});
 const j=await r.json();if(!r.ok)throw Error(j.error||'Storage service unavailable');return j;
}
async function show(){
 const s=await call('status');$('setup').hidden=s.clientConfigured;$('authorize').hidden=!s.clientConfigured;
 status(s.storageAuthorized?'Owner storage is authorized. Connect this browser to use it.':s.clientConfigured?'Google Drive authorization is required.':'The storage administrator must configure the Web OAuth client once.');
}
function storeOwner(v,enable){
 return new Promise((resolve,reject)=>{
  const r=indexedDB.open('mnemosyne-drive-backup-v1',1);
  r.onupgradeneeded=()=>{const db=r.result;for(const n of ['settings','jobs','audio'])if(!db.objectStoreNames.contains(n))db.createObjectStore(n,n==='jobs'?{keyPath:'id'}:undefined)};
  r.onerror=()=>reject(r.error);
  r.onsuccess=()=>{const db=r.result,t=db.transaction('settings','readwrite'),s=t.objectStore('settings'),q=s.get('owner-config');q.onsuccess=()=>{const old=q.result||{};if(old.account&&old.account!==v.account){t.abort();return}s.put({...old,deviceKey:v.deviceKey,account:v.account,device:old.device||crypto.randomUUID(),batch:old.batch||new Date().toISOString().replace(/\D/g,'').slice(0,12),enabled:old.enabled===true||enable},'owner-config')};t.oncomplete=()=>{db.close();resolve()};t.onerror=t.onabort=()=>{db.close();reject(Error('Could not save owner authorization on this browser'))}};
 });
}
async function readDeviceCode(){
 return new Promise((resolve,reject)=>{
  const r=indexedDB.open('mnemosyne-drive-backup-v1',1);
  r.onupgradeneeded=()=>r.transaction.abort();
  r.onerror=()=>reject(Error('Authorize this browser with Google first.'));
  r.onsuccess=()=>{const db=r.result;try{
   const request=db.transaction('settings').objectStore('settings').get('owner-config');
   request.onsuccess=()=>{db.close();const code=request.result?.deviceKey;resolve(typeof code==='string'&&/^[A-Za-z0-9_-]{43,128}$/.test(code)?code:null)};
   request.onerror=()=>{db.close();reject(Error('Authorize this browser with Google first.'))};
  }catch(e){db.close();reject(e)}};
 });
}
async function showMobile(){
 $('pairMobile').hidden=!(await readDeviceCode().catch(()=>null));
}
$('copyMobile').onclick=async()=>{
 try{
  const getCode=async()=>{const code=await readDeviceCode();if(!code)throw Error('Authorize this browser with Google first.');return code};
  // Start the clipboard operation within the tap, including on iOS Safari.
  if(typeof ClipboardItem==='function'&&typeof navigator.clipboard?.write==='function'){
   await navigator.clipboard.write([new ClipboardItem({'text/plain':getCode().then(code=>new Blob([code],{type:'text/plain'}))})]);
  }else{await navigator.clipboard.writeText(await getCode())}
  $('pairStatus').textContent='Copied. Paste in Mnemosyne → Library tools → Backup and recovery → Google Drive backup. Clear your clipboard afterward.';
 }catch(e){$('pairStatus').textContent='Could not copy. Use a current browser on your device and authorize it with Google first.'}
};
$('setup').onsubmit=async e=>{e.preventDefault();const button=e.target.querySelector('button');button.disabled=true;
 try{await call('configure',{bootstrap:$('bootstrap').value.trim(),owner_email:$('email').value.trim(),client_id:$('client').value.trim(),client_secret:$('secret').value.trim()});$('bootstrap').value=$('secret').value='';await show()}catch(e){status(e.message)}finally{button.disabled=false}
};
$('connect').onclick=async()=>{const btn=$('connect');btn.disabled=true;try{
 const proof=b64(crypto.getRandomValues(new Uint8Array(32)));sessionStorage.setItem('mnemosyne-oauth-proof',proof);sessionStorage.setItem('mnemosyne-oauth-enable',$('enable').checked?'yes':'no');
 const r=await call('start',{claim:await hash(proof),return_to:location.origin+location.pathname}),u=new URL(r.url);if(u.origin!=='https://accounts.google.com'||u.pathname!=='/o/oauth2/v2/auth')throw Error('Invalid Google authorization URL');location.assign(u.href);
 }catch(e){status(e.message);btn.disabled=false}};
async function init(){
 const result=location.hash.slice(1);history.replaceState(null,'',location.pathname);
 if(result==='authorized'){
  const proof=sessionStorage.getItem('mnemosyne-oauth-proof');const enable=sessionStorage.getItem('mnemosyne-oauth-enable')==='yes';
  if(!proof){status('Authorization returned to a different browser. Reconnect from this page.');await show();return}
  status('Verifying this browser…');const v=await call('claim',{proof});await storeOwner(v,enable);await showMobile();sessionStorage.removeItem('mnemosyne-oauth-proof');sessionStorage.removeItem('mnemosyne-oauth-enable');status(enable?'Connected. Backup will resume when you open Mnemosyne.':'Google Drive connected. Open Mnemosyne to authorize your library backup.');return;
 }
 await show();await showMobile();if(result)status(({ 'wrong-google-account':'Select the designated storage owner account.', 'offline-access-required':'Google did not grant offline access. Reconnect and approve access.', 'drive-api-unavailable':'Google Drive API is not available for this project.', 'scope-required':'The required Drive file permission was not granted.', 'authorization-cancelled':'Authorization cancelled.', 'authorization-expired':'Authorization expired. Try again.'})[result]||'Authorization did not complete. Try again.');
}
init().catch(e=>status(e.message));
