import test from 'node:test';
import assert from 'node:assert/strict';
import {dayTime,monthBounds,monthGrid,dateMatches,suggestEvents,eventMutation,validateEvents} from '../web/timeline.js';

const albums=new Map(),ev={id:'a',name:'Trip',kind:'trip',from:'2024-02-28',through:'2024-03-01'},events=new Map([['a',ev]]);
const p=(id,date,extra={})=>({id,date:Date.parse(date),name:id,kind:'photo',tags:[],albums:[],sources:[],trashed:false,...extra});
const rows=[p('first','2024-02-28T00:00:00Z'),p('last','2024-02-29T23:59:59Z'),p('next','2024-03-01T00:00:00Z'),p('outside','2024-03-02T00:00:00Z'),p('trash','2024-02-29T00:00:00Z',{trashed:true})];
const checks=[
 ['leap month',()=>monthBounds('2024-02').days===29],['nonleap month',()=>monthBounds('2025-02').days===28],
 ['calendar counts',()=>monthGrid(rows,'2024-02').total===2&&monthGrid(rows,'2024-02').counts[28]===1],
 ['month boundary',()=>dateMatches(rows[1],'date:2024-02','',albums,events)&&!dateMatches(rows[2],'date:2024-02','',albums,events)],
 ['day inclusive',()=>dateMatches(rows[1],'date:2024-02-29','',albums,events)],
 ['event inclusive',()=>dateMatches(rows[2],'event:a','',albums,events)&&!dateMatches(rows[3],'event:a','',albums,events)],
 ['trash excluded',()=>!dateMatches(rows[4],'event:a','',albums,events)],
 ['missing event',()=>!dateMatches(rows[0],'event:missing','',albums,events)],
 ['search narrowing',()=>dateMatches(rows[0],'event:a','first',albums,events)&&!dateMatches(rows[0],'event:a','last',albums,events)],
 ['suggestion adjacent days',()=>{const x=suggestEvents(rows,'2024-02');return x.length===1&&x[0].from==='2024-02-28'&&x[0].through==='2024-02-29'&&x[0].count===2}],
 ['edit range updates',()=>{const r=eventMutation([ev],{type:'save',id:'a',record:{...ev,through:'2024-02-29'}});return !dateMatches(rows[2],'event:a','',albums,new Map([['a',r[0]]]))}],
 ['delete definition',()=>eventMutation([ev],{type:'delete',id:'a'}).length===0&&rows.length===5]
];
const rejects=[['invalid date',()=>dayTime('2024-02-30')],['invalid range',()=>validateEvents([{...ev,from:'2024-03-02'}])],['duplicate ID',()=>validateEvents([ev,ev])],['stale edit',()=>eventMutation([],{type:'save',id:'a',record:ev})]];

for(const [name,fn] of checks)test(name,()=>assert.equal(fn(),true));
for(const [name,fn] of rejects)test(name,()=>assert.throws(fn));
