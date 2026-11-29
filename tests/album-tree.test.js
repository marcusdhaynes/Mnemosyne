import test from 'node:test';
import assert from 'node:assert/strict';
import {validateAlbums,albumPath,orderedAlbums,albumMutation,removeAlbumMembership} from '../web/album-tree.js';

const initial=[{id:'a',name:'Family'},{id:'b',name:'Trips',parentId:'a'},{id:'c',name:'2026',parentId:'b'},{id:'d',name:'Work'}];
const photo={id:'photo',albums:['b','d'],primary:'b',favorite:true};
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const checks=[
 ['nested path',()=>albumPath(validateAlbums(initial),'c')==='Family / Trips / 2026'],
 ['tree order',()=>equal(orderedAlbums(initial).map(x=>x.id),['a','b','c','d'])],
 ['create nested',()=>albumPath(validateAlbums(albumMutation(initial,{type:'save',id:'e',create:true,name:'Beach',parentId:'c'}).albums),'e')==='Family / Trips / 2026 / Beach'],
 ['rename stable identity',()=>albumMutation(initial,{type:'save',id:'b',name:'Travel',parentId:'a'}).albums.find(x=>x.id==='b').name==='Travel'],
 ['move subtree',()=>albumPath(validateAlbums(albumMutation(initial,{type:'save',id:'b',name:'Trips',parentId:'d'}).albums),'c')==='Work / Trips / 2026'],
 ['delete promotes child',()=>albumPath(validateAlbums(albumMutation(initial,{type:'delete',id:'b'}).albums),'c')==='Family / 2026'],
 ['preserve other memberships',()=>equal(removeAlbumMembership(photo,'b'),{...photo,albums:['d'],primary:'d'})],
 ['unfiled after final membership',()=>removeAlbumMembership({...photo,albums:['b']},'b').primary===null],
 ['allow same name in separate parent',()=>albumMutation(initial,{type:'save',id:'e',create:true,name:'Trips',parentId:'d'}).albums.length===5],
 ['legacy flat name retained',()=>albumPath(validateAlbums([{id:'old',name:'Legacy / Flat'}]),'old')==='Legacy / Flat']
];
const rejects=[
 ['cycle',()=>albumMutation(initial,{type:'save',id:'a',name:'Family',parentId:'c'})],
 ['self parent',()=>albumMutation(initial,{type:'save',id:'a',name:'Family',parentId:'a'})],
 ['missing parent',()=>albumMutation(initial,{type:'save',id:'e',create:true,name:'New',parentId:'missing'})],
 ['duplicate sibling',()=>albumMutation(initial,{type:'save',id:'e',create:true,name:'trips',parentId:'a'})],
 ['promotion collision',()=>albumMutation([...initial,{id:'e',name:'2026',parentId:'a'}],{type:'delete',id:'b'})],
 ['stale editor',()=>albumMutation(initial,{type:'save',id:'missing',name:'Stale',parentId:null})]
];

for(const [name,fn] of checks)test(name,()=>assert.equal(fn(),true));
for(const [name,fn] of rejects)test(name,()=>assert.throws(fn));
