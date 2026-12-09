// Unconnected operator capability. No Deno.serve and not a deployable Edge route.
const drive='https://www.googleapis.com/drive/v3';
const scope='https://www.googleapis.com/auth/drive.file';
const folderType='application/vnd.google-apps.folder';
const name='Mnemosyne Managed Backups (new private destination)';
const marker='mnemosyne-approved-alternate-v1';
const fileId=/^[A-Za-z0-9_-]{10,200}$/;
const userId=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const jwt=/^[A-Za-z0-9_-]{1,2048}\.[A-Za-z0-9_-]{1,4096}\.[A-Za-z0-9_-]{1,2048}$/;
type Dependencies = {env:(key:string)=>string|undefined; fetcher:typeof fetch};
type Result = {status:number; result:'unavailable'|'denied'|'verified-private-folder'};
export async function provisionAlternateFolder(input:{authorization:string; confirmation:string}, deps:Dependencies):Promise<Result> {
 const unavailable:Result={status:503,result:'unavailable'},denied:Result={status:403,result:'denied'};
 const {env,fetcher}=deps;
 if(env('MNEMOSYNE_ALT_PROVISION_ENABLE')!=='approved-distinct-private-folder-v1')return unavailable;
 if(input.confirmation!=='provision-distinct-private-folder')return denied;
 const base=env('SUPABASE_URL')||'', admin=env('MNEMOSYNE_ALT_ADMIN_UUID')||'', pub=env('SUPABASE_ANON_KEY')||'',
  service=env('SUPABASE_SERVICE_ROLE_KEY')||'', owner=env('MNEMOSYNE_ALT_EXPECTED_OWNER')||'',
  email=env('MNEMOSYNE_ALT_EXPECTED_EMAIL')||'', candidate=env('MNEMOSYNE_ALT_RESERVED_ID')||'';
 if(!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(base)||!userId.test(admin)||!pub||!service||
    !owner||!email||!fileId.test(candidate))return unavailable;
 const session=/^Bearer (.+)$/.exec(input.authorization)?.[1]||'';
 if(!jwt.test(session))return denied;
 const req=(url:string,init:RequestInit={})=>fetcher(url,{...init,redirect:'error',signal:AbortSignal.timeout(15000)});
 const rpc=(name:string)=>req(base+'/rest/v1/rpc/'+name,{method:'POST',headers:{
  apikey:service,Authorization:'Bearer '+service,'Content-Type':'application/json',
 },body:'{}'});
 try{
  // Supabase Auth checks signature, expiration and the current account. The UUID
  // must be pinned server-side; never trust a decoded JWT payload or user metadata.
  const auth=await req(base+'/auth/v1/user',{headers:{apikey:pub,Authorization:'Bearer '+session}});
  if(auth.status===401||auth.status===403)return denied;
  if(!auth.ok)return unavailable;
  if((await auth.json()).id!==admin)return denied;
  const [cfgReply,pinReply]=await Promise.all([rpc('mnemosyne_oauth_config_read'),rpc('mnemosyne_owner_drive_root_read')]);
  if(!cfgReply.ok||!pinReply.ok)return unavailable;
  const config=await cfgReply.json(),pin=await pinReply.json();
  if(!config?.client_id||!config.client_secret||!config.refresh_token||!fileId.test(pin||'')||pin===candidate||
     config.owner_id!==owner||String(config.owner_email).toLowerCase()!==email.toLowerCase())return unavailable;
  const refreshed=await req('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({
   client_id:config.client_id,client_secret:config.client_secret,refresh_token:config.refresh_token,grant_type:'refresh_token',
  })});
  if(!refreshed.ok)return unavailable;
  const token=await refreshed.json(), scopes=String(token.scope||'').split(/\s+/);
  if(!token.access_token||!scopes.includes(scope)||scopes.some(s=>s.startsWith('https://www.googleapis.com/auth/drive')&&s!==scope))return unavailable;
  const api=(path:string,init:RequestInit={})=>req(drive+path,{...init,headers:{
   Authorization:'Bearer '+token.access_token,'Content-Type':'application/json',
  }});
  const accountReply=await api('/about?fields=user(permissionId,emailAddress)');
  if(!accountReply.ok)return unavailable;
  const account=(await accountReply.json()).user;
  if(account?.permissionId!==owner||String(account.emailAddress).toLowerCase()!==email.toLowerCase())return unavailable;
  const exact='/files/'+candidate+'?fields=id,name,mimeType,trashed,driveId,shared,ownedByMe,owners(permissionId,emailAddress),capabilities(canAddChildren),appProperties';
  let found=await api(exact);
  if(found.status===404){
   // One server-approved pre-generated ID. Never look up by name, set a
   // parent, change a permission, or modify the existing configured Drive pin.
   const created=await api('/files?fields=id',{method:'POST',body:JSON.stringify({
    id:candidate,name,mimeType:folderType,appProperties:{mnemosyneProvisioning:marker}
   })});
   if(!created.ok&&created.status!==409)return unavailable;
   found=await api(exact);
  }
  if(!found.ok)return unavailable;
  const f=await found.json();
  if(f.id!==candidate||f.name!==name||f.mimeType!==folderType||f.trashed!==false||f.driveId||
     f.shared!==false||f.ownedByMe!==true||f.owners?.length!==1||f.owners[0].permissionId!==owner||
     String(f.owners[0].emailAddress).toLowerCase()!==email.toLowerCase()||f.capabilities?.canAddChildren!==true||
     f.appProperties?.mnemosyneProvisioning!==marker)return unavailable;
  // Metadata only. A receipt with verified bytes and checksum is a separate gate.
  return {status:200,result:'verified-private-folder'};
 }catch{return unavailable;}
}
