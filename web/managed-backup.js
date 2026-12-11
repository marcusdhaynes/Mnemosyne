import {MANAGED_R2_PREVIEW,MANAGED_R2_HOST,managedR2Configured,managedR2Max,managedAssetPrefix,managedJobKind} from './managed-config.js';
import {all,get,put,ensureManagedBackupIdentity} from './db.js';
export const MANAGED_BACKUP_PREVIEW = false;
export const MANAGED_DISCLOSURE = 'Import Photos keeps the originals on this device and automatically backs up newly imported media to Mnemosyne’s private storage.';
const endpoint=MANAGED_R2_PREVIEW?(managedR2Configured?'https://'+MANAGED_R2_HOST+'/mnemosyne-managed-backup/upload':null):'https://backup.somniel.com/mnemosyne-managed-backup/upload';
const kind=managedJobKind, prefix=managedAssetPrefix;
const chunkSize=4*1024**2, maxFile=5*1024**3;
export function nextAttempt(attempt,now){return now+Math.min(3600_000,20_000*2**Math.min(attempt,8));}
export function validatesReceipt(r,job){return r?.verified===true&&/^[a-f0-9-]{36}$/.test(r.receipt||'')&&r.sha256===job.id&&r.bytes===job.size;}
export async function shipManaged({blob,job,key,fetcher=fetch,now=Date.now,signal}){
 if(!blob||blob.size!==job.size)return {...job,state:'blocked-local'};
 if(job.size>(MANAGED_R2_PREVIEW?managedR2Max:maxFile))return {...job,state:'waiting-large-file'};
 try{
  if(!endpoint)throw Error('isolated R2 endpoint not configured');
  if(job.size>chunkSize){
   const req=async(route,extra={})=>{
    const reply=await fetcher(endpoint.replace(/\/upload$/,route),{method:'POST',headers:{
     Authorization:'Bearer '+key,'X-Mnemosyne-Asset':job.id,'X-Mnemosyne-Size':String(job.size),...extra.headers
    },body:extra.body,signal,redirect:'error',cache:'no-store',credentials:'omit'});
    if(!reply.ok)throw Error('backup cannot resume yet');
    return reply.json();
   };
   let result=await req('/start');
   for(let part=0;part<3;part++){
    if(validatesReceipt(result,job))return {...job,state:'verified',receipt:result.receipt};
    const offset=result?.offset;
    if(result?.chunkBytes!==chunkSize||!Number.isSafeInteger(offset)||offset<0||offset>=job.size||offset%262144!==0)throw Error('invalid resume offset');
    const end=Math.min(offset+chunkSize,job.size);
    result=await req('/chunk',{headers:{'Content-Type':'application/octet-stream','X-Mnemosyne-Offset':String(offset),'X-Mnemosyne-Chunk':String(end-offset)},body:blob.slice(offset,end)});
    if(!validatesReceipt(result,job)&&result.offset!==end)throw Error('invalid acknowledgement');
   }
   if(validatesReceipt(result,job))return {...job,state:'verified',receipt:result.receipt};
   return {...job,state:'waiting',nextAt:now(),attempts:0};
  }
  const reply=await fetcher(endpoint,{method:'POST',headers:{
   Authorization:'Bearer '+key,'Content-Type':'application/octet-stream','X-Mnemosyne-Asset':job.id,'X-Mnemosyne-Size':String(job.size)
  },body:blob,signal,redirect:'error',cache:'no-store',credentials:'omit'});
  if(!reply.ok)throw Error('backup not available');
  const result=await reply.json();
  if(!validatesReceipt(result,job))throw Error('invalid receipt');
  return {...job,state:'verified',receipt:result.receipt};
 }catch{
  const attempts=Math.min(999,(job.attempts||0)+1);
  return {...job,state:'waiting',attempts,nextAt:nextAttempt(attempts,now())};
 }
}
export function startManagedBackup(db,status){
 let active=false,timer=null;
 const schedule=(delay)=>{clearTimeout(timer);timer=setTimeout(()=>void run(),delay);};
 const emit=(rows)=>{
  const done=rows.filter(j=>j.state==='verified').length, large=rows.filter(j=>j.state==='waiting-large-file').length;
  const local=rows.filter(j=>j.state==='blocked-local').length;
  status(done+' verified · '+(rows.length-done-large-local)+' waiting · '+large+' waiting for large-file support · '+local+' unavailable locally');
 };
 async function jobs(){return (await all(db,'settings')).filter(row=>row?.kind===kind);}
 async function run(){
  if(active)return;
  active=true;
  try{
   const rows=await jobs();emit(rows);
   const pending=rows.filter(j=>j.state!=='verified'&&j.state!=='waiting-large-file'&&j.state!=='blocked-local'&&j.nextAt<=Date.now());
   if(pending.length&&navigator.onLine!==false){
    const key=await ensureManagedBackupIdentity(db);
    for(const job of pending.slice(0,4)){
     const blob=await get(db,'originals',job.id);
     const result=await shipManaged({blob,job,key,signal:AbortSignal.timeout(25000)});
     await put(db,'settings',result,prefix+job.id);
     if(result.state==='waiting')break;
    }
    emit(await jobs());
   }
  }catch{status('Managed backup waiting · originals remain local');}
  finally{active=false;schedule(20000);}
 }
 window.addEventListener('online',()=>schedule(0));
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')schedule(0);});
 schedule(0);
 return {kick:()=>schedule(0)};
}
