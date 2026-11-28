import test from 'node:test';import assert from 'node:assert/strict';import {walkDirectory} from '../web/walk.js';
const file=(name)=>({kind:'file',getFile:async()=>new File([name],name)});
const bad={kind:'file',getFile:async()=>{throw Error('Disconnected')}};
const dir=(entries)=>({kind:'directory',async *entries(){yield* entries}});
async function collect(it){const items=[];for await(const x of it)items.push(x);return items}
test('inaccessible file does not stop sibling imports',async()=>{const a=await collect(walkDirectory(dir([['bad.jpg',bad],['good.jpg',file('good.jpg')]])));assert.equal(a.length,2);assert.match(a[0].error,/Disconnected/);assert.equal(a[1].file.name,'good.jpg')});
test('inaccessible subdirectory does not stop siblings',async()=>{const blocked={kind:'directory',async *entries(){throw Error('Denied')}};const a=await collect(walkDirectory(dir([['blocked',blocked],['good.jpg',file('good.jpg')]])));assert.equal(a[0].path,'blocked/');assert.match(a[0].error,/Denied/);assert.equal(a[1].path,'good.jpg')});
test('nested file paths are preserved',async()=>{const a=await collect(walkDirectory(dir([['DCIM',dir([['a.jpg',file('a.jpg')]])]])));assert.equal(a[0].path,'DCIM/a.jpg')});
test('cancellation stops before the next file',async()=>{let cancelled=false;const it=walkDirectory(dir([['a.jpg',file('a.jpg')],['b.jpg',file('b.jpg')]]),{cancelled:()=>cancelled});assert.equal((await it.next()).value.path,'a.jpg');cancelled=true;assert.equal((await it.next()).done,true)});
