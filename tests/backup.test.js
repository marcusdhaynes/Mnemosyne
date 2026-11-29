import test from 'node:test';
import assert from 'node:assert/strict';
import {encodeBackup,decodeBackup,validateManifest,MAX_BACKUP} from '../web/backup.js';
import {sha256} from '../web/fingerprint.js';
const original=new Blob(['original bytes'],{type:'image/png'}),thumb=new Blob(['preview'],{type:'image/webp'});
const id=await sha256(original);
const photo={id,name:'memory.png',size:original.size,type:original.type,date:123,dateSource:'import',imported:456,sources:[{label:'Folder',path:'memory.png'}],albums:['a'],primary:'a',tags:['person:Alex'],favorite:true,trashed:true,kind:'photo',durationMs:null,width:null,height:null};
const snapshot={albums:[{id:'a',name:'Memories'}],items:[{photo,original,thumb}]};
test('round trip preserves original bytes, thumbnail, metadata and album',async()=>{
 const decoded=await decodeBackup(await encodeBackup(snapshot));
 assert.deepEqual(decoded.albums,snapshot.albums);assert.deepEqual(decoded.items[0].photo,photo);
 assert.equal(await decoded.items[0].original.text(),await original.text());assert.equal(await decoded.items[0].thumb.text(),await thumb.text());
});
test('wrong original fails export',async()=>assert.rejects(encodeBackup({...snapshot,items:[{photo,original:new Blob(['incorrect byte']),thumb}]})));
test('tampered original fails restore',async()=>{const b=await encodeBackup(snapshot),n=b.size-original.size-thumb.size;await assert.rejects(decodeBackup(new Blob([b.slice(0,n),new Uint8Array([0]),b.slice(n+1)])),/Original checksum/)});
test('tampered thumbnail fails restore',async()=>{const b=await encodeBackup(snapshot);await assert.rejects(decodeBackup(new Blob([b.slice(0,b.size-1),'X'])),/Thumbnail checksum/)});
test('tampered manifest fails restore',async()=>{const b=await encodeBackup(snapshot);await assert.rejects(decodeBackup(new Blob([b.slice(0,76),'X',b.slice(77)])),/metadata checksum/)});
test('truncated and trailing archives rejected',async()=>{const b=await encodeBackup(snapshot);await assert.rejects(decodeBackup(b.slice(0,b.size-1)));await assert.rejects(decodeBackup(new Blob([b,'x'])))});
test('invalid membership and duplicate albums rejected',async()=>{await assert.rejects(encodeBackup({...snapshot,albums:[]}));await assert.rejects(encodeBackup({...snapshot,albums:[...snapshot.albums,...snapshot.albums]}))});
test('oversized manifest payload rejected',()=>assert.throws(()=>validateManifest({format:1,albums:[],entries:[]},MAX_BACKUP+1)));
test('empty library round trips',async()=>assert.deepEqual(await decodeBackup(await encodeBackup({albums:[],items:[]})),{albums:[],items:[]}));

test('nested album hierarchy survives backup restore and cycles fail',async()=>{
 const albums=[{id:'a',name:'Memories'},{id:'child',name:'Trips',parentId:'a'},{id:'other',name:'Trips'}];
 const restored=await decodeBackup(await encodeBackup({...snapshot,albums}));
 assert.deepEqual(restored.albums,albums);
 await assert.rejects(encodeBackup({...snapshot,albums:[{id:'a',name:'Memories',parentId:'child'},{id:'child',name:'Trips',parentId:'a'}]}),/descendant/);
});
