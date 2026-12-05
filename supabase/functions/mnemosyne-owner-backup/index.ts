// Owner-only pilot. Customer upload authorization must be independently implemented before public rollout.
const CFG="MNEMOSYNE_OWNER_CONFIG";
const API="https://www.googleapis.com/drive/v3",UPLOAD="https://www.googleapis.com/upload/drive/v3/files",FIELDS="id,name,size,sha256Checksum";
const ROOT="Mnemosyne – Private Storage",MAX=5*1024**3,CHUNK=4*1024**2;
const enc=new TextEncoder(),dec=new TextDecoder();
const origins=new Set(["https://marcusdhaynes.github.io","https://somniel.com","https://www.somniel.com"]);
const b64=(a:Uint8Array)=>btoa(String.fromCharCode(...a)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
const un64=(s:string)=>Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
function config(){try{const c=JSON.parse(Deno.env.get(CFG)||"null");if(c&&typeof c.device_key==="string"&&c.device_key.length>=43&&c.client_id&&c.client_secret&&c.refresh_token&&c.owner_email)return c}catch{}return null}
async function equal(a:string,b:string){const [x,y]=await Promise.all([a,b].map(v=>crypto.subtle.digest("SHA-256",enc.encode(v))));let d=0;const p=new Uint8Array(x),q=new Uint8Array(y);for(let i=0;i<p.length;i++)d|=p[i]^q[i];return d===0}
let cached:{identity:string;token:string;expires:number;owner:string}|null=null;
async function google(c:any){
 const identity=b64(new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(c.refresh_token+"|"+c.owner_email+"|"+c.client_id))));
 if(cached?.identity===identity&&cached.expires>Date.now()+60000)return cached;
 const r=await fetch("https://oauth2.googleapis.com/token",{method:"POST",body:new URLSearchParams({client_id:c.client_id,client_secret:c.client_secret,refresh_token:c.refresh_token,grant_type:"refresh_token"})});
 if(!r.ok)throw Error("Storage administrator reauthorization required");
 const j=await r.json();if(!j.access_token||!String(j.scope||"").split(" ").includes("https://www.googleapis.com/auth/drive.file"))throw Error("Drive file scope not granted");
 const a=await fetch(API+"/about?fields=user(permissionId,emailAddress)",{headers:{Authorization:"Bearer "+j.access_token}});
 if(!a.ok)throw Error("Drive account verification failed");
 const u=(await a.json()).user;if(!u?.permissionId||String(u.emailAddress).toLowerCase()!==String(c.owner_email).toLowerCase())throw Error("Storage account does not match designated owner");
 cached={identity,token:j.access_token,expires:Date.now()+Number(j.expires_in||3600)*1000,owner:u.permissionId};return cached;
}
async function call(token:string,path:string,opts:RequestInit={}){
 const r=await fetch(API+path,{...opts,headers:{Authorization:"Bearer "+token,"Content-Type":"application/json",...opts.headers}});
 if(!r.ok)throw Error("Drive API failed ("+r.status+")");return r.json();
}
const escape=(s:string)=>s.replace(/\\/g,"\\\\").replace(/'/g,"\\'");
const query=(q:string,fields:string)=>"/files?"+new URLSearchParams({q,fields:"files("+fields+"),nextPageToken",pageSize:"100"});
async function folder(token:string,name:string,marker:string,parent?:string){
 const q="trashed=false and mimeType='application/vnd.google-apps.folder' and appProperties has { key='mnemosyneOwnerFolder' and value='"+escape(marker)+"' }"+(parent?" and '"+escape(parent)+"' in parents":"");
 const j=await call(token,query(q,"id,name"));if(j.nextPageToken||j.files?.length>1)throw Error("Duplicate backup folder requires administrator review");
 if(j.files?.length===1)return j.files[0].id;
 const f=await call(token,"/files?fields=id",{method:"POST",body:JSON.stringify({name,mimeType:"application/vnd.google-apps.folder",...(parent?{parents:[parent]}:{}),appProperties:{mnemosyneOwnerFolder:marker}})});if(!f.id)throw Error("Folder creation failed");return f.id;
}
function receipt(f:any,s:any){if(!/^[A-Za-z0-9_-]+$/.test(f?.id||"")||String(f.size)!==String(s.size)||String(f.sha256Checksum||"").toLowerCase()!==s.id)throw Error("Drive integrity verification failed");return {driveId:f.id,verifiedAt:Date.now(),link:"https://drive.google.com/open?id="+encodeURIComponent(f.id)}}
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
 const c=config();
 if(req.method==="GET")return out({configured:!!c,mode:"owner-pilot"});
 if(!c)return out({error:"Storage administrator authorization is not configured"},503);
 if(!(await equal(req.headers.get("authorization")||"","Bearer "+c.device_key)))return out({error:"Owner device authorization required"},401);
 try{
  const g=await google(c);
  if(req.method==="POST"){
   if(Number(req.headers.get("content-length")||0)>16000)return out({error:"Request too large"},413);
   const raw=await req.text();if(raw.length>16000)return out({error:"Request too large"},413);
   const j=JSON.parse(raw);
   if(j.action==="status")return out({connected:true,account:g.owner});
   if(j.action!=="begin"||!(/^[a-f0-9]{64}$/.test(j.id||""))||!Number.isSafeInteger(j.size)||j.size<1||j.size>MAX||typeof j.name!=="string"||j.name.length>255||/[/\\\x00-\x1f]/.test(j.name)||!(/\.(jpe?g|png|gif|webp|bmp|avif|heic|heif|tiff?|dng|cr[23]|nef|arw|raf|orf|rw2|jxl|j2k|jp2|jpf|jpx|psd|psb|exr|hdr|ico|cur|svgz?|eps|tga|pcx|p[nbgp]m|pam|wbmp|dds|ktx2?|qoi|jfif|jpe|sr2|srf|nrw|pef|rwl|3fr|iiq|mos|mef|mrw|x3f|erf|kdc|dcr|raw|mp4|webm|mov|m4v|mkv|avi|3gp|mpeg|mpg|mts|m2ts|wmv|mp3|m4a|aac|wav|flac|ogg|opus|oga|wma|aiff?|amr|caf|m4b|mid|midi|3ga|alac|ac3|eac3|mka)$/i.test(j.name)))return out({error:"Invalid media request"},400);
   const marker="owner-v1";
   const prev=await call(g.token,query("trashed=false and appProperties has { key='mnemosyneOwnerMedia' and value='"+marker+":"+j.id+"' }",FIELDS));
   if(prev.files?.length){for(const f of prev.files){try{return out({receipt:receipt(f,j)})}catch{}}throw Error("Existing remote media has an invalid checksum")}
   const root=await folder(g.token,ROOT,marker);
   const device=typeof j.device==="string"&&/^[a-f0-9-]{36}$/.test(j.device)?j.device:"owner";
   const date=typeof j.batch==="string"&&/^\d{12}$/.test(j.batch)?j.batch:new Date().toISOString().replace(/\D/g,"").slice(0,12);
   const label=typeof j.deviceLabel==="string"?j.deviceLabel.replace(/[^a-zA-Z0-9 ._-]/g,"").slice(0,50):"Device";
   const d=await folder(g.token,"Somniel Synchreaua "+(label||"Device"),marker+":"+device,root);
   const t=await folder(g.token,date,marker+":"+device+":"+date,d);
   const dest=await folder(g.token,"Owner",marker+":"+device+":"+date+":owner",t);
   const r=await fetch(UPLOAD+"?"+new URLSearchParams({uploadType:"resumable",fields:FIELDS}),{method:"POST",headers:{Authorization:"Bearer "+g.token,"Content-Type":"application/json","X-Upload-Content-Type":"application/octet-stream","X-Upload-Content-Length":String(j.size)},body:JSON.stringify({name:j.name,parents:[dest],appProperties:{mnemosyneOwnerMedia:marker+":"+j.id}})});
   if(!r.ok)throw Error("Drive upload initialization failed ("+r.status+")");
   const url=trusted(r.headers.get("location")||"");
   return out({session:await seal(c,{url,id:j.id,size:j.size,owner:g.owner,expires:Date.now()+24*3600000}),chunk:CHUNK});
  }
  if(req.method==="PUT"){
   const s=await unseal(c,req.headers.get("x-upload-session")||"");if(s.owner!==g.owner)return out({error:"Storage owner changed"},403);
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
