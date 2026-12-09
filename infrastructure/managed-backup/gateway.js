// Unactivated Cloudflare Worker artifact. Its rate-limiter and environment must be
// provisioned by the destination owner. Never run when origin provenance is unknown.
const origin='https://marcusdhaynes.github.io';
const root='https://tbrqqjrzknhdnwcpkqro.supabase.co/functions/v1/mnemosyne-managed-backup/';
const enc=new TextEncoder(),hex=/^[a-f0-9]{64}$/;
const decode=(s)=>Uint8Array.from(s.match(/../g),x=>parseInt(x,16));
const encode=(buffer)=>Array.from(new Uint8Array(buffer),x=>x.toString(16).padStart(2,'0')).join('');
const sign=(key,text)=>crypto.subtle.sign('HMAC',key,enc.encode(text)).then(encode);
export default {
 async fetch(req,env){
  const url=new URL(req.url),requestOrigin=req.headers.get('Origin');
  const route=/^\/mnemosyne-managed-backup\/(upload|start|chunk)$/.exec(url.pathname)?.[1];
  const cors=requestOrigin===origin?{'Access-Control-Allow-Origin':origin,Vary:'Origin'}:{};
  const out=(body,status)=>new Response(JSON.stringify({error:body}),{status,headers:{...cors,'Content-Type':'application/json','Cache-Control':'no-store'}});
  if(!route||url.search||(requestOrigin&&requestOrigin!==origin))return out('Unavailable',404);
  if(req.method==='OPTIONS'&&requestOrigin===origin)return new Response(null,{status:204,headers:{...cors,'Access-Control-Allow-Methods':'POST,OPTIONS','Access-Control-Allow-Headers':'Authorization,Content-Type,X-Mnemosyne-Asset,X-Mnemosyne-Size,X-Mnemosyne-Offset,X-Mnemosyne-Chunk'}});
  if(req.method!=='POST')return out('Unavailable',404);
  const ip=req.headers.get('CF-Connecting-IP'),asset=req.headers.get('X-Mnemosyne-Asset')||'';
  if(!env.MNEMOSYNE_RATE_LIMIT||!hex.test(env.MNEMOSYNE_MANAGED_INGRESS_HMAC||'')||
     !hex.test(env.MNEMOSYNE_MANAGED_SOURCE_HMAC||'')||typeof ip!=='string'||!(/^[0-9A-Fa-f:.]{3,45}$/.test(ip))||!hex.test(asset))return out('Ingress unavailable',503);
  if(!/^Bearer [a-f0-9]{64}$/.test(req.headers.get('Authorization')||''))return out('Invalid request',400);
  const sealKey=await crypto.subtle.importKey('raw',decode(env.MNEMOSYNE_MANAGED_INGRESS_HMAC),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const ipKey=await crypto.subtle.importKey('raw',decode(env.MNEMOSYNE_MANAGED_SOURCE_HMAC),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const bucket=await sign(ipKey,'mnemosyne-source-v1\n'+new Date().toISOString().slice(0,10)+'\n'+ip);
  const rate=await env.MNEMOSYNE_RATE_LIMIT.limit({key:bucket});
  if(!rate.success)return out('Backup allocation limit reached',429);
  const time=String(Math.floor(Date.now()/1000));
  const signature=await sign(sealKey,[time,bucket,route,asset].join('\n'));
  const headers=new Headers();
  for(const k of ['Authorization','Origin','Content-Type','X-Mnemosyne-Asset','X-Mnemosyne-Size','X-Mnemosyne-Offset','X-Mnemosyne-Chunk']){
   const v=req.headers.get(k);if(v!==null)headers.set(k,v);
  }
  headers.set('X-Mnemosyne-Ingress-Source',bucket);
  headers.set('X-Mnemosyne-Ingress-Time',time);
  headers.set('X-Mnemosyne-Ingress-Signature',signature);
  try{
   return await fetch(root+route,{method:'POST',redirect:'error',headers,body:req.body});
  }catch{return out('Backup ingress waiting',503);}
 }
};
