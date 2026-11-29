import test from 'node:test';
import assert from 'node:assert/strict';
import {IndexedLibraryView} from '../web/indexed-library.js';

const rows=Array.from({length:100000},(_,i)=>({id:String(i),name:'record-'+i,date:i})),albums=new Map();
const jobs=[];let texts=0;
const index=new IndexedLibraryView(()=>true,p=>{texts++;return p.name},{schedule:fn=>jobs.push(fn),clock:()=>0});
const first=index.page(rows,albums,'all','','new',0);
const checks=[
 ['first page without text index',()=>first.total===100000&&first.rows[0].id==='99999'&&texts===0&&!index.ready&&jobs.length===1],
 ['exact query while pending',()=>index.page(rows,albums,'all','record-54321','new').total===1&&!index.ready],
 ['bounded scheduled chunk',()=>{const before=texts;jobs.shift()();return texts-before<=512&&!index.ready&&jobs.length===1}],
 ['query during partial postings',()=>index.page(rows,albums,'all','record-99999','new').rows[0].id==='99999'],
 ['ready after scheduled work',()=>{let slices=0;while(jobs.length){jobs.shift()();if(++slices>10000)throw Error('not bounded')}return index.ready&&!index.building&&index.stats.records===100000}],
 ['indexed search after warmup',()=>index.page(rows,albums,'all','record-99998','new').total===1&&index.stats.candidates<1000],
 ['stale work cancelled',()=>{const pending=[],idx=new IndexedLibraryView(()=>true,p=>p.name,{schedule:fn=>pending.push(fn),clock:()=>0});idx.page(rows,albums,'all','','new');const next=[{id:'new',name:'new',date:1}];idx.clear();idx.page(next,albums,'all','','new');while(pending.length)pending.shift()();return idx.ready&&idx.stats.records===1&&idx.page(next,albums,'all','record-99999','new').total===0}],
 ['edits during warmup invalidate',()=>{const pending=[],idx=new IndexedLibraryView(()=>true,p=>p.name,{schedule:fn=>pending.push(fn),clock:()=>0});const original=[{id:'x',name:'old',date:1}];idx.page(original,albums,'all','','new');const photo={id:'x',name:'changed',date:1},next=[photo];idx.update(next,albums,[{id:'x',photo}]);idx.page(next,albums,'all','','new');while(pending.length)pending.shift()();return idx.page(next,albums,'all','changed','new').total===1&&idx.page(next,albums,'all','old','new').total===0}],
 ['scheduler failure exact fallback',()=>{const idx=new IndexedLibraryView(()=>true,p=>p.name,{schedule:()=>{throw Error('unavailable')}});return idx.page(rows,albums,'all','record-54321','new').total===1&&!idx.ready&&idx.stats.buildFailed}],
 ['index build failure exact fallback',()=>{const pending=[],idx=new IndexedLibraryView(()=>true,p=>p.name,{schedule:fn=>pending.push(fn),clock:()=>{throw Error('clock failure')}});idx.page(rows,albums,'all','','new');pending.shift()();return idx.page(rows,albums,'all','record-54321','new').total===1&&!idx.ready&&idx.stats.buildFailed}]
];

for(const [name,fn] of checks)test(name,()=>assert.equal(fn(),true));
