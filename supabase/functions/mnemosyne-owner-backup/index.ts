// Owner-only pilot. Customer upload authorization must be independently implemented before public rollout.
const CFG="MNEMOSYNE_OWNER_CONFIG";
const API="https://www.googleapis.com/drive/v3",UPLOAD="https://www.googleapis.com/upload/drive/v3/files",FIELDS="id,name,size,sha256Checksum,parents";
const MAX=5*1024**3,CHUNK=4*1024**2;
const enc=new TextEncoder(),dec=new TextDecoder();
const origins=new Set(["https://marcusdhaynes.github.io","https://somniel.com","https://www.somniel.com"]);
const b64=(a:Uint8Array)=>btoa(String.fromCharCode(...a)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
const un64=(s:string)=>Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
const BASE="https://tbrqqjrzknhdnwcpkqro.supabase.co/functions/v1/mnemosyne-owner-backup",CALLBACK=BASE+"/oauth/callback",FRONT="https://marcusdhaynes.github.io/Mnemosyne/owner-setup.html",SCOPE="https://www.googleapis.com/auth/drive.file";
const secret=()=>{const v=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");if(!v)throw Error("Backend key unavailable");return v};
const random=()=>b64(crypto.getRandomValues(new Uint8Array(32)));
async function digest(s:string){return b64(new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(s))))}
async function db(path:string,opts:RequestInit={}){
 const k=secret();const r=await fetch(Deno.env.get("SUPABASE_URL")+"/rest/v1/"+path,{...opts,headers:{apikey:k,Authorization:"Bearer "+k,"Content-Type":"application/json",...opts.headers}});
 if(!r.ok)throw Error("Private authorization storage unavailable");
 if(r.status===204)return null;const text=await r.text();return text?JSON.parse(text):null;
}
const rpc=(name:string,body:any={})=>db("rpc/"+name,{method:"POST",body:JSON.stringify(body)});
async function oauthConfig(){return await rpc("mnemosyne_oauth_config_read")}
async function config(){
 const c=await oauthConfig();
 if(c&&c.device_key&&c.client_id&&c.client_secret&&c.refresh_token&&c.owner_email)return c;
 try{const old=JSON.parse(Deno.env.get(CFG)||"null");if(old&&old.device_key&&old.client_id&&old.client_secret&&old.refresh_token&&old.owner_email)return old}catch{}
 return null;
}
const stateKey=()=>({device_key:"mnemosyne-oauth-state-v1",refresh_token:secret()});
async function oauth(req:Request,url:URL,out:(v:any,status?:number)=>Response){
 const route=url.pathname.split("/oauth/")[1];
 let front=FRONT;const redir=(status:string)=>new Response(null,{status:303,headers:{Location:front+"#"+status,"Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});
 if(route==="callback"&&req.method==="GET"){
  try{
   const s=await unseal(stateKey(),url.searchParams.get("state")||"");try{const u=new URL(typeof s.front==="string"?s.front:"");if(origins.has(u.origin)&&u.pathname.endsWith("/owner-setup.html"))front=u.origin+u.pathname}catch{}
   if(s.purpose!=="owner-oauth"||!s.claim||!s.verifier||!s.revision||url.searchParams.has("error"))return redir("authorization-cancelled");
   const c=await oauthConfig();
   if(!c||c.revision!==s.revision)return redir("authorization-expired");
   const code=url.searchParams.get("code");if(!code)return redir("authorization-cancelled");
   const r=await fetch("https://oauth2.googleapis.com/token",{method:"POST",body:new URLSearchParams({client_id:c.client_id,client_secret:c.client_secret,code,code_verifier:s.verifier,redirect_uri:CALLBACK,grant_type:"authorization_code"})});
   if(!r.ok)return redir("authorization-failed");
   const t=await r.json();if(!t.access_token||!String(t.scope||"").split(" ").includes(SCOPE))return redir("scope-required");
   const about=await fetch(API+"/about?fields=user(permissionId,emailAddress)",{headers:{Authorization:"Bearer "+t.access_token}});
   if(!about.ok)return redir("drive-api-unavailable");
   const u=(await about.json()).user;
   if(!u?.permissionId||String(u.emailAddress).toLowerCase()!==c.owner_email.toLowerCase()||(c.owner_id&&c.owner_id!==u.permissionId))return redir("wrong-google-account");
   let refresh=c.refresh_token;
   // Do not rotate an existing working offline token just because a new device signs in.
   if(refresh){try{await google(c)}catch{refresh=null}}
   if(!refresh){refresh=t.refresh_token;if(!refresh)return redir("offline-access-required");await google({...c,refresh_token:refresh});if(!await rpc("mnemosyne_oauth_config_refresh",{p_revision:c.revision,p_token:refresh,p_owner:u.permissionId}))return redir("authorization-expired")}
   // An opaque browser-generated claim proves possession of the original browser session.
   const expires=new Date(Date.now()+5*60*1000).toISOString();
   await db("mnemosyne_oauth_claims?expires_at=lt."+encodeURIComponent(new Date().toISOString()),{method:"DELETE"});
   await db("mnemosyne_oauth_claims",{method:"POST",body:JSON.stringify({claim_hash:s.claim,revision:c.revision,owner_id:u.permissionId,expires_at:expires})});
   return redir("authorized");
  }catch{return redir("authorization-failed")}
 }
 if(route==="status"&&req.method==="GET"){const c=await oauthConfig();return out({clientConfigured:!!c,storageAuthorized:!!c?.refresh_token,folderConfigured:!!(await configuredRoot()),redirectUri:CALLBACK})}
 if(req.method!=="POST")return out({error:"Method not allowed"},405);
 // Only explicit requests from the application; authorization code callbacks are the sole exception.
 if(!origins.has(req.headers.get("origin")||""))return out({error:"Origin not allowed"},403);
 const reader=req.body?.getReader();if(!reader)return out({error:"Missing request"},400);
 const parts:Uint8Array[]=[];let size=0;for(;;){const p=await reader.read();if(p.done)break;size+=p.value.length;if(size>12000){await reader.cancel();return out({error:"Request too large"},413)}parts.push(p.value)}
 const bytes=new Uint8Array(size);let offset=0;for(const p of parts){bytes.set(p,offset);offset+=p.length}
 let j:any;try{j=JSON.parse(dec.decode(bytes))}catch{return out({error:"Invalid request"},400)}
 if(route==="configure"){
  if(typeof j.bootstrap!=="string"||!(/^[a-f0-9]{64}$/.test(j.bootstrap))||typeof j.client_id!=="string"||!(/^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$/.test(j.client_id))||j.client_id.length>256||typeof j.client_secret!=="string"||j.client_secret.length<8||j.client_secret.length>512||typeof j.owner_email!=="string"||j.owner_email.length>254||!(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(j.owner_email)))return out({error:"Valid one-time setup code, Web OAuth credentials and owner email required"},400);
  const c={client_id:j.client_id,client_secret:j.client_secret,owner_email:j.owner_email.toLowerCase().trim(),revision:random(),device_key:random()};
  // Bootstrap token is single use; a configured storage account cannot be overwritten.
  const ok=await rpc("mnemosyne_oauth_config_bootstrap",{p_hash:await digest(j.bootstrap),p_config:c});
  return ok?out({configured:true}):out({error:"Setup code invalid, expired, or already used"},403);
 }
 if(route==="start"){
  if(typeof j.claim!=="string"||!(/^[A-Za-z0-9_-]{43}$/.test(j.claim)))return out({error:"Invalid browser authorization challenge"},400);
  const c=await oauthConfig();if(!c)return out({error:"Storage administrator must configure Google OAuth first"},503);
  let front=FRONT;try{const u=new URL(typeof j.return_to==="string"?j.return_to:"");if(origins.has(u.origin)&&u.pathname.endsWith("/owner-setup.html"))front=u.origin+u.pathname}catch{}
  const verifier=random(),state=await seal(stateKey(),{purpose:"owner-oauth",claim:j.claim,verifier,revision:c.revision,front,expires:Date.now()+10*60*1000});
  const params=new URLSearchParams({client_id:c.client_id,redirect_uri:CALLBACK,response_type:"code",scope:SCOPE,access_type:"offline",prompt:c.refresh_token?"select_account":"consent select_account",state,code_challenge:await digest(verifier),code_challenge_method:"S256"});
  return out({url:"https://accounts.google.com/o/oauth2/v2/auth?"+params});
 }
 if(route==="claim"){
  if(typeof j.proof!=="string"||!(/^[A-Za-z0-9_-]{43}$/.test(j.proof)))return out({error:"Invalid browser proof"},400);
  const c=await oauthConfig();if(!c?.refresh_token)return out({error:"Storage is not authorized"},409);
  const hash=await digest(j.proof);
  const rows=await db("mnemosyne_oauth_claims?claim_hash=eq."+encodeURIComponent(hash)+"&revision=eq."+encodeURIComponent(c.revision)+"&owner_id=eq."+encodeURIComponent(c.owner_id)+"&expires_at=gt."+encodeURIComponent(new Date().toISOString()),{method:"DELETE",headers:{Prefer:"return=representation"}});
  if(!Array.isArray(rows)||rows.length!==1)return out({error:"Authorization expired or already claimed"},403);
  return out({deviceKey:c.device_key,account:c.owner_id});
 }
 return out({error:"Not found"},404);
}
async function equal(a:string,b:string){const [x,y]=await Promise.all([a,b].map(v=>crypto.subtle.digest("SHA-256",enc.encode(v))));let d=0;const p=new Uint8Array(x),q=new Uint8Array(y);for(let i=0;i<p.length;i++)d|=p[i]^q[i];return d===0}
let cached:{identity:string;token:string;expires:number;owner:string}|null=null;
async function google(c:any){
 const identity=b64(new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(c.refresh_token+"|"+c.owner_email+"|"+c.client_id))));
 if(cached?.identity===identity&&cached.expires>Date.now()+60000)return cached;
 const r=await fetch("https://oauth2.googleapis.com/token",{method:"POST",body:new URLSearchParams({client_id:c.client_id,client_secret:c.client_secret,refresh_token:c.refresh_token,grant_type:"refresh_token"})});
 if(!r.ok)throw Error("Storage administrator reauthorization required");
 const j=await r.json();if(!j.access_token||(j.scope&&!String(j.scope).split(" ").includes(SCOPE)))throw Error("Drive file scope not granted");
 const a=await fetch(API+"/about?fields=user(permissionId,emailAddress)",{headers:{Authorization:"Bearer "+j.access_token}});
 if(!a.ok)throw Error("Drive account verification failed");
 const u=(await a.json()).user;if(!u?.permissionId||String(u.emailAddress).toLowerCase()!==String(c.owner_email).toLowerCase())throw Error("Storage account does not match designated owner");
 cached={identity,token:j.access_token,expires:Date.now()+Number(j.expires_in||3600)*1000,owner:u.permissionId};return cached;
}
async function call(token:string,path:string,opts:RequestInit={}){
 const url=new URL(API+path);if(url.pathname.startsWith("/drive/v3/files"))url.searchParams.set("supportsAllDrives","true");
 const r=await fetch(url,{...opts,headers:{Authorization:"Bearer "+token,"Content-Type":"application/json",...opts.headers}});
 if(!r.ok)throw Error("Drive API failed ("+r.status+")");return r.json();
}
const escape=(s:string)=>s.replace(/\\/g,"\\\\").replace(/'/g,"\\'");
const query=(q:string,fields:string)=>"/files?"+new URLSearchParams({q,fields:"files("+fields+"),nextPageToken",pageSize:"100",includeItemsFromAllDrives:"true"});
async function configuredRoot(){
 const saved=await rpc("mnemosyne_owner_drive_root_read");
 return typeof saved==="string"&&/^[A-Za-z0-9_-]{10,200}$/.test(saved)?saved:null;
}
async function pinnedRoot(token:string){
 const root=await configuredRoot();
 if(!root)throw Error("Storage administrator must select the existing Drive folder");
 let f;try{f=await call(token,"/files/"+encodeURIComponent(root)+"?fields=id,mimeType,trashed,capabilities(canAddChildren)")}catch{throw Error("Storage administrator must grant Mnemosyne access to the existing Drive folder")}
 if(f.id!==root||f.mimeType!=="application/vnd.google-apps.folder"||f.trashed!==false||f.capabilities?.canAddChildren!==true)throw Error("Storage administrator must grant Mnemosyne write access to the existing Drive folder");
 return root;
}
async function folder(token:string,name:string,marker:string,parent:string){
 const q="trashed=false and mimeType='application/vnd.google-apps.folder' and appProperties has { key='mnemosyneOwnerFolder' and value='"+escape(marker)+"' } and '"+escape(parent)+"' in parents";
 const j=await call(token,query(q,"id,name"));if(j.nextPageToken||j.files?.length>1)throw Error("Duplicate backup folder requires administrator review");
 if(j.files?.length===1)return j.files[0].id;
 const f=await call(token,"/files?fields=id",{method:"POST",body:JSON.stringify({name,mimeType:"application/vnd.google-apps.folder",parents:[parent],appProperties:{mnemosyneOwnerFolder:marker}})});if(!f.id)throw Error("Folder creation failed");return f.id;
}
function receipt(f:any,s:any){if(!/^[A-Za-z0-9_-]+$/.test(f?.id||"")||String(f.size)!==String(s.size)||String(f.sha256Checksum||"").toLowerCase()!==s.id||!Array.isArray(f.parents)||f.parents.length!==1||f.parents[0]!==s.parent)throw Error("Drive integrity or backup folder verification failed");return {driveId:f.id,verifiedAt:Date.now(),link:"https://drive.google.com/open?id="+encodeURIComponent(f.id)}}
async function key(c:any){return crypto.subtle.importKey("raw",await crypto.subtle.digest("SHA-256",enc.encode("mnemosyne-session-v1:"+c.refresh_token+":"+c.device_key)),{name:"AES-GCM"},false,["encrypt","decrypt"])}
async function seal(c:any,s:any){const iv=crypto.getRandomValues(new Uint8Array(12));const data=new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv},await key(c),enc.encode(JSON.stringify(s))));return b64(new Uint8Array([...iv,...data]))}
async function unseal(c:any,opaque:string){if(!opaque||opaque.length>12000)throw Error("Invalid upload session");const v=un64(opaque);const s=JSON.parse(dec.decode(await crypto.subtle.decrypt({name:"AES-GCM",iv:v.slice(0,12)},await key(c),v.slice(12))));if(s.expires<Date.now())throw Error("Upload session expired");return s}
function trusted(v:string){const u=new URL(v);if(u.protocol!=="https:"||u.hostname!=="www.googleapis.com"||!u.pathname.startsWith("/upload/drive/"))throw Error("Invalid Drive session");return u.href}
Deno.serve(async(req:Request)=>{
 const origin=req.headers.get("origin")||"";const cors:Record<string,string>={"Access-Control-Allow-Methods":"GET, POST, PUT, OPTIONS","Access-Control-Allow-Headers":"authorization,content-type,x-upload-session,x-upload-offset,x-upload-length","Cache-Control":"no-store","Vary":"Origin"};
 if(origins.has(origin))cors["Access-Control-Allow-Origin"]=origin;
 const out=(v:any,status=200)=>new Response(JSON.stringify(v),{status,headers:{...cors,"Content-Type":"application/json"}});
 if(origin&&!origins.has(origin))return out({error:"Origin not allowed"},403);
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
 const url=new URL(req.url);
 if(url.pathname.includes("/oauth/")){try{return await oauth(req,url,out)}catch{return out({error:"Private authorization service unavailable"},503)}}
 let c;try{c=await config()}catch{return out({error:"Private authorization service unavailable"},503)}
 if(req.method==="GET")return out({configured:!!c,mode:"owner-pilot"});
 if(!c)return out({error:"Storage administrator authorization is not configured"},503);
 // Promptless provisioning: a fresh install presses Backup and the app itself
 // obtains a per-install, revocable key. Only the key hash is stored.
 if(req.method==="POST"&&url.pathname.endsWith("/provision")){
  try{
   if(Number(req.headers.get("content-length")||0)>16000)return out({error:"Request too large"},413);
   const raw=await req.text();if(raw.length>16000)return out({error:"Request too large"},413);
   const j=JSON.parse(raw);
   if(typeof j.installId!=="string"||!(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(j.installId)))return out({error:"Invalid install id"},400);
   const label=typeof j.label==="string"?j.label.replace(/[^a-zA-Z0-9 ._-]/g,"").slice(0,50):"Device";
   const active=await db("mnemosyne_device_keys?revoked=eq.false&select=id");
   if(Array.isArray(active)&&active.length>=100)return out({error:"Device limit reached"},429);
   const g=await google(c);
   await db("mnemosyne_device_keys?install_id=eq."+encodeURIComponent(j.installId),{method:"PATCH",headers:{Prefer:"return=minimal"},body:JSON.stringify({revoked:true})});
   const deviceKey=random();
   await db("mnemosyne_device_keys",{method:"POST",headers:{Prefer:"return=minimal"},body:JSON.stringify({install_id:j.installId,key_hash:await digest(deviceKey),label})});
   return out({deviceKey,account:g.owner});
  }catch{return out({error:"Automatic backup setup unavailable"},502)}
 }
 let installId:string|null=null;
 if(!(await equal(req.headers.get("authorization")||"","Bearer "+c.device_key))){
  const presented=(req.headers.get("authorization")||"").replace(/^Bearer /,"");
  let rows:any=null;try{rows=await db("mnemosyne_device_keys?key_hash=eq."+encodeURIComponent(await digest(presented))+"&revoked=eq.false&select=install_id")}catch{}
  if(Array.isArray(rows)&&rows.length===1&&typeof rows[0].install_id==="string")installId=rows[0].install_id;
  else return out({error:"Owner device authorization required"},401);
 }
 try{
  const g=await google(c);
  if(req.method==="POST"){
   if(Number(req.headers.get("content-length")||0)>16000)return out({error:"Request too large"},413);
   const raw=await req.text();if(raw.length>16000)return out({error:"Request too large"},413);
   const j=JSON.parse(raw);
   if(j.action==="status"){await pinnedRoot(g.token);return out({connected:true,account:g.owner});}
   if(j.action!=="begin"||!(/^[a-f0-9]{64}$/.test(j.id||""))||!Number.isSafeInteger(j.size)||j.size<1||j.size>MAX||typeof j.name!=="string"||j.name.length>255||/[/\\\x00-\x1f]/.test(j.name)||!(/\.(jpe?g|png|gif|webp|bmp|avif|heic|heif|tiff?|dng|cr[23]|nef|arw|raf|orf|rw2|jxl|j2k|jp2|jpf|jpx|psd|psb|exr|hdr|ico|cur|svgz?|eps|tga|pcx|p[nbgp]m|pam|wbmp|dds|ktx2?|qoi|jfif|jpe|sr2|srf|nrw|pef|rwl|3fr|iiq|mos|mef|mrw|x3f|erf|kdc|dcr|raw|mp4|webm|mov|m4v|mkv|avi|3gp|mpeg|mpg|mts|m2ts|wmv|mp3|m4a|aac|wav|flac|ogg|opus|oga|wma|aiff?|amr|caf|m4b|mid|midi|3ga|alac|ac3|eac3|mka)$/i.test(j.name)))return out({error:"Invalid media request"},400);
   const marker="owner-v1";
   const root=await pinnedRoot(g.token);
   const device=installId||(typeof j.device==="string"&&/^[a-f0-9-]{36}$/.test(j.device)?j.device:"owner");
   const date=typeof j.batch==="string"&&/^\d{12}(\d{2})?$/.test(j.batch)?j.batch:new Date().toISOString().replace(/\D/g,"").slice(0,14);
   const label=typeof j.deviceLabel==="string"?j.deviceLabel.replace(/[^a-zA-Z0-9 ._-]/g,"").slice(0,50):"Device";
   // Destination: the Mnemosyne root folder / that user / that import (YYYYMMDDHHMMSS).
   const userName=(label||"Device")+(device!=="owner"?" "+device.slice(0,8):"");
   const d=await folder(g.token,userName,marker+":"+device,root);
   const dest=await folder(g.token,date,marker+":"+device+":"+date,d);
   const prev=await call(g.token,query("trashed=false and '"+escape(dest)+"' in parents and appProperties has { key='mnemosyneOwnerMedia' and value='"+marker+":"+j.id+"' }",FIELDS));
   if(prev.files?.length){for(const f of prev.files){try{return out({receipt:receipt(f,{...j,parent:dest})})}catch{}}throw Error("Existing remote media has an invalid checksum or backup folder")}
   const r=await fetch(UPLOAD+"?"+new URLSearchParams({uploadType:"resumable",fields:FIELDS,supportsAllDrives:"true"}),{method:"POST",headers:{Authorization:"Bearer "+g.token,"Content-Type":"application/json","X-Upload-Content-Type":"application/octet-stream","X-Upload-Content-Length":String(j.size)},body:JSON.stringify({name:j.name,parents:[dest],appProperties:{mnemosyneOwnerMedia:marker+":"+j.id}})});
   if(!r.ok)throw Error("Drive upload initialization failed ("+r.status+")");
   const url=trusted(r.headers.get("location")||"");
   return out({session:await seal(c,{url,id:j.id,size:j.size,owner:g.owner,root,parent:dest,expires:Date.now()+24*3600000}),chunk:CHUNK});
  }
  if(req.method==="PUT"){
   const s=await unseal(c,req.headers.get("x-upload-session")||"");if(s.owner!==g.owner)return out({error:"Storage owner changed"},403);
   if(s.root!==await pinnedRoot(g.token)||!s.parent)return out({error:"Storage folder changed; restart this backup"},403);
   const off=Number(req.headers.get("x-upload-offset")),len=Number(req.headers.get("x-upload-length"));
   if(!Number.isSafeInteger(off)||off<0||off>=s.size||off%(256*1024)!==0||!Number.isSafeInteger(len)||len<1||len>CHUNK||off+len>s.size||(off+len<s.size&&len%(256*1024)!==0))return out({error:"Invalid upload chunk"},400);
   const reader=req.body?.getReader();if(!reader)return out({error:"Missing chunk"},400);const bytes=new Uint8Array(len);let received=0;while(true){const part=await reader.read();if(part.done)break;if(received+part.value.byteLength>len){await reader.cancel();return out({error:"Chunk length mismatch"},400)}bytes.set(part.value,received);received+=part.value.byteLength}if(received!==len)return out({error:"Chunk length mismatch"},400);
   const r=await fetch(trusted(s.url),{method:"PUT",headers:{Authorization:"Bearer "+g.token,"Content-Type":"application/octet-stream","Content-Range":"bytes "+off+"-"+(off+len-1)+"/"+s.size},body:bytes,redirect:"manual"});
   if(r.status===308){const m=/^bytes=0-(\d+)$/.exec(r.headers.get("range")||"");const next=m?Number(m[1])+1:0;if(next<=off||next>=s.size)throw Error("Invalid Drive upload offset");return out({next})}
   if(!r.ok)throw Error("Drive upload failed ("+r.status+")");
   let f=await r.json();if(f.id&&!f.sha256Checksum)f=await call(g.token,"/files/"+encodeURIComponent(f.id)+"?fields="+encodeURIComponent(FIELDS));
   return out({receipt:receipt(f,s)});
  }
  return out({error:"Method not allowed"},405);
 }catch(e){const msg=e instanceof Error?e.message:"Storage operation failed";const safe=/^(Storage administrator|Drive |Storage account|Duplicate backup|Folder creation|Existing remote|Invalid Drive|Upload session)/.test(msg)?msg:"Storage operation failed";return out({error:safe},502)}
});
