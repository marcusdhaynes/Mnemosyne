import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';

const host='https://fixture.test',drive='https://www.googleapis.com',ingress='a'.repeat(64);
const pin='fixture-pinned-root', folder='fixture-owned-folder', file='fixture-stable-object';
const owner='c0ac0607-2ea2-4e29-8e0d-b9fc3a34824b',receipt='43b291ec-5ec5-4136-929c-2c514af39110';
const bytes=new Uint8Array([10,33,61]), asset=createHash('sha256').update(bytes).digest('hex');
let handle;
const env=new Map([
 ['SUPABASE_URL',host],['SUPABASE_SERVICE_ROLE_KEY','not-a-real-service-key'],
 ['MNEMOSYNE_MANAGED_ENABLED','true'],['MNEMOSYNE_MANAGED_HEALTH_SECRET','d'.repeat(64)],
 ['MNEMOSYNE_MANAGED_INGRESS_HMAC',ingress],
]);
globalThis.Deno={env:{get:(k)=>env.get(k)},serve:(fn)=>{handle=fn;}};
await import('../supabase/functions/mnemosyne-managed-backup/index.ts');

function req({route='upload', signed=true, proof='b'.repeat(64)}={}){
 const h=new Headers({Authorization:'Bearer '+proof,'X-Mnemosyne-Asset':asset,'X-Mnemosyne-Size':String(bytes.length),'Content-Type':'application/octet-stream'});
 if(signed){
  const t=String(Math.floor(Date.now()/1000)),source='f'.repeat(64);
  h.set('X-Mnemosyne-Ingress-Source',source);h.set('X-Mnemosyne-Ingress-Time',t);
  h.set('X-Mnemosyne-Ingress-Signature',createHmac('sha256',Buffer.from(ingress,'hex')).update([t,source,route,asset].join('\n')).digest('hex'));
 }
 return new Request(host+'/'+route,{method:'POST',headers:h,body:route==='upload'?bytes:undefined});
}

test('real Edge request handler checks ingress/gate and confirms opaque same-device receipt; removed folder denies all writes',async(t)=>{
 let uploads=0,calls=0,posted=false,children=true,admitted=true,refreshes=0;
 t.mock.method(globalThis,'fetch',async(raw,init={})=>{
  const u=new URL(raw);calls++;
  if(u.origin===host&&u.pathname.endsWith('/mn_managed_admit_v1')){
   const p=JSON.parse(init.body);
   assert.equal(p.p_source,'f'.repeat(64));
   assert.equal(p.p_hash,createHash('sha256').update('b'.repeat(64)).digest('hex'));
   assert.equal(p.p_asset,asset);assert.equal(p.p_size,3);assert.equal(p.p_charge,3);
   return Response.json(admitted?{owner,receipt,object_id:file,verified:posted}:null);
  }
  if(u.origin===host&&u.pathname.endsWith('/mnemosyne_oauth_config_read'))return Response.json({client_id:'fixture-only',client_secret:'fixture-only',refresh_token:'fixture-only',owner_email:'demo@example.test',owner_id:'example-owner'});
  if(u.origin===host&&u.pathname.endsWith('/mnemosyne_owner_drive_root_read'))return Response.json(pin);
  if(u.origin===host&&u.pathname.endsWith('/mn_managed_devices_v1'))return Response.json([{folder_id:folder}]);
  if(u.origin===host&&u.pathname.endsWith('/mn_managed_jobs_v1')&&init.method==='PATCH'){posted=true;return new Response(null,{status:204});}
  if(u.hostname==='oauth2.googleapis.com'){refreshes++;return Response.json({access_token:'fixture-only',expires_in:3600,scope:'https://www.googleapis.com/auth/drive.file'});}
  if(u.origin===drive&&u.pathname.endsWith('/generateIds'))return Response.json({ids:[folder]});
  if(u.origin===drive&&u.pathname.endsWith('/about'))return Response.json({user:{emailAddress:'demo@example.test',permissionId:'example-owner'}});
  if(u.origin===drive&&u.pathname.endsWith('/'+pin))return children?
   Response.json({id:pin,trashed:false,mimeType:'application/vnd.google-apps.folder',capabilities:{canAddChildren:true}}):new Response(null,{status:403});
  if(u.origin===drive&&u.pathname.endsWith('/'+folder))return Response.json({id:folder,trashed:false,mimeType:'application/vnd.google-apps.folder',parents:[pin],appProperties:{mnemosyneManagedInstallation:owner},capabilities:{canAddChildren:true}});
  if(u.origin===drive&&u.pathname.endsWith('/'+file))return Response.json({id:file,trashed:false,size:'3',sha256Checksum:asset,parents:[folder],appProperties:{mnemosyneManagedInstallation:owner,mnemosyneManagedAsset:asset}});
  if(u.origin===drive&&u.pathname.startsWith('/upload/drive/')){uploads++;return Response.json({id:file});}
  assert.fail('Unexpected fixture endpoint '+u.hostname+u.pathname);
 });
 assert.equal((await handle(req({signed:false}))).status,503);assert.equal(calls,0);
 env.set('MNEMOSYNE_MANAGED_ENABLED','false');
 assert.equal((await handle(req())).status,503);assert.equal(calls,0);
 env.set('MNEMOSYNE_MANAGED_ENABLED','true');
 assert.equal((await handle(req({route:'health',proof:'e'.repeat(64)}))).status,404);assert.equal(calls,0);
 const first=await handle(req());assert.equal(first.status,200);
 const body=await first.json();
 assert.deepEqual(body,{receipt,verified:true,sha256:asset,bytes:3});assert.equal(uploads,1);
 assert.deepEqual(await (await handle(req())).json(),body);assert.equal(uploads,1);
 assert.equal(refreshes,1,'cache refresh token proof should stay server-side and bounded');
 children=false;
 assert.equal((await handle(req())).status,503);assert.equal(uploads,1);
 const health=await handle(req({route:'health',proof:'d'.repeat(64)}));
 assert.equal(health.status,503);assert.deepEqual(await health.json(),{folderMetadataAllowsChildren:false,uploadVerified:false});
 admitted=false;
 assert.equal((await handle(req())).status,429);assert.equal(uploads,1);
});
