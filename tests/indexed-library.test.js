import test from 'node:test';
import assert from 'node:assert/strict';
import {IndexedLibraryView} from '../web/indexed-library.js';
import {photoMatches,searchText} from '../web/fingerprint.js';

const albums=new Map([['a',{name:'Family'}]]);
const rows=Array.from({length:100000},(_,i)=>({id:String(i).padStart(6,'0'),name:'IMG_'+String(i).padStart(6,'0')+'.jpg',date:i%1000,tags:i%1000===0?['needle']:[],albums:i%3===0?['a']:[],sources:[{path:'folder/'+(i%20)}],favorite:i%7===0,trashed:i%101===0,kind:i%2?'photo':'video'}));
const matcher=(p,v,q,a)=>photoMatches(p,v,q,a);
const index=new IndexedLibraryView(matcher,searchText);
const baseline=(view,q,sort)=>rows.filter(p=>matcher(p,view,q,albums)).sort((a,b)=>((sort==='name'?a.name.localeCompare(b.name):sort==='old'?a.date-b.date:b.date-a.date)||a.id.localeCompare(b.id)));
const eq=(a,b)=>a.length===b.length&&a.every((r,i)=>r.id===b[i].id);
const start=Date.now(),first=index.page(rows,albums,'all','needle','new'),buildMs=Date.now()-start,stats={...index.stats};
const startWarm=Date.now(),warm=index.page(rows,albums,'all','IMG_054321','new'),warmMs=Date.now()-startWarm,warmStats={...index.stats};
const checks=[
 ['100k selective parity',()=>first.total===baseline('all','needle','new').length],
 ['selective candidate reduction',()=>stats.candidates<rows.length/10],
 ['warm selective parity',()=>eq(warm.rows,baseline('all','IMG_054321','new'))],
 ['warm index not rebuilt',()=>index.rows===rows&&index.stats.builds===1],
 ['one and two character fallback',()=>eq(index.result(rows,albums,'all','ig','old'),baseline('all','ig','old'))&&eq(index.result(rows,albums,'all','j','old'),baseline('all','j','old'))],
 ['album name substring',()=>eq(index.result(rows,albums,'all','family','name'),baseline('all','family','name'))],
 ['trash parity',()=>eq(index.result(rows,albums,'trash','IMG','new'),baseline('trash','IMG','new'))],
 ['favorites parity',()=>eq(index.result(rows,albums,'favorites','folder/1','old'),baseline('favorites','folder/1','old'))],
 ['stable page ordering',()=>{const p=index.page(rows,albums,'all','','new',10,37);return eq(p.rows,baseline('all','','new').slice(370,407))}],
 ['cache bounded',()=>index.cache.size<=4],
 ['album rename invalidates',()=>{const next=new Map([['a',{name:'Renamed'}]]);return index.page(rows,next,'all','Renamed','new').total>0&&index.page(rows,next,'all','Family','new').total===0}],
 ['edits invalidate',()=>{const next=rows.slice(0,100);next[1]={...next[1],tags:['unique-tag']};return index.page(next,albums,'all','unique-tag','new').total===1}],
 ['budget overflow exact',()=>{const limited=new IndexedLibraryView(matcher,searchText,{maxPostings:10,maxTerms:5,maxText:80,maxRowText:24});const subset=rows.slice(0,1000);return limited.page(subset,albums,'all','needle','new').total===subset.filter(p=>matcher(p,'all','needle',albums)).length&&limited.stats.overflow>0&&limited.stats.postings<=10}],
 ['unicode and long text parity',()=>{const subset=[{...rows[1],name:'Café-東京-'+ 'x'.repeat(6000)}];return index.page(subset,albums,'all','東京','new').total===1&&index.stats.overflow===1}]
];

for(const [name,fn] of checks)test(name,()=>assert.equal(fn(),true));
console.log(JSON.stringify({buildMs,warmMs,stats,warmStats}));
