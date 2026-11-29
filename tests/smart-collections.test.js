import test from 'node:test';
import assert from 'node:assert/strict';
import {validateSmart,matchesSmart,collectionMatches,smartMutation} from '../web/smart-collections.js';

const albums=new Map([['a',{id:'a',name:'Travel'}]]);
const p={id:'one',name:'Beach.jpg',tags:['trip','family'],albums:['a'],primary:'a',favorite:true,trashed:false,kind:'photo',sources:[{path:'Bali/beach.jpg'}]};
const r={id:'s1',name:'Travel favorites',base:'images',query:'bali',tags:'trip, family',favorite:'favorite'};
const [valid]=validateSmart([r]),map=new Map([[r.id,valid]]);
const checks=[
 ['matching collection',()=>matchesSmart(p,valid,albums)],
 ['missing tag excludes',()=>!matchesSmart({...p,tags:['trip']},valid,albums)],
 ['exact tag match',()=>!matchesSmart({...p,tags:['trip','family2']},valid,albums)],
 ['favorite edit updates',()=>!matchesSmart({...p,favorite:false},valid,albums)],
 ['trash excluded',()=>!matchesSmart({...p,trashed:true},valid,albums)],
 ['media type',()=>!matchesSmart({...p,kind:'video'},valid,albums)],
 ['case normalization',()=>matchesSmart({...p,tags:['TRIP','Family']},valid,albums)],
 ['additional search',()=>collectionMatches(p,'smart:s1','beach',albums,map)&&!collectionMatches(p,'smart:s1','snow',albums,map)],
 ['missing collection',()=>!collectionMatches(p,'smart:missing','',albums,map)],
 ['normal view unchanged',()=>collectionMatches(p,'album:a','beach',albums,map)],
 ['create',()=>smartMutation([],{type:'save',id:r.id,create:true,record:r}).length===1],
 ['rename stable ID',()=>smartMutation([r],{type:'save',id:r.id,record:{...r,name:'New'}})[0].id===r.id],
 ['delete definition only',()=>smartMutation([r],{type:'delete',id:r.id}).length===0&&p.albums.length===1],
 ['tag edit adds member',()=>matchesSmart({...p,tags:['trip','family','new']},valid,albums)]
];
const rejects=[
 ['duplicate ID',()=>validateSmart([r,r])],
 ['duplicate name',()=>validateSmart([r,{...r,id:'s2',name:r.name.toUpperCase()}])],
 ['recursive base',()=>validateSmart([{...r,base:'smart:s1'}])],
 ['invalid favorite',()=>validateSmart([{...r,favorite:'bad'}])],
 ['stale editor',()=>smartMutation([],{type:'save',id:r.id,record:r})],
 ['more than 50',()=>validateSmart(Array.from({length:51},(_,i)=>({...r,id:'s'+i,name:'Name '+i})))],
 ['invalid tags',()=>validateSmart([{...r,tags:Array.from({length:21},(_,i)=>'t'+i).join(',')}])]
];

for(const [name,fn] of checks)test(name,()=>assert.equal(fn(),true));
for(const [name,fn] of rejects)test(name,()=>assert.throws(fn));
