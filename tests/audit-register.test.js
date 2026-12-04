import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {checkRegister,checkGate} from '../tools/check-audit-register.mjs';
const original=JSON.parse(readFileSync('docs/audit-register.json','utf8'));
test('all original 125 requirements and priority totals retained',()=>{const r=checkRegister(original);assert.equal(r.total,125);assert.deepEqual(r.counts,{P0:73,P1:43,P2:9});assert.ok(r.verified>=1)});
test('reject missing and duplicate requirements',()=>{const r=structuredClone(original);r.requirements.pop();assert.throws(()=>checkRegister(r));r.requirements.push(r.requirements[0]);assert.throws(()=>checkRegister(r))});
test('no unsupported verified status',()=>{const r=structuredClone(original);r.requirements[0].status='verified';assert.throws(()=>checkRegister(r))});
test('native release remains fully gated and browser hotfix requires qualified baseline and web tests',()=>{const w=readFileSync('.github/workflows/verify.yml','utf8');assert.doesNotThrow(()=>checkGate(w));assert.throws(()=>checkGate(w.replace('needs: [qualify-release]','needs: [web]')));assert.throws(()=>checkGate(w.replace('needs: [web, qualify-web-hotfix]','needs: [web]')));assert.throws(()=>checkGate(w.replace('git diff --quiet "$BASELINE" "$GITHUB_SHA" -- mobile','true')))});

test('parallel browser gates cannot skip shards or drop tests',()=>{const w=readFileSync('.github/workflows/verify.yml','utf8');assert.throws(()=>checkGate(w.replace('needs: [web-preflight, web-browser]','needs: [web-preflight]')));assert.throws(()=>checkGate(w.replace('shard: [0, 1, 2]','shard: [0, 1]')));assert.throws(()=>checkGate(w.replace('            tests/browser_scale_test.py\n','')));assert.throws(()=>checkGate(w.replace('i+=3','i+=4')))});
