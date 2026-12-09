import {test} from 'node:test';
import assert from 'node:assert/strict';
import {shipManaged,validatesReceipt,nextAttempt} from '../web/managed-backup.js';

const bytes=new Uint8Array([1,2,3]), blob=new Blob([bytes]), key='a'.repeat(64);
const job={id:'b'.repeat(64),size:3,attempts:0,state:'waiting',nextAt:0};
const successful={receipt:'eaa31b0f-be9a-4d02-a750-94043a6f7e70',verified:true,sha256:job.id,bytes:3};
test('only a receipt matching this exact digest/size is accepted',()=>{
 assert.equal(validatesReceipt(successful,job),true);
 assert.equal(validatesReceipt({...successful,bytes:2},job),false);
 assert.equal(validatesReceipt({...successful,sha256:key},job),false);
});
test('denied folder and rate cap preserve local file and retry; same device gets matching receipt',async()=>{
 for(const status of [429,503]){
  let attempts=0;
  const fetcher=async(url,init)=>{
   assert.equal(init.headers.Authorization,'Bearer '+key);assert.equal(init.body,blob);assert.equal(init.redirect,'error');
   if(++attempts===1)return new Response('{}',{status});
   return Response.json(successful);
  };
  const waiting=await shipManaged({blob,job,key,fetcher,now:()=>0});
  assert.equal(waiting.state,'waiting');assert.equal(waiting.nextAt,nextAttempt(1,0));assert.equal(blob.size,3);
  const verified=await shipManaged({blob,job:waiting,key,fetcher,now:()=>0});
  assert.equal(verified.state,'verified');assert.equal(verified.receipt,successful.receipt);
 }
});
test('unsupported or missing blob remains visible without network',async()=>{
 const fetcher=()=>assert.fail('must not upload withheld files');
 assert.equal((await shipManaged({job,key,fetcher})).state,'blocked-local');
 const size=5*1024**3+1;
 assert.equal((await shipManaged({blob:{size},job:{...job,size},key,fetcher})).state,'waiting-large-file');
});

test('large-file resume starts from provider offset and sends only remaining bytes',async()=>{
 const chunk=4*1024**2, size=chunk+3, blob=new Blob([new Uint8Array(size)]);
 let calls=0;
 const result=await shipManaged({blob,job:{...job,size},key,fetcher:async(url,opts)=>{
  if(++calls===1){assert.ok(url.endsWith('/start'));assert.equal(opts.body,undefined);return Response.json({offset:chunk,chunkBytes:chunk});}
  assert.ok(url.endsWith('/chunk'));assert.equal(opts.headers['X-Mnemosyne-Offset'],String(chunk));assert.equal(opts.body.size,3);
  return Response.json({...successful,bytes:size});
 }});
 assert.equal(calls,2);assert.equal(result.state,'verified');
});
