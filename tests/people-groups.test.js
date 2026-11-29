import test from 'node:test';
import assert from 'node:assert/strict';
import {personKey,validatePeopleGroups,peopleMutation,matchesPeople} from '../web/people-groups.js';

const albums=new Map(),group={id:'family',name:'Family',mode:'all',members:['Ann','Sam']},[g]=validatePeopleGroups([group]),groups=new Map([[g.id,g]]);
const p=(id,tags,more={})=>({id,name:id,tags,albums:[],sources:[],kind:'photo',trashed:false,...more});
const rows=[p('both',['person:Ann','person:Sam']),p('ann',['PERSON: ann ']),p('anna',['person:Anna']),p('sam',['person:Sam']),p('trash',['person:Ann','person:Sam'],{trashed:true}),p('ordinary',['Ann','Sam'])];
const hits=(v,map=groups)=>rows.filter(p=>matchesPeople(p,v,'',albums,map)).map(p=>p.id).join(',');
const checks=[
 ['exact person match',()=>hits('person:Ann')==='both,ann'],
 ['name prefix excluded',()=>hits('person:Anna')==='anna'],
 ['intersection',()=>hits('people:family')==='both'],
 ['union',()=>hits('people:family',new Map([['family',{...g,mode:'any'}]]))==='both,ann,sam'],
 ['unlabeled excluded',()=>!matchesPeople(rows[5],'people:family','',albums,groups)],
 ['trash excluded',()=>!matchesPeople(rows[4],'people:family','',albums,groups)],
 ['unicode normalization',()=>personKey(' E\u0301 ' )===personKey('É')],
 ['search narrows group',()=>matchesPeople(rows[0],'people:family','both',albums,groups)&&!matchesPeople(rows[0],'people:family','other',albums,groups)],
 ['missing group',()=>hits('people:missing')===''],
 ['dynamic membership',()=>matchesPeople({...rows[1],tags:['person:Ann','person:Sam']},'people:family','',albums,groups)],
 ['delete definition only',()=>peopleMutation([g],{type:'delete',id:g.id}).length===0&&rows[0].tags.length===2],
 ['edit stable ID',()=>peopleMutation([g],{type:'save',id:g.id,record:{...g,mode:'any'}})[0].id===g.id]
];
const rejects=[
 ['duplicate people',()=>validatePeopleGroups([{...group,members:['Ann',' ANN ']}])],
 ['empty group',()=>validatePeopleGroups([{...group,members:[]}])],
 ['duplicate group name',()=>validatePeopleGroups([group,{...group,id:'other',name:' FAMILY '}])],
 ['invalid mode',()=>validatePeopleGroups([{...group,mode:'maybe'}])],
 ['stale edit',()=>peopleMutation([],{type:'save',id:g.id,record:g})]
];

for(const [name,fn] of checks)test(name,()=>assert.equal(fn(),true));
for(const [name,fn] of rejects)test(name,()=>assert.throws(fn));
