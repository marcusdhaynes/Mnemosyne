import test from 'node:test';
import assert from 'node:assert/strict';
import {buildIndexedGroups,wordDistance,groupPage,GROUP_WORK_LIMIT} from '../web/indexed-visual-groups.js';
import {buildGroups} from '../web/visual-groups.js';
import {distance} from '../web/visual-fingerprint.js';

function makePhoto(id,hash,extra={}){return {id,name:id,kind:'photo',trashed:false,width:100,height:100,visualFingerprint:{version:1,hash,mean:[90,100,110],contrast:100},...extra}}
function drain(work){let step;do{step=work.next()}while(!step.done);return step.value}
let seed=123456789;
function randomHash(){let h='';for(let i=0;i<4;i++){seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;h+=(seed>>>0).toString(16).padStart(8,'0')}return h}
const hashes=Array.from({length:1000},randomHash);
const a=makePhoto('a','0'.repeat(32)),b=makePhoto('b','ff'+'0'.repeat(30)),c=makePhoto('c','ffff'+'0'.repeat(28));
const rows=Array.from({length:100000},(_,i)=>makePhoto('p'+String(i).padStart(6,'0'),hashes[Math.floor(i/100)]));
const started=Date.now(),large=drain(buildIndexedGroups(rows,16)),elapsed=Date.now()-started;
const shape=r=>JSON.stringify(r.groups.map(g=>g.map(p=>p.id)));
const parityRows=Array.from({length:150},(_,i)=>{
 const hash=hashes[Math.floor(i/5)],p=makePhoto('x'+String(i).padStart(3,'0'),hash);
 if(i%5===1)p.visualFingerprint.hash=(parseInt(hash[0],16)^1).toString(16)+hash.slice(1);
 if(i%5===2)p.visualFingerprint.mean=[130,100,110];
 if(i%5===3)p.width=200;
 if(i%5===4)p.visualFingerprint.mean=[160,100,110];
 return p
});
const checks=[
 ['popcount',()=>wordDistance([0,0,0,0],[0xffffffff,0xffffffff,0xffffffff,0xffffffff])===128],
 ['metric parity',()=>hashes.slice(0,20).every((h,i)=>wordDistance([0,8,16,24].map(k=>parseInt(h.slice(k,k+8),16)),[0,8,16,24].map(k=>parseInt(hashes[i+1].slice(k,k+8),16)))===distance(makePhoto('x',h).visualFingerprint,makePhoto('y',hashes[i+1]).visualFingerprint))],
 ['100k grouped',()=>large.indexed===100000&&large.groups.length===1000&&large.groups.every(g=>g.length===100)],
 ['work bounded',()=>large.work<GROUP_WORK_LIMIT],
 ['signature reuse',()=>large.comparisons===0],
 ['chain parity',()=>shape(drain(buildIndexedGroups([a,b,c],8)))===shape(drain(buildGroups([a,b,c],8)))],
 ['threshold parity',()=>[8,16,24].every(t=>shape(drain(buildIndexedGroups(parityRows,t)))===shape(drain(buildGroups(parityRows,t))))],
 ['order parity',()=>shape(drain(buildIndexedGroups(parityRows.slice().reverse(),16)))===shape(drain(buildIndexedGroups(parityRows,16)))],
 ['pagination',()=>{const p=groupPage(large.groups,975);return p.items.length===50&&p.start===950&&p.selected===975&&p.previous&&!p.next}],
 ['empty page',()=>groupPage([],0).items.length===0]
];
const rejects=[
 ['budget',()=>drain(buildIndexedGroups([a,b,c],16,{workLimit:1}))],
 ['size',()=>drain(buildIndexedGroups([a,b,c],16,{maxRows:2}))],
 ['duplicates',()=>drain(buildIndexedGroups([a,a]))],
 ['threshold',()=>drain(buildIndexedGroups([a,b],99))]
];

for(const [name,fn] of checks)test(name,()=>assert.equal(fn(),true));
for(const [name,fn] of rejects)test(name,()=>assert.throws(fn));
console.log(JSON.stringify({elapsed,indexed:large.indexed,groups:large.groups.length,work:large.work,comparisons:large.comparisons}));
