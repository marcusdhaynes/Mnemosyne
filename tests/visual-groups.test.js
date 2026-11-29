import test from 'node:test';
import assert from 'node:assert/strict';
import {buildGroups,pairCompatible,reviewHistory} from '../web/visual-groups.js';

const make=(id,hash='0'.repeat(32),more={})=>({id,name:id,kind:'photo',trashed:false,width:100,height:100,visualFingerprint:{version:1,hash,mean:[90,100,110],contrast:100},...more});
function run(rows,threshold=16){const work=buildGroups(rows,threshold);let state;do{state=work.next()}while(!state.done);return state.value}
const a=make('a'),b=make('b','ff'+'0'.repeat(30)),c=make('c','ffff'+'0'.repeat(28));
const checks=[
 ['chain not collapsed',()=>{const r=run([a,b,c],8);return r.groups.length===1&&r.groups[0].map(p=>p.id).join(',')==='a,b'&&r.singletons===1}],
 ['broader group',()=>run([a,b,c],16).groups[0].length===3],
 ['reference resolution',()=>run([a,make('large','0'.repeat(32),{width:200,height:200})]).groups[0][0].id==='large'],
 ['aspect ratio safeguard',()=>!pairCompatible(a,make('wide','0'.repeat(32),{width:200,height:100}),16)],
 ['orientation correction',()=>pairCompatible(make('x','0'.repeat(32),{width:100,height:200,orientation:6}),make('y','0'.repeat(32),{width:200,height:100}),16)],
 ['unknown dimension allowed',()=>pairCompatible(a,make('unknown','0'.repeat(32),{width:null,height:null}),16)],
 ['color safeguard',()=>!pairCompatible(a,{...b,visualFingerprint:{...b.visualFingerprint,mean:[255,255,255]}},16)],
 ['pending and unavailable counted',()=>{const r=run([a,b,{id:'pending',kind:'photo'}, {id:'unavailable',kind:'photo',visualStatus:'unavailable'},{...c,trashed:true},{...c,id:'video',kind:'video'}]);return r.pending===1&&r.excluded===1&&r.indexed===2}],
 ['stable partition',()=>JSON.stringify(run([a,b,c],8).groups)===JSON.stringify(run([c,b,a],8).groups)],
 ['bounded pair count',()=>{const rows=Array.from({length:1000},(_,i)=>make('p'+String(i).padStart(4,'0'))),r=run(rows);return r.groups[0].length===1000&&r.comparisons===499500}],
 ['review set and unset',()=>{const k='a'.repeat(64);return reviewHistory([],k,true)[0]===k&&reviewHistory([k],k,false).length===0}],
 ['review history bounded',()=>reviewHistory(Array.from({length:500},(_,i)=>i.toString(16).padStart(64,'0')),'f'.repeat(64),true).length===500],
 ['review deduplicated',()=>reviewHistory(['a'.repeat(64)],'a'.repeat(64),true).length===1]
];
const rejects=[
 ['too many indexed photos',()=>run(Array.from({length:1001},(_,i)=>make('p'+i)))],
 ['duplicate IDs',()=>run([a,a])],
 ['invalid threshold',()=>run([a,b],99)],
 ['invalid review key',()=>reviewHistory([],'bad',true)]
];

for(const [name,fn] of checks)test(name,()=>assert.equal(fn(),true));
for(const [name,fn] of rejects)test(name,()=>assert.throws(fn));
