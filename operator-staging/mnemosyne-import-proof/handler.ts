import {createManagedHandler} from '../../supabase/functions/mnemosyne-managed-backup/managed-handler.ts';
export const bytesExpected=68;
export const hashExpected='5e3d382db4dd83d59aa5742793ad6b7903409e865c83bcbc54835049f043bc15';
const route='mnemosyne-managed-import-proof';
const hex=/^[a-f0-9]{64}$/;
const jwt=/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const enc=new TextEncoder();
const asHex=(x:ArrayBuffer)=>Array.from(new Uint8Array(x),i=>i.toString(16).padStart(2,'0')).join('');
const sha=async(x:Uint8Array)=>asHex(await crypto.subtle.digest('SHA-256',x));
type Runtime={env:(key:string)=>string|undefined;fetcher:typeof fetch;now?:()=>number;projectLegacyBearerSha256?:string};
const no=()=>new Response('{"error":"Unavailable"}',{status:404,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
export function createImportProof({env,fetcher,now=Date.now,projectLegacyBearerSha256}:Runtime){
 return async(req:Request)=>{
  const url=new URL(req.url),service=env('SUPABASE_SERVICE_ROLE_KEY')||'',base=env('SUPABASE_URL')||'';
  const bearer=/^Bearer (.{1,8192})$/.exec(req.headers.get('Authorization')||'')?.[1]||'';
  if(req.method!=='POST'||url.search||!['/'+route,'/functions/v1/'+route].includes(url.pathname)||req.headers.has('Origin')||
     !jwt.test(bearer)||!hex.test(projectLegacyBearerSha256||'')||!service||!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(base)||
     req.headers.get('Content-Type')!=='application/octet-stream')return no();
  const nonce=req.headers.get('X-Mnemosyne-Proof-Nonce')||'',device=req.headers.get('X-Mnemosyne-Proof-Installation')||'';
  if(!hex.test(nonce)||!hex.test(device))return no();
  try{
   if(await sha(enc.encode(bearer))!==projectLegacyBearerSha256)return no();
   const reader=req.body?.getReader();if(!reader)return no();
   const bytes=new Uint8Array(bytesExpected);let length=0;
   for(;;){
    const item=await reader.read();
    if(item.done)break;
    if(length+item.value.length>bytesExpected){await reader.cancel();return no();}
    bytes.set(item.value,length);length+=item.value.length;
   }
   if(length!==bytesExpected||await sha(bytes)!==hashExpected)return no();
   const challenge=await sha(enc.encode(nonce));
   const claimed=await fetcher(base+'/rest/v1/rpc/mnemosyne_import_proof_claim_v1',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
    headers:{apikey:service,Authorization:'Bearer '+service,'Content-Type':'application/json'},body:JSON.stringify({p_hash:challenge})
   });
   if(!claimed.ok||await claimed.json()!==true)return no();
   // No network ingress signing secret is configured for this function. The
   // caller never gets the per-invocation key or a route to the inner handler.
   const ephemeral=crypto.getRandomValues(new Uint8Array(32));
   const inner=createManagedHandler({env:k=>k==='MNEMOSYNE_MANAGED_ENABLED'?'true':k==='MNEMOSYNE_MANAGED_INGRESS_HMAC'?asHex(ephemeral.buffer):
     ['SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY'].includes(k)?env(k):undefined,fetcher});
   const source=await sha(enc.encode('mnemosyne-one-file-proof-v1|'+device));
   const time=String(Math.floor(now()/1000));
   const signingKey=await crypto.subtle.importKey('raw',ephemeral,{name:'HMAC',hash:'SHA-256'},false,['sign']);
   const signature=asHex(await crypto.subtle.sign('HMAC',signingKey,enc.encode([time,source,'upload',hashExpected].join('\n'))));
   const innerResult=await inner(new Request('https://preview.invalid/upload',{method:'POST',headers:{
    Authorization:'Bearer '+device,'Content-Type':'application/octet-stream','X-Mnemosyne-Asset':hashExpected,
    'X-Mnemosyne-Size':String(bytesExpected),'X-Mnemosyne-Ingress-Source':source,'X-Mnemosyne-Ingress-Time':time,
    'X-Mnemosyne-Ingress-Signature':signature},body:bytes}));
   if(!innerResult.ok)return no();
   const result=await innerResult.json();
   if(result?.verified!==true||result.sha256!==hashExpected||result.bytes!==bytesExpected||!(/^[a-f0-9-]{36}$/.test(result.receipt)))return no();
   return Response.json({verified:true,sha256:hashExpected,bytes:bytesExpected,receipt:result.receipt},{headers:{'Cache-Control':'no-store'}});
  }catch{return no();}
 };
}
