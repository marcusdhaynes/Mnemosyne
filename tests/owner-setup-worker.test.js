import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';

test('owner OAuth landing and pairing assets bypass the library app-shell cache',async()=>{
 const events={};
 runInNewContext(await readFile(new URL('../web/sw.js',import.meta.url),'utf8'),{
  caches:{open:()=>new Promise(()=>{})},URL,self:{location:new URL('https://example.test/Mnemosyne/sw.js'),addEventListener:(event,handler)=>events[event]=handler}
 });
 for(const path of ['owner-setup.html','owner-setup.html?entry=android#authorized','owner-setup.js','owner-setup.css']){
  events.fetch({request:{method:'GET',url:'https://example.test/Mnemosyne/'+path,mode:'navigate'},
   respondWith:()=>assert.fail('owner route intercepted by app shell: '+path)});
 }
 let intercepted=false;
 events.fetch({request:{method:'GET',url:'https://example.test/Mnemosyne/',mode:'navigate'},respondWith:()=>{intercepted=true;}});
 assert.equal(intercepted,true,'ordinary library navigations retain the cache');
});
