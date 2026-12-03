import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {uploadOriginal} from '../server/business-drive-upload.mjs';

function fixture(){
  const bytes=Buffer.from('synthetic test original');
  let requests=0,recorded;
  const parent='private-folder';
  const context={accountId:'a',deviceId:'d',sessionId:'s',consent:true};
  const args={context,relativeFolders:['DCIM','Camera'],name:'original.heic',mimeType:'image/heic',size:bytes.length,readRange:async(offset,count)=>bytes.subarray(offset,offset+count),checkConsent:async()=>true,getAccessToken:async()=>'test-token',recordResult:async(r)=>{recorded=r;},drive:{ensureOriginalParent:async(c,folders)=>{assert.equal(c,context);assert.deepEqual(folders,['DCIM','Camera']);return parent;}},fetchImpl:async(url,opts)=>{
    requests++;
    if(opts.method==='POST'){
      assert.equal(JSON.parse(opts.body).parents[0],parent);
      return {ok:true,headers:new Headers({location:'https://www.googleapis.com/upload/drive/v3/files?upload_id=test'})};
    }
    assert.equal(opts.method,'PUT');assert.deepEqual(opts.body,bytes);
    return {ok:true,json:async()=>({id:'file',size:String(bytes.length),parents:[parent],md5Checksum:createHash('md5').update(bytes).digest('hex')})};
  }};
  return {args,requests:()=>requests,recorded:()=>recorded,bytes};
}
test('uploads original unchanged and records checksum',async()=>{
  const f=fixture();
  const result=await uploadOriginal(f.args);
  assert.equal(result.fileId,'file');
  assert.equal(result.sha256,createHash('sha256').update(f.bytes).digest('hex'));
  assert.equal(f.requests(),2);assert.equal(f.recorded().driveFileId,'file');
});
test('missing consent blocks all network calls',async()=>{
  const f=fixture();f.args.checkConsent=async()=>false;
  await assert.rejects(uploadOriginal(f.args),/consent/);
  assert.equal(f.requests(),0);
});
test('non-image uploads fail closed',async()=>{
  const f=fixture();f.args.mimeType='application/pdf';
  await assert.rejects(uploadOriginal(f.args),/image MIME/);
  assert.equal(f.requests(),0);
});
test('bad checksum does not record success',async()=>{
  const f=fixture();const real=f.args.fetchImpl;
  f.args.fetchImpl=async(u,o)=>o.method==='PUT'?{ok:true,json:async()=>({id:'file',size:String(f.bytes.length),parents:['private-folder'],md5Checksum:'bad'})}:real(u,o);
  await assert.rejects(uploadOriginal(f.args),/verification/);
  assert.equal(f.recorded(),undefined);
});
