// Branch-only implementation. Explicit deployment flag is deliberately absent in production.
const DRIVE="https://www.googleapis.com/drive/v3", SCOPE="https://www.googleapis.com/auth/drive.file";
const origins=new Set(["https://marcusdhaynes.github.io"]);
const max=8*1024**2, hex=/^[a-f0-9]{64}$/, id=/^[A-Za-z0-9_-]{10,200}$/;
const enc=new TextEncoder();
const hash=async (v:Uint8Array)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',v)),x=>x.toString(16).padStart(2,'0')).join('');
const request=(u:string,init:RequestInit={})=>fetch(u,{...init,redirect:'error',signal:AbortSignal.timeout(25000)});
function bearer(req:Request){return /^Bearer ([a-f0-9]{64})$/.exec(req.headers.get('Authorization')||'')?.[1]||'';}
async function db(path:string,init:RequestInit={}){
 const base=Deno.env.get('SUPABASE_URL'), k=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
 if(!base||!k)throw Error('config');
 const r=await request(base+'/rest/v1/'+path,{...init,headers:{apikey:k,Authorization:'Bearer '+k,'Content-Type':'application/json',...init.headers}});
 if(!r.ok)throw Error('storage');
 return r.status===204?null:await r.json();
}
const rpc=(name:string,value:unknown={})=>db('rpc/'+name,{method:'POST',body:JSON.stringify(value)});
async function drive(token:string,path:string,init:RequestInit={}){
 return request(DRIVE+path,{...init,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...init.headers}});
}
async function provider(){
 const [config,root]=await Promise.all([rpc('mnemosyne_oauth_config_read'),rpc('mnemosyne_owner_drive_root_read')]);
 if(!config?.client_id||!config.client_secret||!config.refresh_token||!config.owner_id||!config.owner_email||typeof root!=='string'||!id.test(root))throw Error('configure');
 const refresh=await request('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({
  client_id:config.client_id,client_secret:config.client_secret,refresh_token:config.refresh_token,grant_type:'refresh_token'
 })});
 if(!refresh.ok)throw Error('provider');
 const g=await refresh.json();
 if(!g.access_token||(g.scope&&!g.scope.split(/\s+/).includes(SCOPE)))throw Error('scope');
 const checks=await Promise.all([
  drive(g.access_token,'/about?fields=user(permissionId,emailAddress)'),
  drive(g.access_token,'/files/'+encodeURIComponent(root)+'?fields=id,trashed,mimeType,capabilities(canAddChildren)')
 ]);
 if(!checks.every(r=>r.ok))throw Error('grant');
 const [account,parent]=await Promise.all(checks.map(r=>r.json()));
 if(account.user?.permissionId!==config.owner_id||String(account.user.emailAddress).toLowerCase()!==String(config.owner_email).toLowerCase()
    ||parent.id!==root||parent.trashed!==false||parent.mimeType!=='application/vnd.google-apps.folder'||parent.capabilities?.canAddChildren!==true)throw Error('grant');
 return {token:g.access_token as string,root};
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
 const folder=await ensureId('mn_managed_devices_v1','id=eq.'+owner,'folder_id',token);
 const creation=await drive(token,'/files?fields=id',{method:'POST',body:JSON.stringify({
  id:folder,name:'Mnemosyne installation '+owner,mimeType:'application/vnd.google-apps.folder',parents:[root],
  appProperties:{mnemosyneManagedInstallation:owner}
 })});
 if(!creation.ok&&creation.status!==409)throw Error('folder');
 const verification=await drive(token,'/files/'+folder+'?fields=id,mimeType,trashed,parents,appProperties,capabilities(canAddChildren)');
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
Deno.serve(async (req)=>{
 const origin=req.headers.get('Origin')||'', cors=origins.has(origin)?{'Access-Control-Allow-Origin':origin,'Vary':'Origin'}:{};
 const out=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,'Cache-Control':'no-store','Content-Type':'application/json'}});
 if(req.method==='OPTIONS'&&origins.has(origin))return new Response(null,{status:204,headers:{...cors,'Access-Control-Allow-Methods':'POST,OPTIONS','Access-Control-Allow-Headers':'Authorization,Content-Type,X-Mnemosyne-Asset,X-Mnemosyne-Size'}});
 const route=new URL(req.url).pathname.split('/').pop();
 if(route==='health'){
  const configured=Deno.env.get('MNEMOSYNE_MANAGED_HEALTH_SECRET');
  if(req.method!=='POST'||!configured||!hex.test(configured)||bearer(req)!==configured)return out({error:'Unavailable'},404);
  try{await provider();return out({folderMetadataAllowsChildren:true,uploadVerified:false});}
  catch{return out({folderMetadataAllowsChildren:false,uploadVerified:false},503);}
 }
 if(route!=='upload'||req.method!=='POST'||(origin&&!origins.has(origin)))return out({error:'Unavailable'},404);
 if(Deno.env.get('MNEMOSYNE_MANAGED_ENABLED')!=='true')return out({error:'Managed backup not ready'},503);
 const secret=bearer(req), asset=req.headers.get('X-Mnemosyne-Asset')||'', raw=req.headers.get('X-Mnemosyne-Size')||'', size=Number(raw);
 if(!hex.test(secret)||!hex.test(asset)||!/^[1-9][0-9]{0,7}$/.test(raw)||!Number.isSafeInteger(size)||size>max||req.headers.get('Content-Type')!=='application/octet-stream')return out({error:'Invalid backup request'},400);
 try{
  const job=await rpc('mn_managed_admit_v1',{p_hash:await hash(enc.encode(secret)),p_asset:asset,p_size:size});
  if(!job)return out({error:'Backup allocation limit reached'},429);
  if(!/^[a-f0-9-]{36}$/.test(job.owner)||!(/^[a-f0-9-]{36}$/.test(job.receipt)))throw Error('binding');
  const {token,root}=await provider(); // respect revoked permissions even for old receipts
  const body=await stream(req,size);
  if(await hash(body)!==asset)return out({error:'Backup content mismatch'},400);
  const folder=await mkdir(token,root,job.owner);
  const filter='owner=eq.'+job.owner+'&asset=eq.'+asset;
  const file=await ensureId('mn_managed_jobs_v1',filter,'object_id',token,job.object_id);
  const metadata={id:file,name:asset+'.mnemosyne',parents:[folder],mimeType:'application/octet-stream',
    appProperties:{mnemosyneManagedInstallation:job.owner,mnemosyneManagedAsset:asset}};
  if(!job.verified){
   const boundary='mnemosyne-'+crypto.randomUUID();
   const multipart=new Blob(['--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify(metadata)+'\r\n--'+boundary+'\r\nContent-Type: application/octet-stream\r\n\r\n',body,'\r\n--'+boundary+'--\r\n']);
   const uploaded=await request('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',{
    method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'multipart/related; boundary='+boundary},body:multipart
   });
   if(!uploaded.ok&&uploaded.status!==409)throw Error('upload');
  }
  const checked=await drive(token,'/files/'+file+'?fields=id,trashed,size,sha256Checksum,parents,appProperties');
  if(!checked.ok)throw Error('receipt');
  const f=await checked.json();
  if(f.id!==file||f.trashed!==false||Number(f.size)!==size||f.sha256Checksum!==asset||f.parents?.length!==1||f.parents[0]!==folder||
    f.appProperties?.mnemosyneManagedInstallation!==job.owner||f.appProperties?.mnemosyneManagedAsset!==asset)throw Error('receipt');
  await db('mn_managed_jobs_v1?'+filter,{method:'PATCH',body:JSON.stringify({verified:true})});
  return out({receipt:job.receipt,verified:true,sha256:asset,bytes:size});
 }catch{return out({error:'Managed backup waiting; originals stay on this device'},503);}
});
