import test from 'node:test';
import assert from 'node:assert/strict';
import {appendChange,changesSince,mergeChanges} from '../web/catalog-journal.js';
import {IndexedLibraryView} from '../web/indexed-library.js';

let record={head:'start',batches:[]};
record=appendChange(record,'a',['x','x']);record=appendChange(record,'b',['y','x']);
const checks=[
 ['deduplicated changes',()=>JSON.stringify(changesSince(record,'start'))==='["x","y"]'],
 ['current token',()=>changesSince(record,'b').length===0],
 ['unknown token',()=>changesSince(record,'missing')===null],
 ['full invalidation',()=>changesSince(appendChange(record,'c',null),'a')===null],
 ['expired history',()=>{let r=record;for(let i=0;i<65;i++)r=appendChange(r,'t'+i,['x']);return r.batches.length===64&&changesSince(r,'start')===null}],
 ['bounded IDs',()=>appendChange(record,'c',Array.from({length:4097},(_,i)=>String(i))).batches.at(-1).ids===null],
 ['merge updates and removes',()=>JSON.stringify(mergeChanges([{id:'x',name:'old'},{id:'y'}],[{id:'x',photo:{id:'x',name:'new'}},{id:'y',photo:null},{id:'z',photo:{id:'z'}}]))==='[{"id":"x","name":"new"},{"id":"z"}]'],
 ['unchanged array identity',()=>{const rows=[];return mergeChanges(rows,[])===rows}],
 ['overlay index preserves parity',()=>{const rows=Array.from({length:100000},(_,i)=>({id:String(i),name:'item-'+i,date:i})),a=new Map(),idx=new IndexedLibraryView(()=>true,p=>p.name);idx.page(rows,a,'all','item-54321','new');const base=idx.baseRows;const changes=[{id:'54321',photo:{id:'54321',name:'unique-new',date:54321}},{id:'1',photo:null},{id:'new',photo:{id:'new',name:'unique-new',date:100001}}];const next=mergeChanges(rows,changes);idx.update(next,a,changes);return idx.page(next,a,'all','item-54321','new').total===0&&idx.page(next,a,'all','unique-new','new').total===2&&idx.baseRows===base&&idx.stats.overlay===3}],
 ['overlay broad results',()=>{const rows=[{id:'x',name:'x',date:1},{id:'y',name:'y',date:2}],a=new Map(),idx=new IndexedLibraryView(()=>true,p=>p.name);idx.page(rows,a,'all','','new');const changes=[{id:'y',photo:null},{id:'z',photo:{id:'z',name:'z',date:3}}],next=mergeChanges(rows,changes);idx.update(next,a,changes);return idx.page(next,a,'all','','new').rows.map(x=>x.id).join(',')==='z,x'}],
 ['overlay limit full rebuild',()=>{const a=new Map(),rows=[{id:'x',name:'x',date:1}],idx=new IndexedLibraryView(()=>true,p=>p.name);idx.page(rows,a,'all','','new');const changes=Array.from({length:1001},(_,i)=>({id:'n'+i,photo:{id:'n'+i,name:'new',date:i}})),next=mergeChanges(rows,changes);idx.update(next,a,changes);return idx.baseRows===null&&idx.page(next,a,'all','new','new').total===1001}]
];

for(const [name,fn] of checks)test(name,()=>assert.equal(fn(),true));
