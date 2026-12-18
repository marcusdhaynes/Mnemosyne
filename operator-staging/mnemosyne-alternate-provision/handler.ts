// Staging wrapper, deliberately outside the deployed functions/config tree.
import {provisionAfterClaim,reserveAfterClaim} from '../../tools/managed-alternate-provision.ts';
type Runtime = {env:(key:string)=>string|undefined; fetcher:typeof fetch};
const exact='/functions/v1/mnemosyne-alternate-provision';
const noncePattern=/^[a-f0-9]{64}$/;
const legacyJwt=/^Bearer [A-Za-z0-9_-]{10,2048}\.[A-Za-z0-9_-]{10,4096}\.[A-Za-z0-9_-]{10,2048}$/;
const hidden=()=>new Response('{"error":"Unavailable"}',{status:404,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
export async function operatorOnly(req:Request,deps:Runtime):Promise<Response>{
 const {env,fetcher}=deps;
 const path=new URL(req.url);
 if((path.pathname!==exact&&path.pathname!=='/mnemosyne-alternate-provision')||path.search||req.method!=='POST'||
    req.headers.has('Origin')||!legacyJwt.test(req.headers.get('Authorization')||'')||
    req.headers.get('Content-Type')!=='application/json')return hidden();
 // The project gateway must be configured to verify the JWT before invoking
 // this module. The project legacy anon JWT is not an admin credential;
 // privileged access comes from the high-entropy, atomically claimed nonce.
 const key=env('SUPABASE_ANON_KEY')||'', service=env('SUPABASE_SERVICE_ROLE_KEY')||'', base=env('SUPABASE_URL')||'';
 if(!key||!service||!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(base))return hidden();
 // Token equality is intentionally limited to the project's legacy signed JWT
 // supplied by trusted runtime configuration. Never accept JWT-looking strings alone.
 const provided=(req.headers.get('Authorization')||'').slice(7);
 if(!legacyJwt.test('Bearer '+key)||provided!==key)return hidden();
 try{
  const body=await req.body?.getReader();if(!body)return hidden();
  const data=new Uint8Array(128);let length=0;
  while(true){
   const next=await body.read();if(next.done)break;
   if(length+next.value.length>128){await body.cancel();return hidden();}
   data.set(next.value,length);length+=next.value.length;
  }
  const parsed=JSON.parse(new TextDecoder().decode(data.subarray(0,length)));
  if(!parsed||Object.keys(parsed).length!==2||!['reserve','canary'].includes(parsed.phase)||typeof parsed.nonce!=='string'||!noncePattern.test(parsed.nonce))return hidden();
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(parsed.nonce))),x=>x.toString(16).padStart(2,'0')).join('');
  const claim=await fetcher(base+'/rest/v1/rpc/mnemosyne_alt_claim_once',{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),headers:{
   apikey:service,Authorization:'Bearer '+service,'Content-Type':'application/json',
  },body:JSON.stringify({p_stage:parsed.phase,p_hash:digest})});
  if(!claim.ok||await claim.json()!==true)return hidden();
  const stage=await fetcher(base+'/rest/v1/rpc/mnemosyne_alt_staging_read',{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),headers:{
   apikey:service,Authorization:'Bearer '+service,'Content-Type':'application/json',
  },body:'{}'});
  if(!stage.ok)return hidden();
  const stored=await stage.json();
  if(stored?.enabled!=='approved-distinct-private-folder-v1')return hidden();
  const scoped:Record<string,unknown>={
   MNEMOSYNE_ALT_RESERVED_ID:stored?.candidate, MNEMOSYNE_ALT_RESERVED_CANARY_ID:stored?.canary,
   MNEMOSYNE_ALT_EXPECTED_OWNER:stored?.owner, MNEMOSYNE_ALT_EXPECTED_EMAIL:stored?.email,
   MNEMOSYNE_ALT_PROVISION_ENABLE:stored?.enabled, MNEMOSYNE_ALT_CANARY_ENABLE:stored?.canary_enabled,
  };
  const scopedDeps={fetcher,env:(key:string)=>{
   if(!Object.hasOwn(scoped,key))return env(key);
   return typeof scoped[key]==='string'?scoped[key] as string:undefined;
  }};
  if(parsed.phase==='reserve'){
   if(!await reserveAfterClaim(scopedDeps))return hidden();
   return Response.json({reservationsPrepared:true},{headers:{'Cache-Control':'no-store'}});
  }
  if(stored?.canary_enabled!=='approved-one-synthetic-object-v1')return hidden();
  const outcome=await provisionAfterClaim(scopedDeps);
  if(outcome.status!==200||outcome.result!=='verified-private-canary'||!noncePattern.test(outcome.canarySha256||''))return hidden();
  return Response.json({privateFolderVerified:true,canaryVerified:true,canarySha256:outcome.canarySha256},
    {headers:{'Cache-Control':'no-store'}});
 }catch{return hidden();}
}
