import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {readFile,realpath} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const fixture=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=','base64');
const hash=createHash('sha256').update(fixture).digest('hex');
const host='127.0.0.1:8765',origin='http://'+host;
const upstream='https://tbrqqjrzknhdnwcpkqro.supabase.co/functions/v1/mnemosyne-managed-import-proof';
const staticTypes={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.woff2':'font/woff2','.ico':'image/x-icon'};
export async function makeImportProofRelay({webroot,nonce,jwt,fetcher=fetch}){
 if(!/^[a-f0-9]{64}$/.test(nonce||'')||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(jwt||''))throw Error('Private proof configuration unavailable');
 const root=await realpath(webroot);
 let sent=false;
 return createServer(async(req,res)=>{
  const no=()=>{res.writeHead(404,{'Cache-Control':'no-store','Content-Type':'application/json'}).end('{"error":"Unavailable"}');};
  if(req.socket.remoteAddress!=='127.0.0.1'||req.headers.host!==host)return no();
  try{
   if(req.method==='POST'&&req.url==='/__proof/upload'){
    if(sent||req.headers.origin!==origin||req.headers['content-type']!=='application/octet-stream'||
       req.headers['x-mnemosyne-asset']!==hash||req.headers['x-mnemosyne-size']!==String(fixture.length))return no();
    const device=/^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization||'')?.[1];if(!device)return no();
    let b=Buffer.alloc(0);
    for await(const c of req){if(b.length+c.length>fixture.length)return no();b=Buffer.concat([b,c]);}
    if(!b.equals(fixture)||sent)return no();
    sent=true;
    const result=await fetcher(upstream,{method:'POST',redirect:'error',signal:AbortSignal.timeout(50000),headers:{
     Authorization:'Bearer '+jwt,'Content-Type':'application/octet-stream','X-Mnemosyne-Proof-Nonce':nonce,'X-Mnemosyne-Proof-Installation':device
    },body:b});
    if(!result.ok)return no();
    const answer=await result.json();
    if(answer?.verified!==true||answer.sha256!==hash||answer.bytes!==fixture.length||
       !(/^[a-f0-9-]{36}$/.test(answer.receipt)))return no();
    return res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify({
     verified:true,sha256:hash,bytes:fixture.length,receipt:answer.receipt
    }));
   }
   if(req.method!=='GET'||!(/^\/[A-Za-z0-9._/-]*$/.test(req.url||'')))return no();
   if(req.url==='/sw.js')return no(); // avoid installing a persistent cache for staging
   const file=await realpath(path.join(root,req.url==='/'?'index.html':req.url.slice(1)));
   if(!file.startsWith(root+path.sep)||!staticTypes[path.extname(file)])return no();
   let data=await readFile(file);
   if(file===path.join(root,'managed-backup.js')){
    let s=data.toString();const flag='export const MANAGED_BACKUP_PREVIEW = false;',point="const endpoint='https://backup.somniel.com/mnemosyne-managed-backup/upload';";
    if(!s.includes(flag)||!s.includes(point))return no();
    s=s.replace(flag,'export const MANAGED_BACKUP_PREVIEW = true;').replace(point,"const endpoint='/__proof/upload';");data=Buffer.from(s);
   }
   res.writeHead(200,{'Content-Type':staticTypes[path.extname(file)],'Cache-Control':'no-store',
    'Content-Security-Policy':"connect-src 'self' blob:; frame-ancestors 'none'",'X-Content-Type-Options':'nosniff'}).end(data);
  }catch{return no();}
 });
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const opts={webroot:process.argv[2]||'web',nonce:process.env.MNEMOSYNE_IMPORT_PROOF_NONCE,jwt:process.env.MNEMOSYNE_IMPORT_PROOF_PROJECT_JWT};
 const srv=await makeImportProofRelay(opts);srv.listen(8765,'127.0.0.1',()=>console.log('Loopback-only Mnemosyne preview ready at '+origin));
}
