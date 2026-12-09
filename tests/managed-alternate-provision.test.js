import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {operatorOnly} from '../operator-staging/mnemosyne-alternate-provision/handler.ts';
import {provisionAlternateFolder} from '../tools/managed-alternate-provision.ts';
const admin='0758d32b-5906-4c48-9095-64aa12250000', owner='approved-owner', email='approved@example.test';
const pin='existing-original-folder', candidate='reserved-fixture-folder', canary='reserved-synthetic-probe';
const nonce='d'.repeat(64), reserveNonce='e'.repeat(64), projectJwt='headerproject.payloadproject.signatureproject';
const sha=s=>createHash('sha256').update(s).digest('hex');
const sample='Mnemosyne managed backup synthetic verification v1\n';
const input={authorization:'Bearer header.payload.signature',confirmation:'provision-distinct-private-folder'};
const fixture=(opts={})=>{
 const env=new Map(Object.entries({MNEMOSYNE_ALT_PROVISION_ENABLE:'approved-distinct-private-folder-v1',SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_ANON_KEY:'fixture-anon',SUPABASE_SERVICE_ROLE_KEY:'fixture-service',MNEMOSYNE_ALT_ADMIN_UUID:admin,MNEMOSYNE_ALT_EXPECTED_OWNER:owner,MNEMOSYNE_ALT_EXPECTED_EMAIL:email,MNEMOSYNE_ALT_RESERVED_ID:candidate}));
 const calls=[],creates=[],uploads=[];let exists=opts.exists||false, claimed=new Set(), reserved=!opts.unreserved;
 if(opts.wrapper){env.set('SUPABASE_ANON_KEY',projectJwt);env.set('MNEMOSYNE_ALT_CANARY_ENABLE','approved-one-synthetic-object-v1');}
 const deps={env:k=>env.get(k),fetcher:async(raw,init)=>{
  const u=new URL(raw);calls.push(u.pathname);
  assert.equal(init.redirect,'error');
  if(u.hostname==='fixture.supabase.co'){
   if(u.pathname.endsWith('/mnemosyne_alt_claim_once')){
    const p=JSON.parse(init.body);assert.equal(p.p_hash,sha(p.p_stage==='reserve'?reserveNonce:nonce));
    assert.equal(init.headers.Authorization,'Bearer fixture-service');
    if(claimed.has(p.p_stage)||opts.expired)return Response.json(false);
    claimed.add(p.p_stage);return Response.json(true);
   }
   if(u.pathname.endsWith('/mnemosyne_alt_staging_read')){
    assert.equal(init.headers.Authorization,'Bearer fixture-service');
    return Response.json({...(reserved?{candidate,canary}:{}),owner,email,enabled:'approved-distinct-private-folder-v1',canary_enabled:'approved-one-synthetic-object-v1'});
   }
   if(u.pathname.endsWith('/mnemosyne_alt_reservation_write')){
    assert.equal(init.headers.Authorization,'Bearer fixture-service');
    assert.deepEqual(JSON.parse(init.body),{p_candidate:candidate,p_canary:canary});
    if(reserved)return Response.json(false);
    reserved=true;return Response.json(true);
   }
   if(u.pathname==='/auth/v1/user')return opts.invalid?new Response(null,{status:401}):Response.json({id:opts.other?'wrong-account':admin});
   if(u.pathname==='/rest/v1/rpc/mnemosyne_oauth_config_read')return Response.json({client_id:'fixture',client_secret:'fixture',refresh_token:'fixture',owner_id:owner,owner_email:email});
   if(u.pathname==='/rest/v1/rpc/mnemosyne_owner_drive_root_read')return Response.json(opts.pin||pin);
  }
  if(u.hostname==='oauth2.googleapis.com')return Response.json({access_token:'fixture',scope:opts.broad?'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive':'https://www.googleapis.com/auth/drive.file'});
  if(u.hostname==='www.googleapis.com'){
   if(u.pathname.endsWith('/generateIds')){
    assert.equal(init.method,undefined);assert.equal(u.searchParams.get('count'),'2');
    return Response.json({ids:opts.duplicate?[candidate,candidate]:[candidate,canary]});
   }
   if(u.pathname.endsWith('/'+canary))return uploads.length?Response.json({
    id:canary,mimeType:'text/plain',trashed:false,shared:false,ownedByMe:true,parents:[opts.badParent?pin:candidate],
    size:String(Buffer.byteLength(sample)),sha256Checksum:opts.badHash?'a'.repeat(64):sha(sample),
    appProperties:{mnemosyneProvisioning:'mnemosyne-approved-alternate-v1',mnemosyneSynthetic:'true'}
   }):new Response(null,{status:404});
   if(u.pathname==='/upload/drive/v3/files'){
    const payload=await init.body.text();
    assert.ok(payload.includes('"id":"'+canary+'"')&&payload.includes('"parents":["'+candidate+'"]')&&payload.includes(sample));
    uploads.push(payload);
    return new Response(null,{status:200});
   }
   if(u.pathname.endsWith('/about'))return Response.json({user:{permissionId:opts.wrongOwner?'different-owner':owner,emailAddress:email}});
   if(u.pathname.endsWith('/'+candidate))return exists?Response.json({id:candidate, name:'Mnemosyne Managed Backups (new private destination)', mimeType:'application/vnd.google-apps.folder',trashed:false,shared:!!opts.shared,ownedByMe:true,owners:[{permissionId:owner,emailAddress:email}],capabilities:{canAddChildren:true},appProperties:{mnemosyneProvisioning:'mnemosyne-approved-alternate-v1'}}):new Response(null,{status:404});
   if(u.pathname==='/drive/v3/files'&&init.method==='POST'){
    const p=JSON.parse(init.body);assert.equal(p.id,candidate);assert.equal(p.parents,undefined);
    creates.push(p);exists=true;
    return new Response(null,{status:opts.concurrent?409:200});
   }
  }
  throw Error('unexpected provider route '+u.pathname);
 }};
 return {env,calls,creates,uploads,deps};
};
test('disabled, invalid JWT, wrong admin, wrong owner and wider scope fail without a Drive write',async()=>{
 const x=fixture();x.env.delete('MNEMOSYNE_ALT_PROVISION_ENABLE');
 assert.equal((await provisionAlternateFolder(input,x.deps)).status,503);assert.equal(x.calls.length,0);
 for(const [o,status] of [[{invalid:true},403],[{other:true},403],[{broad:true},503],[{wrongOwner:true},503],[{pin:candidate},503],[{exists:true,shared:true},503]]){
  const f=fixture(o);assert.equal((await provisionAlternateFolder(input,f.deps)).status,status);assert.equal(f.creates.length,0);
  if(status===403)assert.deepEqual(f.calls,['/auth/v1/user']);
 }
});
test('one privately owned alternate and no pin mutation, including retry after 409',async()=>{
 for(const concurrent of [false,true]){
  const f=fixture({concurrent});
  assert.deepEqual(await provisionAlternateFolder(input,f.deps),{status:200,result:'verified-private-folder'});
  assert.deepEqual(await provisionAlternateFolder(input,f.deps),{status:200,result:'verified-private-folder'});
  assert.equal(f.creates.length,1);assert.ok(!f.calls.some(s=>s.includes('set')||s.includes('permissions')));
 }
});

const request=(body={phase:'canary',nonce},token=projectJwt,origin=null)=>new Request('https://fixture.supabase.co/functions/v1/mnemosyne-alternate-provision',{
 method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...(origin?{Origin:origin}:{})},body:JSON.stringify(body)
});
test('operator wrapper verifies one fixed checksum, consumes a nonce and never returns IDs',async()=>{
 const f=fixture({wrapper:true});
 const seen=await Promise.all([operatorOnly(request(),f.deps),operatorOnly(request(),f.deps)]);
 assert.deepEqual(seen.map(r=>r.status).sort(),[200,404]);
 assert.deepEqual(await seen.find(r=>r.status===200).json(),{privateFolderVerified:true,canaryVerified:true,canarySha256:sha(sample)});
 assert.equal(f.creates.length,1);assert.equal(f.uploads.length,1);
 assert.equal((await operatorOnly(request(),f.deps)).status,404);
});
test('operator wrapper rejects foreign credentials, browser requests, oversized data and expired nonce',async()=>{
 const f=fixture({wrapper:true});
 assert.equal((await operatorOnly(request(undefined,'foreignproject.differentpayload.untrustedtoken'),f.deps)).status,404);
 assert.equal((await operatorOnly(request(undefined,projectJwt,'https://example.test'),f.deps)).status,404);
 assert.equal((await operatorOnly(request({phase:'canary',nonce,extra:'x'.repeat(150)}),f.deps)).status,404);
 assert.equal(f.calls.length,0);
 const x=fixture({wrapper:true,expired:true});assert.equal((await operatorOnly(request(),x.deps)).status,404);
 assert.deepEqual(x.calls,['/rest/v1/rpc/mnemosyne_alt_claim_once']);
});
test('wrong account, bad canary parent, or checksum never reports success',async()=>{
 for(const o of [{wrongOwner:true},{badHash:true},{badParent:true}]){
  const f=fixture({...o,wrapper:true});assert.equal((await operatorOnly(request(),f.deps)).status,404);
  assert.equal(f.uploads.length,o.wrongOwner?0:1);
 }
});

test('reserve verifies exact owner, asks provider for two IDs, stores only in Vault, and creates no objects',async()=>{
 const f=fixture({wrapper:true,unreserved:true});
 const reserve=()=>request({phase:'reserve',nonce:reserveNonce});
 const passed=await operatorOnly(reserve(),f.deps);
 assert.deepEqual(await passed.json(),{reservationsPrepared:true});
 assert.equal(f.creates.length,0);assert.equal(f.uploads.length,0);
 assert.equal(f.calls.filter(x=>x.endsWith('generateIds')).length,1);
 assert.equal((await operatorOnly(reserve(),f.deps)).status,404);
 assert.equal((await operatorOnly(request(),f.deps)).status,200);
 const rejected=fixture({wrapper:true,unreserved:true,duplicate:true});
 assert.equal((await operatorOnly(reserve(),rejected.deps)).status,404);
 assert.ok(!rejected.calls.some(x=>x.endsWith('reservation_write')));
 assert.equal(rejected.creates.length+rejected.uploads.length,0);
 const ownerMismatch=fixture({wrapper:true,unreserved:true,wrongOwner:true});
 assert.equal((await operatorOnly(reserve(),ownerMismatch.deps)).status,404);
 assert.ok(!ownerMismatch.calls.some(x=>x.endsWith('generateIds')));
});
