// Shared between the inert production entrypoint and isolated proof bundle.
export function createManagedHandler({env,fetcher}:{env:(key:string)=>string|undefined;fetcher:typeof fetch}){
// Branch-only implementation. Explicit deployment flag is deliberately absent in production.
const DRIVE="https://www.googleapis.com/drive/v3", SCOPE="https://www.googleapis.com/auth/drive.file";
const origins=new Set(["https://marcusdhaynes.github.io"]);
const max=8*1024**2, maxFile=5*1024**3, chunkBytes=4*1024**2, hex=/^[a-f0-9]{64}$/, id=/^[A-Za-z0-9_-]{10,200}$/;
const enc=new TextEncoder();
const hash=async (v:Uint8Array)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',v)),x=>x.toString(16).padStart(2,'0')).join('');
const request=(u:string,init:RequestInit={})=>fetcher(u,{...init,redirect:'error',signal:AbortSignal.timeout(25000)});
function bearer(req:Request){return /^Bearer ([a-f0-9]{64})$/.exec(req.headers.get('Authorization')||'')?.[1]||'';}
async function db(path:string,init:RequestInit={}){
 const base=env('SUPABASE_URL'), k=env('SUPABASE_SERVICE_ROLE_KEY');
 if(!base||!k)throw Error('config');
 const r=await request(base+'/rest/v1/'+path,{...init,headers:{apikey:k,Authorization:'Bearer '+k,'Content-Type':'application/json',...init.headers}});
 if(!r.ok)throw Error('storage');
 return r.status===204?null:await r.json();
}
const rpc=(name:string,value:unknown={})=>db('rpc/'+name,{method:'POST',body:JSON.stringify(value)});
async function drive(token:string,path:string,init:RequestInit={}){
 return request(DRIVE+path,{...init,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...init.headers}});
}
let providerToken:{id:string; token:string; expiry:number}|null=null;
async function provider(){
 const [config,root]=await Promise.all([rpc('mnemosyne_oauth_config_read'),rpc('mnemosyne_managed_vault_root_read_v1')]);
 if(!config?.client_id||!config.client_secret||!config.refresh_token||!config.owner_id||!config.owner_email||typeof root!=='string'||!id.test(root))throw Error('configure');
 const identity=await hash(enc.encode(config.client_id+'|'+config.owner_id+'|'+config.refresh_token));
 let token=providerToken?.id===identity&&providerToken.expiry>Date.now()?providerToken.token:null;
 if(!token){
 const refresh=await request('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({
  client_id:config.client_id,client_secret:config.client_secret,refresh_token:config.refresh_token,grant_type:'refresh_token'
 })});
 if(!refresh.ok)throw Error('provider');
 const g=await refresh.json();
 const scopes=String(g.scope||'').split(/\s+/);
 if(!g.access_token||!scopes.includes(SCOPE)||scopes.some((v:string)=>v.startsWith('https://www.googleapis.com/auth/drive')&&v!==SCOPE))throw Error('scope');
 token=String(g.access_token);
 providerToken={id:identity,token,expiry:Date.now()+Math.min(120,Math.max(0,Number(g.expires_in||0)-30))*1000};
 }
 const checks=await Promise.all([
  drive(token,'/about?fields=user(permissionId,emailAddress)'),
  drive(token,'/files/'+encodeURIComponent(root)+'?fields=id,trashed,mimeType,driveId,shared,ownedByMe,owners(permissionId,emailAddress),capabilities(canAddChildren),appProperties')
 ]);
 if(!checks.every(r=>r.ok))throw Error('grant');
 const [account,parent]=await Promise.all(checks.map(r=>r.json()));
 if(account.user?.permissionId!==config.owner_id||String(account.user.emailAddress).toLowerCase()!==String(config.owner_email).toLowerCase()
    ||parent.id!==root||parent.trashed!==false||parent.mimeType!=='application/vnd.google-apps.folder'||parent.capabilities?.canAddChildren!==true
    ||parent.driveId||parent.shared!==false||parent.ownedByMe!==true||parent.owners?.length!==1
    ||parent.owners[0].permissionId!==config.owner_id
    ||String(parent.owners[0].emailAddress).toLowerCase()!==String(config.owner_email).toLowerCase()
    ||parent.appProperties?.mnemosyneProvisioning!=='mnemosyne-approved-alternate-v1')throw Error('grant');
 return {token,root};
}
async function generated(token:string){
 const r=await drive(token,'/files/generateIds?count=1&space=drive&type=files');
 if(!r.ok)throw Error('provider');
 const value=(await r.json()).ids?.[0];
 if(!id.test(value||''))throw Error('provider ID');
 return value as string;
}
const one=async(path:string)=>{const rows=await db(path);if(!Array.isArray(rows)||rows.length!==1)throw Error('binding');return rows[0];};
async function ensureId(table:string,filter:string,column:string,token:string,known?:string){
 if(id.test(known||''))return known!;
 const proposed=await generated(token);
 await db(table+'?'+filter+'&'+column+'=is.null',{method:'PATCH',body:JSON.stringify({[column]:proposed})});
 const row=await one(table+'?'+filter+'&select='+column);
 if(!id.test(row[column]||''))throw Error('binding');
 return row[column] as string;
}
async function mkdir(token:string,root:string,owner:string){
 const selector='id=eq.'+owner;
 const existing=await one('mn_managed_devices_v1?'+selector+'&select=folder_id');
 const folder=await ensureId('mn_managed_devices_v1',selector,'folder_id',token,existing.folder_id);
 const path='/files/'+folder+'?fields=id,mimeType,trashed,parents,appProperties,capabilities(canAddChildren)';
 let verification=await drive(token,path);
 if(verification.status===404){
 const creation=await drive(token,'/files?fields=id',{method:'POST',body:JSON.stringify({
  id:folder,name:'Mnemosyne installation '+owner,mimeType:'application/vnd.google-apps.folder',parents:[root],
  appProperties:{mnemosyneManagedInstallation:owner}
 })});
 if(!creation.ok&&creation.status!==409)throw Error('folder');
 verification=await drive(token,path);
 }
 if(!verification.ok)throw Error('folder');
 const entry=await verification.json();
 if(entry.id!==folder||entry.mimeType!=='application/vnd.google-apps.folder'||entry.trashed!==false||
    !Array.isArray(entry.parents)||entry.parents.length!==1||entry.parents[0]!==root||
    entry.appProperties?.mnemosyneManagedInstallation!==owner||entry.capabilities?.canAddChildren!==true)throw Error('folder');
 return folder;
}
async function stream(req:Request,size:number){
 const reader=req.body?.getReader();
 if(!reader)throw Error('body');
 const data=new Uint8Array(size);
 let offset=0;
 try{
  for(;;){
   const {done,value}=await reader.read();
   if(done)break;
   if(!value||offset+value.byteLength>size)throw Error('size');
   data.set(value,offset);offset+=value.byteLength;
  }
  if(size!==offset)throw Error('size');
  return data;
 }finally{await reader.cancel().catch(()=>{});}
}
const bust=(a:Uint8Array)=>btoa(String.fromCharCode(...a));
function decode(a:string){return Uint8Array.from(atob(a),x=>x.charCodeAt(0));}
async function sessionKey(){
 const proof=env('SUPABASE_SERVICE_ROLE_KEY');
 if(!proof)throw Error('config');
 return crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',enc.encode('mnemosyne-managed-session-v1|'+proof)),'AES-GCM',false,['encrypt','decrypt']);
}
function validSession(candidate:string){
 const u=new URL(candidate);
 if(u.protocol!=='https:'||u.hostname!=='www.googleapis.com'||!u.pathname.startsWith('/upload/drive/v3/files')||
    u.username||u.password||u.port||!u.searchParams.has('upload_id')||candidate.length>2500)throw Error('session endpoint');
 return u.toString();
}
async function sealSession(url:string,binding:string){
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const value=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(binding)},await sessionKey(),enc.encode(validSession(url)));
 return bust(iv)+'.'+bust(new Uint8Array(value));
}
async function unsealSession(value:string,binding:string){
 const [iv,cipher]=value.split('.');
 const url=await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(iv),additionalData:enc.encode(binding)},await sessionKey(),decode(cipher));
 return validSession(new TextDecoder().decode(url));
}
function acknowledged(range:string|null,size:number){
 if(range===null)return 0;
 const match=/^bytes=0-([0-9]{1,12})$/.exec(range);
 if(!match)throw Error('untrusted upload progress');
 const offset=Number(match[1])+1;
 if(offset<1||offset>=size||offset%262144!==0)throw Error('untrusted upload progress');
 return offset;
}
async function verifyReceipt(token:string,file:string,folder:string,job:any,asset:string,size:number,filter:string){
 const checked=await drive(token,'/files/'+file+'?fields=id,trashed,size,sha256Checksum,parents,appProperties');
 if(checked.status===404)return null;
 if(!checked.ok)throw Error('receipt');
 const f=await checked.json();
 if(f.id!==file||f.trashed!==false||Number(f.size)!==size||f.sha256Checksum!==asset||f.parents?.length!==1||f.parents[0]!==folder||
    f.appProperties?.mnemosyneManagedInstallation!==job.owner||f.appProperties?.mnemosyneManagedAsset!==asset)throw Error('receipt');
 await db('mn_managed_jobs_v1?'+filter,{method:'PATCH',body:JSON.stringify({verified:true,session_sealed:null})});
 return {receipt:job.receipt,verified:true,sha256:asset,bytes:size};
}
function unhex(hexString:string){return Uint8Array.from(hexString.match(/../g)!,x=>parseInt(x,16));}
async function verifiedIngress(req:Request,route:string,asset:string){
 const signer=env('MNEMOSYNE_MANAGED_INGRESS_HMAC')||'';
 const source=req.headers.get('X-Mnemosyne-Ingress-Source')||'', t=req.headers.get('X-Mnemosyne-Ingress-Time')||'', signature=req.headers.get('X-Mnemosyne-Ingress-Signature')||'';
 if(!hex.test(signer)||!hex.test(source)||!hex.test(signature)||!/^[0-9]{10}$/.test(t)||
    Math.abs(Math.floor(Date.now()/1000)-Number(t))>45)return null;
 const key=await crypto.subtle.importKey('raw',unhex(signer),{name:'HMAC',hash:'SHA-256'},false,['verify']);
 const allowed=await crypto.subtle.verify('HMAC',key,unhex(signature),enc.encode([t,source,route,asset].join('\n')));
 return allowed?source:null;
}
return async (req:Request)=>{
 const origin=req.headers.get('Origin')||'', cors=origins.has(origin)?{'Access-Control-Allow-Origin':origin,'Vary':'Origin'}:{};
 const out=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,'Cache-Control':'no-store','Content-Type':'application/json'}});
 if(req.method==='OPTIONS'&&origins.has(origin))return new Response(null,{status:204,headers:{...cors,'Access-Control-Allow-Methods':'POST,OPTIONS','Access-Control-Allow-Headers':'Authorization,Content-Type,X-Mnemosyne-Asset,X-Mnemosyne-Size,X-Mnemosyne-Offset,X-Mnemosyne-Chunk'}});
 const route=new URL(req.url).pathname.split('/').pop();
 if(route==='health'){
  const configured=env('MNEMOSYNE_MANAGED_HEALTH_SECRET');
  if(req.method!=='POST'||!configured||!hex.test(configured)||bearer(req)!==configured)return out({error:'Unavailable'},404);
  try{await provider();return out({folderMetadataAllowsChildren:true,uploadVerified:false});}
  catch{return out({folderMetadataAllowsChildren:false,uploadVerified:false},503);}
 }
 if(!['upload','start','chunk'].includes(route||'')||req.method!=='POST'||(origin&&!origins.has(origin)))return out({error:'Unavailable'},404);
 if(env('MNEMOSYNE_MANAGED_ENABLED')!=='true')return out({error:'Managed backup not ready'},503);
 const secret=bearer(req),asset=req.headers.get('X-Mnemosyne-Asset')||'',raw=req.headers.get('X-Mnemosyne-Size')||'',size=Number(raw);
 const charge=route==='upload'?size:route==='chunk'?Number(req.headers.get('X-Mnemosyne-Chunk')):0;
 const offset=route==='chunk'?Number(req.headers.get('X-Mnemosyne-Offset')):0;
 if(!hex.test(secret)||!hex.test(asset)||!/^[1-9][0-9]{0,10}$/.test(raw)||!Number.isSafeInteger(size)||size>maxFile||
    (route==='upload'&&size>max)||(route==='chunk'&&(!Number.isSafeInteger(offset)||offset<0||offset>=size||offset%262144!==0||
       !Number.isSafeInteger(charge)||charge!==Math.min(chunkBytes,size-offset)))||
    (route!=='start'&&req.headers.get('Content-Type')!=='application/octet-stream'))return out({error:'Invalid backup request'},400);
 try{
  const source=await verifiedIngress(req,route!,asset);
  if(!source)return out({error:'Backup ingress unavailable'},503);
  const job=await rpc('mn_managed_admit_v1',{p_hash:await hash(enc.encode(secret)),p_source:source,p_asset:asset,p_size:size,p_charge:charge});
  if(!job)return out({error:'Backup allocation limit reached'},429);
  if(!/^[a-f0-9-]{36}$/.test(job.owner)||!(/^[a-f0-9-]{36}$/.test(job.receipt)))throw Error('binding');
  const body=route==='start'?null:await stream(req,charge);
  if(route==='upload'&&(!body||await hash(body)!==asset))return out({error:'Backup content mismatch'},400);
  const {token,root}=await provider(); // reverify exact owner/root permission; no public data or token
  const folder=await mkdir(token,root,job.owner);
  const filter='owner=eq.'+job.owner+'&asset=eq.'+asset;
  const file=await ensureId('mn_managed_jobs_v1',filter,'object_id',token,job.object_id);
  const metadata={id:file,name:asset+'.mnemosyne',parents:[folder],mimeType:'application/octet-stream',
    appProperties:{mnemosyneManagedInstallation:job.owner,mnemosyneManagedAsset:asset}};
  if(route==='start'||job.verified){
   const previous=await verifyReceipt(token,file,folder,job,asset,size,filter);
   if(previous)return out(previous);
   if(job.verified)throw Error('verified object missing');
  }
  if(route==='upload'){
   const boundary='mnemosyne-'+crypto.randomUUID();
   const multipart=new Blob(['--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify(metadata)+'\r\n--'+boundary+'\r\nContent-Type: application/octet-stream\r\n\r\n',body!,'\r\n--'+boundary+'--\r\n']);
   const uploaded=await request('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',{
    method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'multipart/related; boundary='+boundary},body:multipart
   });
   if(!uploaded.ok&&uploaded.status!==409)throw Error('upload');
   const receipt=await verifyReceipt(token,file,folder,job,asset,size,filter);
   if(!receipt)throw Error('receipt');
   return out(receipt);
  }
  let info=job.session as string|null;
  if(!info&&route==='start'){
   const opened=await request('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id',{
    method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','X-Upload-Content-Type':'application/octet-stream','X-Upload-Content-Length':String(size)},body:JSON.stringify(metadata)
   });
   if(!opened.ok)throw Error('session creation');
   const packed=await sealSession(opened.headers.get('Location')||'',file);
   await db('mn_managed_jobs_v1?'+filter+'&session_sealed=is.null',{method:'PATCH',body:JSON.stringify({session_sealed:packed})});
   info=(await one('mn_managed_jobs_v1?'+filter+'&select=session_sealed')).session_sealed;
  }
  if(!info)return out({error:'Resume required'},409);
  const session=await unsealSession(info,file);
  // 308 is Google Drive's resume response, not a redirect to follow.
  const result=await fetcher(session,{method:'PUT',redirect:'manual',signal:AbortSignal.timeout(25000),
   headers:{Authorization:'Bearer '+token,'Content-Type':'application/octet-stream',
    'Content-Range':route==='start'?'bytes */'+size:'bytes '+offset+'-'+(offset+charge-1)+'/'+size},
   body:body??new Uint8Array(0)});
  if(result.status===308)return out({offset:acknowledged(result.headers.get('Range'),size),chunkBytes});
  if(result.ok||result.status===409){
   const receipt=await verifyReceipt(token,file,folder,job,asset,size,filter);
   if(receipt)return out(receipt);
  }
  if(result.status===404||result.status===410){
   // Remove only this exact obsolete session; a concurrently re-opened one remains.
   await db('mn_managed_jobs_v1?'+filter+'&session_sealed=eq.'+encodeURIComponent(info),{method:'PATCH',body:JSON.stringify({session_sealed:null})});
  }
  return out({error:'Resume required'},409);
 }catch{return out({error:'Managed backup waiting; originals stay on this device'},503);}
};
}
