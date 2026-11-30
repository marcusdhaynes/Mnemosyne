import test from 'node:test';
import assert from 'node:assert/strict';
import {validatePublished,verifyPublished} from '../tools/verify-published.mjs';
const expected='a'.repeat(40),buildText='export const build = '+JSON.stringify({version:'0.2.0',commit:expected,channel:'beta',schema:2})+';\n',workerText="const CACHE='iris-shell-v35-"+expected+"';";
test('matches published commit and worker',()=>assert.equal(validatePublished({buildText,workerText,expected}).commit,expected));
test('rejects stale HTML metadata or worker',()=>{assert.throws(()=>validatePublished({buildText:buildText.replace(expected,'b'.repeat(40)),workerText,expected}));assert.throws(()=>validatePublished({buildText,workerText:"const CACHE='iris-shell-v35-local-development';",expected}))});
test('retries stale response then verifies live files',async()=>{let calls=0;const r=await verifyPublished('https://example.test/app/',expected,{attempts:2,delay:0,fetcher:async url=>{calls++;const text=url.pathname.endsWith('build-info.js')?(url.searchParams.get('verify').endsWith('-0')?buildText.replace(expected,'b'.repeat(40)):buildText):workerText;return {ok:true,text:async()=>text}}});assert.equal(r.commit,expected);assert.equal(calls,4)});
test('never accepts HTTP failure',async()=>assert.rejects(verifyPublished('https://example.test/app/',expected,{attempts:1,fetcher:async()=>({ok:false,status:404})})));
