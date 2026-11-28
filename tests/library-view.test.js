import test from 'node:test';import assert from 'node:assert/strict';import {LibraryView,PreviewQueue,PAGE_SIZE} from '../web/library-view.js';import {performance} from 'node:perf_hooks';
const albums=new Map(),rows=Array.from({length:50000},(_,i)=>({id:String(i).padStart(6,'0'),name:'image-'+i,date:i%100,kind:i%2?'photo':'video'}));
test('50k stable paging, cached filter, invalidation and boundaries',()=>{
 let calls=0;const view=new LibraryView((p,v,q)=>{calls++;return (!q||p.name.includes(q))&&(v==='all'||p.kind===v)});
 const seen=new Set();let time=performance.now();let page=view.page(rows,albums,'all','','new',0);const first=performance.now()-time;
 assert.equal(page.total,50000);assert.equal(page.rows.length,PAGE_SIZE);assert.equal(calls,50000);time=performance.now();
 for(let i=0;i<page.pages;i++){const p=view.page(rows,albums,'all','','new',i);assert.ok(p.rows.length<=PAGE_SIZE);for(const r of p.rows){assert.ok(!seen.has(r.id));seen.add(r.id);}}
 const elapsed=performance.now()-time;assert.equal(seen.size,50000);assert.equal(calls,50000);assert.equal(view.page(rows,albums,'all','','new',9999).index,416);assert.equal(view.page(rows,albums,'all','','new',-1).index,0);
 assert.equal(view.page(rows,albums,'video','','new',0).total,25000);assert.equal(calls,100000);
 assert.equal(view.page(rows.slice(0,5),albums,'all','','new',0).total,5);assert.equal(view.page([],albums,'all','','new',0).pages,1);
 console.log(JSON.stringify({records:50000,firstMs:first,allPagesMs:elapsed,pages:417}));
});
const turn=()=>new Promise(r=>setImmediate(r));
test('queue limits concurrency across resets and drops stale work',async()=>{
 const pool=new PreviewQueue(4);let running=0,peak=0;const complete=[],accepted=[];
 const load=i=>()=>new Promise(resolve=>{running++;peak=Math.max(peak,running);complete.push(()=>{running--;resolve(i)});});
 let g=pool.reset();for(let i=0;i<20;i++)pool.enqueue(g,load(i),v=>accepted.push(v));await turn();assert.equal(running,4);
 g=pool.reset();for(let i=20;i<28;i++)pool.enqueue(g,load(i),v=>accepted.push(v));await turn();assert.equal(running,4);
 while(complete.length||pool.active||pool.pending.length){while(complete.length)complete.shift()();await turn();}
 assert.equal(peak,4);assert.deepEqual(accepted,[20,21,22,23,24,25,26,27]);
});
test('queue recovers after failed loads and callbacks',async()=>{
 const pool=new PreviewQueue(1),g=pool.reset(),accepted=[];
 pool.enqueue(g,()=>Promise.reject(Error('fixture')),()=>{});pool.enqueue(g,()=>1,()=>{throw Error('fixture')});pool.enqueue(g,()=>2,v=>accepted.push(v));await turn();assert.deepEqual(accepted,[2]);assert.equal(pool.active,0);
});
