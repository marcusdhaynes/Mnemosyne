import test from 'node:test';
import assert from 'node:assert/strict';
import {interpretQuery,EXAMPLES} from '../web/context-search.js';
import {validateFilter,compileFilter,needsDerived} from '../web/advanced-search.js';
const now=new Date('2026-01-15T10:00:00Z'),f=q=>interpretQuery(q,now).filter;
test('brightness and year combine visual concept and UTC interval',()=>assert.deepEqual(f('bright photos from 2024'),{from:'2024-01-01',to:'2024-12-31',kind:'images',visualConcept:'bright'}));
test('relative months cross calendar years',()=>assert.deepEqual(f('videos from last month'),{from:'2025-12-01',to:'2025-12-31',kind:'videos'}));
test('favorite landscape and explicit person',()=>assert.deepEqual(f('favorite landscape photos; with "Ann"'),{favorite:'yes',orientation:'landscape',kind:'images',people:'Ann'}));
test('document category and quoted phrase remain exact',()=>assert.deepEqual(f('receipts; containing "total due"'),{kind:'images',documentKind:'receipt',documentExpression:'"total due"'}));
test('strict date bounds and leap day',()=>{assert.deepEqual(f('photos; after 2024-02-28; before 2024-03-02'),{kind:'images',from:'2024-02-29',to:'2024-03-01'});assert.throws(()=>f('photos; on 2025-02-29'))});
test('unsupported and contradictory clauses rejected',()=>{for(const q of ['photos of dogs','photos; videos','bright photos; dark photos','photos; with "A,B"',';'])assert.throws(()=>f(q))});
test('all advertised examples produce valid filters',()=>{for(const q of EXAMPLES)assert.doesNotThrow(()=>validateFilter(f(q)))});
test('visual membership and normal metadata both required',()=>{const filter=validateFilter(f('bright photos from 2024'));assert.equal(needsDerived(filter),true);const p={id:'x',kind:'photo',date:Date.parse('2024-07-01'),tags:[]};assert.equal(compileFilter(filter)(p,new Map()),false);assert.equal(compileFilter(filter,new Set(['x']))(p,new Map()),true);assert.equal(compileFilter(filter,new Set(['x']))({...p,date:Date.parse('2023-07-01')},new Map()),false)});

test('learned subject phrase and metadata intersection',()=>{const raw=f('cats from 2024'),filter=validateFilter(raw),p={id:'cat',kind:'photo',date:Date.parse('2024-03-01'),tags:[]};assert.equal(raw.subjectConcept,'cats');assert.equal(needsDerived(filter),true);assert.equal(compileFilter(filter)(p,new Map()),false);assert.equal(compileFilter(filter,new Set(['cat']))(p,new Map()),true);assert.equal(compileFilter(filter,new Set(['dog']))(p,new Map()),false);assert.throws(()=>validateFilter({subjectConcept:'invalid'}))});
