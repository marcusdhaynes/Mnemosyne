import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fixture,makeImportProofRelay} from '../tools/mnemosyne-import-proof-relay.mjs';
import {createImportProof,hashExpected,bytesExpected} from '../operator-staging/mnemosyne-import-proof/handler.ts';

const token='fixtureheader.fixturepayload.fixturesignature', nonce='d'.repeat(64), device='a'.repeat(64);
const sha=s=>createHash('sha256').update(s).digest('hex');
const host='https://tbrqqjrzknhdnwcpkqro.supabase.co',id='fixture-alt-managed-pin';
const folder='fixture-private-test-install', file='fixture-private-test-object', owner='79f7ba7a-b7a6-4fcd-a4c5-6fab2b1572af', receipt='a83570b0-a52b-400c-8b7f-0542404c3efd';
const expected={verified:true,sha256:hashExpected,bytes:bytesExpected,receipt};
function proofFixture({browser=false}={}){
 let claims=0,uploads=0;
 const env=new Map([['SUPABASE_URL',host],['SUPABASE_SERVICE_ROLE_KEY','fixture_service_key'],['SUPABASE_ANON_KEY',token]]);
 async function fetcher(raw,init={}){
  const u=new URL(raw);
  if(u.origin===host&&u.pathname.endsWith('/mnemosyne_import_proof_claim_v1')){
   assert.deepEqual(JSON.parse(init.body),{p_hash:sha(nonce)});
   return Response.json(++claims===1);
  }
  if(u.origin===host&&u.pathname.endsWith('/mn_managed_admit_v1')){
   const proof=JSON.parse(init.body);if(!browser)assert.equal(proof.p_hash,sha(device));else assert.match(proof.p_hash,/^[a-f0-9]{64}$/);assert.equal(proof.p_asset,hashExpected);
   assert.equal(proof.p_size,bytesExpected);return Response.json({owner,receipt,object_id:file,verified:false});
  }
  if(u.origin===host&&u.pathname.endsWith('/mnemosyne_managed_vault_root_read_v1'))return Response.json(id);
  if(u.origin===host&&u.pathname.endsWith('/mnemosyne_oauth_config_read'))return Response.json({client_id:'fixture',client_secret:'fixture',refresh_token:'fixture',owner_id:'fixture-drive-account',owner_email:'drive@example.test'});
  if(u.origin===host&&u.pathname.endsWith('/mn_managed_devices_v1'))return Response.json([{folder_id:folder}]);
  if(u.origin===host&&u.pathname.endsWith('/mn_managed_jobs_v1')&&init.method==='PATCH')return new Response(null,{status:204});
  if(u.hostname==='oauth2.googleapis.com')return Response.json({access_token:'fixture',scope:'https://www.googleapis.com/auth/drive.file'});
  if(u.hostname==='www.googleapis.com'&&u.pathname.endsWith('/about'))return Response.json({user:{permissionId:'fixture-drive-account',emailAddress:'drive@example.test'}});
  if(u.hostname==='www.googleapis.com'&&u.pathname.endsWith('/'+id))return Response.json({id,trashed:false,mimeType:'application/vnd.google-apps.folder',
   shared:false,ownedByMe:true,owners:[{permissionId:'fixture-drive-account',emailAddress:'drive@example.test'}],appProperties:{mnemosyneProvisioning:'mnemosyne-approved-alternate-v1'},capabilities:{canAddChildren:true}});
  if(u.hostname==='www.googleapis.com'&&u.pathname.endsWith('/'+folder))return Response.json({id:folder,trashed:false,mimeType:'application/vnd.google-apps.folder',
   parents:[id],appProperties:{mnemosyneManagedInstallation:owner},capabilities:{canAddChildren:true}});
  if(u.hostname==='www.googleapis.com'&&u.pathname.endsWith('/'+file))return Response.json({id:file,trashed:false,size:String(bytesExpected),sha256Checksum:hashExpected,
   parents:[folder],appProperties:{mnemosyneManagedInstallation:owner,mnemosyneManagedAsset:hashExpected}});
  if(u.hostname==='www.googleapis.com'&&u.pathname.startsWith('/upload/drive/')){uploads++;
   assert.ok(Buffer.from(await init.body.arrayBuffer()).includes(fixture));return Response.json({id:file});}
  assert.fail('unexpected fixture route '+u.pathname);
 }
 return {handle:createImportProof({env:k=>env.get(k),fetcher,projectLegacyBearerSha256:sha(token)}),counts:()=>[claims,uploads]};
}
const hosted=(body=fixture,h={})=>new Request(host+'/functions/v1/mnemosyne-managed-import-proof',{method:'POST',headers:{
 Authorization:'Bearer '+token,'Content-Type':'application/octet-stream','X-Mnemosyne-Proof-Nonce':nonce,'X-Mnemosyne-Proof-Installation':device,...h},body});
if(process.argv.includes('--serve-browser-fixture')){
 const f=proofFixture({browser:true});
 const server=await makeImportProofRelay({webroot:'web',nonce,jwt:token,fetcher:(u,init)=>f.handle(new Request(u,init))});
 server.listen(8765,'127.0.0.1',()=>console.log('FIXTURE_READY'));
}else{
test('hosted proof accepts only fixed bytes, rejects browser access and consumes one claim',async()=>{
 const f=proofFixture();
 assert.equal((await f.handle(hosted(Buffer.concat([fixture,Buffer.alloc(1)])))).status,404);
 assert.equal((await f.handle(hosted(Buffer.alloc(bytesExpected)))).status,404);
 assert.equal((await f.handle(hosted(fixture,{Origin:'https://example.invalid'}))).status,404);
 assert.equal((await f.handle(hosted(fixture,{Authorization:'Bearer otherheader.otherpayload.othersignature'}))).status,404);
 assert.deepEqual(f.counts(),[0,0]);
 assert.deepEqual(await (await f.handle(hosted())).json(),expected);
 assert.equal((await f.handle(hosted())).status,404);
 assert.deepEqual(f.counts(),[2,1]);
});
test('loopback preview alone changes script and forwards exact one-shot to hosted proof',async()=>{
 const f=proofFixture();
 const server=await makeImportProofRelay({webroot:'web',nonce,jwt:token,fetcher:(u,init)=>f.handle(new Request(u,init))});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(8765,'127.0.0.1',resolve);});
 try{
  const addr='http://127.0.0.1:8765';
  const js=await (await fetch(addr+'/managed-backup.js')).text();
  assert.ok(js.includes('MANAGED_BACKUP_PREVIEW = true'));assert.ok(js.includes("endpoint='/__proof/upload'"));
  assert.equal((await fetch(addr+'/sw.js')).status,404);
  const send=(body)=>fetch(addr+'/__proof/upload',{method:'POST',headers:{Origin:addr,Authorization:'Bearer '+device,
   'X-Mnemosyne-Asset':hashExpected,'X-Mnemosyne-Size':String(bytesExpected),'Content-Type':'application/octet-stream'},body});
  assert.equal((await send(Buffer.alloc(bytesExpected))).status,404);
  assert.deepEqual(await (await send(fixture)).json(),expected);
  assert.equal((await send(fixture)).status,404);assert.deepEqual(f.counts(),[1,1]);
 }finally{await new Promise(resolve=>server.close(resolve));}
});
}
