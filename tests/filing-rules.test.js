import test from 'node:test';
import assert from 'node:assert/strict';
import {validateRules,matchesRule,evaluateRules,previewRules,confirmEntry} from '../web/filing-rules.js';

const known=new Set(['a','b']),p={id:'one',name:'IMG.jpg',sources:[{label:'Camera',path:'Travel/Bali/IMG.jpg'}],albums:[],primary:null,tags:['trip'],favorite:false,trashed:false,kind:'photo',date:Date.parse('2026-01-02T12:00:00Z')};
const rule=(id,field,match,action,value='',enabled=true)=>({id,name:id,field,match,action,value,enabled});
const a=rule('a','path','bali','primary','a'),b=rule('b','kind','photo','primary','b'),tag=rule('tag','name','IMG','add-tags','vacation'),dep=rule('dep','tag','vacation','add-album','a');
const checks=[
 ['path',()=>matchesRule(p,a)],['name',()=>matchesRule(p,tag)],['inclusive date',()=>matchesRule(p,rule('date','date-through','2026-01-02','favorite'))],
 ['earlier date',()=>!matchesRule(p,rule('date','date-from','2026-01-03','favorite'))],
 ['camera absent',()=>!matchesRule(p,rule('cam','camera','canon','favorite'))],
 ['camera present',()=>matchesRule({...p,cameraModel:'Canon EOS'},rule('cam','camera','canon','favorite'))],
 ['disabled',()=>!matchesRule(p,{...a,enabled:false})],['trash',()=>!matchesRule({...p,trashed:true},a)],
 ['order',()=>evaluateRules(p,[a,b],known).entry.after.primary==='b'],['reverse order',()=>evaluateRules(p,[b,a],known).entry.after.primary==='a'],
 ['tag dependency',()=>evaluateRules(p,[dep,tag],known).entry.after.albums.includes('a')],
 ['idempotent',()=>{const e=evaluateRules(p,[dep,tag,a,b],known).entry;return evaluateRules({...p,...e.after},[dep,tag,a,b],known).entry===null}],
 ['preview counts',()=>{const x=previewRules([p,{...p,id:'two',kind:'video'}],[a,b],known);return x.matched===2&&x.changed===2&&x.counts.a===2&&x.counts.b===1}],
 ['preview limit',()=>{const x=previewRules(Array.from({length:1001},(_,i)=>({...p,id:String(i)})),[a],known);return x.changed===1001&&x.entries.length===1000&&x.tooMany}],
 ['confirmed entry',()=>confirmEntry(p,evaluateRules(p,[a],known).entry,[a],known).after.primary==='a']
];
const rejects=[
 ['invalid date',()=>validateRules([rule('date','date-from','2026-02-30','favorite')],known)],
 ['invalid type',()=>validateRules([rule('type','kind','audio','favorite')],known)],
 ['missing album',()=>previewRules([p],[{...a,value:'missing'}],known)],
 ['duplicate rule',()=>validateRules([a,a],known)],
 ['changed metadata',()=>confirmEntry({...p,tags:['later']},evaluateRules(p,[a],known).entry,[a],known)],
 ['changed path',()=>confirmEntry({...p,sources:[{path:'work'}]},evaluateRules(p,[a],known).entry,[a],known)],
 ['missing item',()=>confirmEntry(null,evaluateRules(p,[a],known).entry,[a],known)]
];

for(const [name,fn] of checks)test(name,()=>assert.equal(fn(),true));
for(const [name,fn] of rejects)test(name,()=>assert.throws(fn));
