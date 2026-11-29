import test from 'node:test';
import assert from 'node:assert/strict';
import {BATCH_BYTES,mustFlush,beginSession,advanceSession,endSession,resumable} from '../web/import-session.js';

const start=beginSession(null,{token:'one',label:'Folder',resume:false,now:1}),a=advanceSession(start,'one',{added:8,duplicates:0,failed:0},2),paused=endSession(a,'one','paused',3);
const checks=[
 ['new session',()=>start.attempt===1&&start.scanned===0],
 ['committed counters',()=>a.scanned===8&&a.added===8],
 ['paused recoverable',()=>resumable(paused)],
 ['resume resets attempt counters',()=>{const r=beginSession(paused,{token:'two',label:'Folder',resume:true,now:4});return r.attempt===2&&r.added===0&&r.previousAdded===8&&r.started===1}],
 ['duplicate counts',()=>advanceSession(a,'one',{added:0,duplicates:3,failed:1},4).scanned===12],
 ['finished not resumable',()=>!resumable(endSession(a,'one','finished',3))],
 ['interruption resumable',()=>resumable(endSession(a,'one','interrupted',3))],
 ['count bound',()=>mustFlush(Array(8),8,1)],
 ['bytes bound',()=>mustFlush([1],BATCH_BYTES-1,2)],
 ['large single allowed',()=>!mustFlush([],0,BATCH_BYTES+1)]
];
const rejects=[
 ['stale writer',()=>advanceSession(a,'other',{added:1,duplicates:0,failed:0},3)],
 ['wrong source',()=>beginSession(paused,{token:'two',label:'Different',resume:true,now:4})],
 ['finished resume',()=>beginSession(endSession(a,'one','finished',3),{token:'two',label:'Folder',resume:true,now:4})],
 ['negative count',()=>advanceSession(a,'one',{added:-1,duplicates:0,failed:0},3)],
 ['paused writes rejected',()=>advanceSession(paused,'one',{added:1,duplicates:0,failed:0},4)]
];

for(const [name,fn] of checks)test(name,()=>assert.equal(fn(),true));
for(const [name,fn] of rejects)test(name,()=>assert.throws(fn));
