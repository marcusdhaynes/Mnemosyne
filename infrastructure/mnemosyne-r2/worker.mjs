// Candidate only. No public R2 route or deployment is configured.
export const LIMITS=Object.freeze({capacity:5_000_000_000,object:4*1024*1024,classA:50_000,classB:100_000,device:3_500_000_000,day:3000});
const {capacity:CAP,object:MAX,classA:A,classB:B,device:DEVICE_CAP,day:DAY}=LIMITS;
const hex=/^[0-9a-f]{64}$/,originAllowed='https://marcusdhaynes.github.io';
const bytesToHex=(b)=>[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');
const hash=async bytes=>bytesToHex(await crypto.subtle.digest('SHA-256',bytes));
const text=s=>new TextEncoder().encode(s);
const fail=(code=503)=>Response.json({error:'Backup waiting; originals remain local'}, {status:code,headers:{'Cache-Control':'no-store'}});
const route='/mnemosyne-managed-backup/upload';
const major=(n)=>new Date(n).toISOString().slice(0,7);
const monthDue=(now)=>[...new Set([major(now-120000),major(now),major(now+120000)])];
const withCors=(res,origin)=>{const headers=new Headers(res.headers);if(origin===originAllowed){headers.set('Access-Control-Allow-Origin',origin);headers.set('Vary','Origin');}return new Response(res.body,{status:res.status,headers});};
export async function readBound(req,size){
 const reader=req.body?.getReader();if(!reader)return null;
 const out=new Uint8Array(size);let count=0;
 while(true){const r=await reader.read();if(r.done)break;
   if(count+r.value.length>size){await reader.cancel();return null;}
   out.set(r.value,count);count+=r.value.length;
 }
 return count===size?out:null;
}
export function publishable(env){return env.MNEMOSYNE_R2_ENABLED==='reviewed-free-standard-v1'&&env.MNEMOSYNE_R2&&env.MNEMOSYNE_LEDGER&&env.MNEMOSYNE_RATE_LIMIT&&hex.test(env.MNEMOSYNE_R2_SOURCE_HMAC||'');}
export default {async fetch(req,env){
 const url=new URL(req.url),origin=req.headers.get('Origin');
 if(url.pathname!==route||url.search||(origin&&origin!==originAllowed))return fail(404);
 if(!publishable(env))return withCors(fail(),origin);
 if(req.method==='OPTIONS'&&origin===originAllowed)return withCors(new Response(null,{status:204,headers:{
  'Access-Control-Allow-Methods':'POST,OPTIONS','Access-Control-Allow-Headers':'Authorization,Content-Type,X-Mnemosyne-Asset,X-Mnemosyne-Size'
 }}),origin);
 if(req.method!=='POST')return withCors(fail(404),origin);
 try{
  const ip=req.headers.get('CF-Connecting-IP')||'',device=/^Bearer ([0-9a-f]{64})$/.exec(req.headers.get('Authorization')||'')?.[1];
  const asset=req.headers.get('X-Mnemosyne-Asset')||'',raw=req.headers.get('X-Mnemosyne-Size')||'',size=Number(raw);
  if(!device||!hex.test(asset)||!(/^[1-9][0-9]{0,7}$/.test(raw))||size>MAX||
    !(/^[0-9a-f.:]{3,45}$/i.test(ip))||req.headers.get('Content-Type')!=='application/octet-stream')return withCors(fail(400),origin);
  const hkey=await crypto.subtle.importKey('raw',Uint8Array.from(env.MNEMOSYNE_R2_SOURCE_HMAC.match(/../g),x=>parseInt(x,16)),
    {name:'HMAC',hash:'SHA-256'},false,['sign']);
  const source=bytesToHex(await crypto.subtle.sign('HMAC',hkey,text('r2-source-v1|'+new Date().toISOString().slice(0,10)+'|'+ip)));
  if(!(await env.MNEMOSYNE_RATE_LIMIT.limit({key:source})).success)return withCors(fail(429),origin);
  const bytes=await readBound(req,size);
  if(!bytes||await hash(bytes)!==asset)return withCors(fail(400),origin);
  const stub=env.MNEMOSYNE_LEDGER.getByName('mnemosyne-r2-single-budget-v1');
  return withCors(await stub.fetch('https://internal.invalid/upload',{method:'POST',headers:{
   'X-Mnemosyne-Device':await hash(text(device)),'X-Mnemosyne-Source':source,'X-Mnemosyne-Asset':asset,'X-Mnemosyne-Size':raw
  },body:bytes}),origin);
 }catch{return withCors(fail(),origin);}
}};

export class MnemosyneR2Ledger {
 constructor(ctx,env){
  this.ctx=ctx;this.env=env;this.sql=ctx.storage.sql;
  this.sql.exec(`CREATE TABLE IF NOT EXISTS usage_month (month TEXT PRIMARY KEY, a INTEGER NOT NULL, b INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS retained (single INTEGER PRIMARY KEY CHECK(single=1), bytes INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS installations (device TEXT PRIMARY KEY, bytes INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS enroll_by_source (day TEXT NOT NULL, source TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY(day,source));
   CREATE TABLE IF NOT EXISTS usage_day (day TEXT PRIMARY KEY,count INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS enroll_total (day TEXT PRIMARY KEY,count INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS jobs (device TEXT NOT NULL, asset TEXT NOT NULL, bytes INTEGER NOT NULL, receipt TEXT NOT NULL, PRIMARY KEY(device,asset));`);
  }
 first(q,...args){return this.sql.exec(q,...args).toArray()[0];}
 reserve({device,asset,source,size,now}){
  return this.ctx.storage.transactionSync(()=>{
   const old=this.first('SELECT bytes,receipt FROM jobs WHERE device=? AND asset=?',device,asset);
   if(old&&old.bytes!==size)return null;
   const install=this.first('SELECT bytes FROM installations WHERE device=?',device);
   const delta=old?0:size;
   if((this.first('SELECT bytes FROM retained WHERE single=1')?.bytes||0)+delta>CAP||(install?.bytes||0)+delta>DEVICE_CAP)return null;
   const months=monthDue(now), day=new Date(now).toISOString().slice(0,10);
   if((this.first('SELECT count FROM usage_day WHERE day=?',day)?.count||0)>=DAY)return null;
   for(const m of months){const used=this.first('SELECT a,b FROM usage_month WHERE month=?',m);if((used?.a||0)+1>A||(used?.b||0)+1>B)return null;}
   if(!install){
    if((this.first('SELECT count FROM enroll_by_source WHERE day=? AND source=?',day,source)?.count||0)>=4||
      (this.first('SELECT count FROM enroll_total WHERE day=?',day)?.count||0)>=20)return null;
    this.sql.exec('INSERT INTO enroll_by_source VALUES (?,?,1) ON CONFLICT(day,source) DO UPDATE SET count=count+1',day,source);
    this.sql.exec('INSERT INTO enroll_total VALUES (?,1) ON CONFLICT(day) DO UPDATE SET count=count+1',day);
   }
   this.sql.exec('INSERT INTO usage_day VALUES (?,1) ON CONFLICT(day) DO UPDATE SET count=count+1',day);
   for(const m of months)this.sql.exec('INSERT INTO usage_month VALUES (?,1,1) ON CONFLICT(month) DO UPDATE SET a=a+1,b=b+1',m);
   this.sql.exec('INSERT INTO retained VALUES (1,?) ON CONFLICT(single) DO UPDATE SET bytes=bytes+excluded.bytes',delta);
   this.sql.exec('INSERT INTO installations VALUES (?,?) ON CONFLICT(device) DO UPDATE SET bytes=bytes+excluded.bytes',device,delta);
   const receipt=old?.receipt||crypto.randomUUID();
   if(!old)this.sql.exec('INSERT INTO jobs VALUES (?,?,?,?)',device,asset,size,receipt);
   return receipt;
  });
 }
 async fetch(req){
  if(this.env.MNEMOSYNE_R2_ENABLED!=='reviewed-free-standard-v1'||!this.env.MNEMOSYNE_R2||
     req.method!=='POST'||new URL(req.url).pathname!=='/upload')return fail(404);
  const device=req.headers.get('X-Mnemosyne-Device')||'',asset=req.headers.get('X-Mnemosyne-Asset')||'',
    source=req.headers.get('X-Mnemosyne-Source')||'',raw=req.headers.get('X-Mnemosyne-Size')||'',size=Number(raw);
  if(![device,asset,source].every(s=>hex.test(s))||!/^[1-9][0-9]{0,7}$/.test(raw)||size>MAX)return fail(400);
  try{
   const bytes=await readBound(req,size);if(!bytes||await hash(bytes)!==asset)return fail(400);
   const receipt=this.reserve({device,asset,source,size,now:Date.now()});
   if(!receipt)return fail(429);
   const key='mnemosyne/r2-v1/'+device+'/'+asset;
   // Charge the worst case before requests, including failures/retries. Only
   // conditional create for immutability; missing/unverified objects never earn receipts.
   const bucket=this.env.MNEMOSYNE_R2;
   await bucket.put(key,bytes,{onlyIf:new Headers({'If-None-Match':'*'}),sha256:asset,storageClass:'Standard',
     customMetadata:{mnemosyneReceipt:receipt,mnemosyneAsset:asset}});
   const stored=await bucket.head(key);
   if(!stored||stored.size!==size||!stored.checksums?.sha256||bytesToHex(stored.checksums.sha256)!==asset||
     stored.storageClass!=='Standard'||stored.customMetadata?.mnemosyneReceipt!==receipt||
     stored.customMetadata?.mnemosyneAsset!==asset)return fail();
   return Response.json({verified:true,bytes:size,sha256:asset,receipt},{headers:{'Cache-Control':'no-store'}});
  }catch{return fail();}
 }
}
