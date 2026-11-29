import test from 'node:test';
import assert from 'node:assert/strict';
import {beginVisualJob,advanceVisualJob,finishVisualJob,visualBatch,pendingVisualIds} from '../web/visual-index-job.js';

const fp={version:1,hash:'0'.repeat(32),mean:[10,20,30],contrast:50},p={id:'a',kind:'photo',tags:['keep'],favorite:true};
const q={id:'b',kind:'photo'},r={id:'c',kind:'photo',trashed:true},rows=new Map([['a',p],['b',q],['c',r]]);
const job=beginVisualJob(null,'one',1);
const checks=[
 ['pending queue',()=>pendingVisualIds([p,q,r,{id:'d',kind:'video'},{id:'e',kind:'photo',visualFingerprint:fp}]).join(',')==='a,b'],
 ['metadata-only patch',()=>{const b=visualBatch(rows,[{id:'a',meta:{visualFingerprint:fp}}]);return b.counts.indexed===1&&b.patches[0].favorite&&b.patches[0].tags[0]==='keep'&&b.patches[0].visualFingerprint.hash===fp.hash}],
 ['low detail persisted',()=>visualBatch(rows,[{id:'b',meta:{visualStatus:'low-detail'}}]).counts.excluded===1],
 ['trashed skipped',()=>visualBatch(rows,[{id:'c',meta:{visualFingerprint:fp}}]).counts.skipped===1],
 ['missing row skipped',()=>visualBatch(rows,[{id:'missing',meta:{visualFingerprint:fp}}]).counts.skipped===1],
 ['already indexed skipped',()=>visualBatch(new Map([['a',{...p,visualFingerprint:fp}]]),[{id:'a',meta:{visualFingerprint:fp}}]).counts.skipped===1],
 ['checkpoint counters',()=>{const x=advanceVisualJob(job,'one',{indexed:3,excluded:1,skipped:2},2);return x.indexed===3&&x.excluded===1&&x.skipped===2&&x.updated===2}],
 ['pause state',()=>finishVisualJob(job,'one','paused',2).state==='paused'],
 ['finish state',()=>finishVisualJob(job,'one','finished',2).state==='finished'],
 ['interrupted state',()=>finishVisualJob(job,'one','interrupted',2).state==='interrupted'],
 ['resume remaining only',()=>{const b=visualBatch(rows,[{id:'a',meta:{visualFingerprint:fp}}]);return pendingVisualIds([b.patches[0],q,r]).join(',')==='b'}]
];
const rejects=[
 ['stale writer',()=>advanceVisualJob(job,'other',{indexed:1,excluded:0,skipped:0},2)],
 ['paused writer',()=>advanceVisualJob(finishVisualJob(job,'one','paused',2),'one',{indexed:1,excluded:0,skipped:0},3)],
 ['invalid fingerprint',()=>visualBatch(rows,[{id:'a',meta:{visualFingerprint:{hash:'bad'}}}])],
 ['duplicate ID',()=>visualBatch(rows,[{id:'a',meta:{visualFingerprint:fp}},{id:'a',meta:{visualFingerprint:fp}}])],
 ['oversized batch',()=>visualBatch(rows,Array.from({length:9},(_,i)=>({id:String(i),meta:{visualFingerprint:fp}})))],
 ['invalid counts',()=>advanceVisualJob(job,'one',{indexed:-1,excluded:0,skipped:0},2)]
];

for(const [name,fn] of checks)test(name,()=>assert.equal(fn(),true));
for(const [name,fn] of rejects)test(name,()=>assert.throws(fn));
