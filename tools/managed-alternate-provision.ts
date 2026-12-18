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
type Result = {status:number; result:'unavailable'|'denied'|'verified-private-folder'|'verified-private-canary'; canarySha256?:string};
export async function provisionAlternateFolder(input:{authorization:string; confirmation:string}, deps:Dependencies):Promise<Result> {
 return perform(input,deps,false);
}
// This export is only for the isolated staging wrapper after its atomic nonce
// claim. It is not an HTTP handler and must never be exposed directly.
export function provisionAfterClaim(deps:Dependencies):Promise<Result>{
 return perform({authorization:'',confirmation:'provision-distinct-private-folder'},deps,true);
}
async function verifiedProvider(owner:string,email:string,deps:Dependencies){
 const {env,fetcher}=deps;
 const base=env('SUPABASE_URL')||'',service=env('SUPABASE_SERVICE_ROLE_KEY')||'';
 if(!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(base)||!service||!owner||!email)throw Error('config');
 const req=(url:string,init:RequestInit={})=>fetcher(url,{...init,redirect:'error',signal:AbortSignal.timeout(15000)});
 const rpc=(name:string)=>req(base+'/rest/v1/rpc/'+name,{method:'POST',headers:{
  apikey:service,Authorization:'Bearer '+service,'Content-Type':'application/json',
 },body:'{}'});
  const [cfgReply,pinReply]=await Promise.all([rpc('mnemosyne_oauth_config_read'),rpc('mnemosyne_owner_drive_root_read')]);
  if(!cfgReply.ok||!pinReply.ok)throw Error('provider');
  const config=await cfgReply.json(),pin=await pinReply.json();
  if(!config?.client_id||!config.client_secret||!config.refresh_token||!fileId.test(pin||'') ||
     config.owner_id!==owner||String(config.owner_email).toLowerCase()!==email.toLowerCase())throw Error('provider');
  const refreshed=await req('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({
   client_id:config.client_id,client_secret:config.client_secret,refresh_token:config.refresh_token,grant_type:'refresh_token',
  })});
  if(!refreshed.ok)throw Error('provider');
  const token=await refreshed.json(), scopes=String(token.scope||'').split(/\s+/);
  if(!token.access_token||!scopes.includes(scope)||scopes.some(s=>s.startsWith('https://www.googleapis.com/auth/drive')&&s!==scope))throw Error('provider');
  const api=(path:string,init:RequestInit={})=>req(drive+path,{...init,headers:{
   Authorization:'Bearer '+token.access_token,'Content-Type':'application/json',
  }});
  const accountReply=await api('/about?fields=user(permissionId,emailAddress)');
  if(!accountReply.ok)throw Error('provider');
  const account=(await accountReply.json()).user;
  if(account?.permissionId!==owner||String(account.emailAddress).toLowerCase()!==email.toLowerCase())throw Error('provider');

 return {api,req,token,pin};
}
export async function reserveAfterClaim(deps:Dependencies):Promise<boolean>{
 const {env,fetcher}=deps;
 const owner=env('MNEMOSYNE_ALT_EXPECTED_OWNER')||'',email=env('MNEMOSYNE_ALT_EXPECTED_EMAIL')||'';
 const base=env('SUPABASE_URL')||'',key=env('SUPABASE_SERVICE_ROLE_KEY')||'';
 try{
  const {api,pin}=await verifiedProvider(owner,email,deps);
  const oldFolder=env('MNEMOSYNE_ALT_RESERVED_ID')||'',oldCanary=env('MNEMOSYNE_ALT_RESERVED_CANARY_ID')||'';
  if(oldFolder||oldCanary)return fileId.test(oldFolder)&&fileId.test(oldCanary)&&oldFolder!==oldCanary&&oldFolder!==pin&&oldCanary!==pin;
  const generated=await api('/files/generateIds?count=2&space=drive&type=files');
  if(!generated.ok)return false;
  const ids=(await generated.json()).ids;
  if(!Array.isArray(ids)||ids.length!==2||ids.some(id=>typeof id!=='string'||!fileId.test(id)||id===pin)||ids[0]===ids[1])return false;
  const saved=await fetcher(base+'/rest/v1/rpc/mnemosyne_alt_reservation_write',{method:'POST',redirect:'error',
   signal:AbortSignal.timeout(5000),headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},
   body:JSON.stringify({p_candidate:ids[0],p_canary:ids[1]})});
  return saved.ok&&await saved.json()===true;
 }catch{return false;}
}
async function perform(input:{authorization:string; confirmation:string}, deps:Dependencies, claimed:boolean):Promise<Result> {
 const unavailable:Result={status:503,result:'unavailable'},denied:Result={status:403,result:'denied'};
 const {env,fetcher}=deps;
 if(env('MNEMOSYNE_ALT_PROVISION_ENABLE')!=='approved-distinct-private-folder-v1')return unavailable;
 if(input.confirmation!=='provision-distinct-private-folder')return denied;
 const base=env('SUPABASE_URL')||'', admin=env('MNEMOSYNE_ALT_ADMIN_UUID')||'', pub=env('SUPABASE_ANON_KEY')||'',
  service=env('SUPABASE_SERVICE_ROLE_KEY')||'', owner=env('MNEMOSYNE_ALT_EXPECTED_OWNER')||'',
  email=env('MNEMOSYNE_ALT_EXPECTED_EMAIL')||'', candidate=env('MNEMOSYNE_ALT_RESERVED_ID')||'';
 if(!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(base)||(!claimed&&(!userId.test(admin)||!pub))||!service||
    !owner||!email||!fileId.test(candidate))return unavailable;
 const session=/^Bearer (.+)$/.exec(input.authorization)?.[1]||'';
 if(!claimed&&!jwt.test(session))return denied;
 const req=(url:string,init:RequestInit={})=>fetcher(url,{...init,redirect:'error',signal:AbortSignal.timeout(15000)});
 try{
  // Supabase Auth checks signature, expiration and the current account. The UUID
  // must be pinned server-side; never trust a decoded JWT payload or user metadata.
  if(!claimed){
  const auth=await req(base+'/auth/v1/user',{headers:{apikey:pub,Authorization:'Bearer '+session}});
  if(auth.status===401||auth.status===403)return denied;
  if(!auth.ok)return unavailable;
  if((await auth.json()).id!==admin)return denied;
  }
  const {api,req:providerReq,token,pin}=await verifiedProvider(owner,email,deps);
  if(pin===candidate)return unavailable;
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
  if(env('MNEMOSYNE_ALT_CANARY_ENABLE')!=='approved-one-synthetic-object-v1')return {status:200,result:'verified-private-folder'};
  const canary=env('MNEMOSYNE_ALT_RESERVED_CANARY_ID')||'';
  if(!fileId.test(canary)||canary===candidate||canary===pin)return unavailable;
  const sample='Mnemosyne managed backup synthetic verification v1\n';
  const bytes=new TextEncoder().encode(sample);
  const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
  const verifyPath='/files/'+canary+'?fields=id,mimeType,trashed,driveId,shared,ownedByMe,parents,size,sha256Checksum,appProperties';
  let probe=await api(verifyPath);
  if(probe.status===404){
   const boundary='mnemosyne-alt-'+crypto.randomUUID();
   const data=JSON.stringify({id:canary,name:'Mnemosyne verification (synthetic).txt',parents:[candidate],
    mimeType:'text/plain',appProperties:{mnemosyneProvisioning:marker,mnemosyneSynthetic:'true'}});
   const body=new Blob(['--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+data+'\r\n--'+boundary+
    '\r\nContent-Type: text/plain\r\n\r\n',bytes,'\r\n--'+boundary+'--\r\n']);
   const created=await providerReq('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',{method:'POST',body,headers:{
    Authorization:'Bearer '+token.access_token,'Content-Type':'multipart/related; boundary='+boundary,
   }});
   if(!created.ok&&created.status!==409)return unavailable;
   probe=await api(verifyPath);
  }
  if(!probe.ok)return unavailable;
  const result=await probe.json();
  if(result.id!==canary||result.mimeType!=='text/plain'||result.trashed!==false||result.driveId||
    result.shared!==false||result.ownedByMe!==true||result.parents?.length!==1||result.parents[0]!==candidate||
    String(result.size)!==String(bytes.length)||result.sha256Checksum!==sha256||
    result.appProperties?.mnemosyneProvisioning!==marker||result.appProperties?.mnemosyneSynthetic!=='true')return unavailable;
  return {status:200,result:'verified-private-canary',canarySha256:sha256};
 }catch{return unavailable;}
}
