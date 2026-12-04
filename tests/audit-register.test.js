import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {checkRegister,checkGate} from '../tools/check-audit-register.mjs';
const original=JSON.parse(readFileSync('docs/audit-register.json','utf8'));
test('all original 125 requirements and priority totals retained',()=>{const r=checkRegister(original);assert.equal(r.total,125);assert.deepEqual(r.counts,{P0:73,P1:43,P2:9});assert.ok(r.verified>=1)});
test('reject missing and duplicate requirements',()=>{const r=structuredClone(original);r.requirements.pop();assert.throws(()=>checkRegister(r));r.requirements.push(r.requirements[0]);assert.throws(()=>checkRegister(r))});
test('no unsupported verified status',()=>{const r=structuredClone(original);r.requirements[0].status='verified';assert.throws(()=>checkRegister(r))});
test('native release remains fully gated and browser hotfix requires qualified baseline and web tests',()=>{const w=readFileSync('.github/workflows/verify.yml','utf8');assert.doesNotThrow(()=>checkGate(w));assert.throws(()=>checkGate(w.replace('needs: [qualify-release]','needs: [web]')));assert.throws(()=>checkGate(w.replace('needs: [web, qualify-web-hotfix]','needs: [web]')));assert.throws(()=>checkGate(w.replace('run: python3 tools/select-web-hotfix.py','run: true')))});

test('parallel browser gates cannot skip shards or drop tests',()=>{const w=readFileSync('.github/workflows/verify.yml','utf8');assert.throws(()=>checkGate(w.replace('needs: [web-preflight, web-browser]','needs: [web-preflight]')));assert.throws(()=>checkGate(w.replace('shard: [0, 1, 2]','shard: [0, 1]')));assert.throws(()=>checkGate(w.replace('            tests/browser_scale_test.py\n','')));assert.throws(()=>checkGate(w.replace('i+=3','i+=4')))});

test('tracking branch and current-main publication guard cannot be removed',()=>{const w=readFileSync('.github/workflows/verify.yml','utf8');assert.throws(()=>checkGate(w.replace('branches-ignore: [ci-completion-register]','branches: [main]')));assert.throws(()=>checkGate(w.replace('bash tools/assert-current-main.sh "$GITHUB_SHA"','true')));assert.throws(()=>checkGate(w.replace('          bash tools/assert-current-main.sh "$GITHUB_SHA"\n          gh release edit','          gh release edit')))});

test('Pages publication requires exact-run artifact visibility guard',()=>{const w=readFileSync('.github/workflows/verify.yml','utf8');assert.throws(()=>checkGate(w.replace('run: python3 tools/wait-pages-artifact.py','run: true')))});

test('browser setup remains pinned and all install/test phases remain mandatory',()=>{const w=readFileSync('.github/workflows/verify.yml','utf8');assert.throws(()=>checkGate(w.replace('runs-on: ubuntu-24.04','runs-on: ubuntu-latest')));assert.throws(()=>checkGate(w.replace('playwright==1.65.3','playwright')));assert.throws(()=>checkGate(w.replace('python -m playwright install-deps chromium','true')));assert.throws(()=>checkGate(w.replace('Execute every assigned browser test','Skipped tests')))});

test('all directly invoked actions use approved immutable commits and explicit Node cache policy',()=>{const w=readFileSync('.github/workflows/verify.yml','utf8');assert.throws(()=>checkGate(w.replace('actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09','actions/checkout@v5')));assert.throws(()=>checkGate(w.replace('actions/download-artifact@37930b1c2abaa49bbe596cd826c3c89aef350131','actions/download-artifact@'+'0'.repeat(40))));assert.throws(()=>checkGate(w.replace('package-manager-cache: false','package-manager-cache: true')))});

test('browser mirror selection remains mandatory',()=>{const w=readFileSync('.github/workflows/verify.yml','utf8');assert.throws(()=>checkGate(w.replace('sudo --preserve-env=GITHUB_ACTIONS python3 tools/configure-browser-apt.py','true')))});

test('asset integrity gates are mandatory before qualification and publication',()=>{const w=readFileSync('.github/workflows/verify.yml','utf8');assert.throws(()=>checkGate(w.replace('run: python3 tools/verify-staged-assets.py --with-fixture','run: true')));assert.throws(()=>checkGate(w.replace('run: python3 tools/verify-staged-assets.py\n','run: true\n')))});

test('native dependency evidence and manifest-aware cache remain mandatory',()=>{const w=readFileSync('.github/workflows/verify.yml','utf8');assert.throws(()=>checkGate(w.replace('python tool/dependency_provenance.py --target','true #')));assert.throws(()=>checkGate(w.replace("hashFiles('mobile/pubspec.yaml', 'mobile/pubspec.lock', 'mobile/tool/bootstrap.sh', 'mobile/tool/configure.py')","hashFiles('mobile/pubspec.lock')")))});

test('web hotfix scope fixture tests cannot be omitted',()=>{const w=readFileSync('.github/workflows/verify.yml','utf8');assert.throws(()=>checkGate(w.replace('run: python3 tests/test-web-hotfix-scope.py','run: true')))});

test('native Linux provisioning remains bounded',()=>{const w=readFileSync('.github/workflows/verify.yml','utf8');assert.throws(()=>checkGate(w.replace('timeout-minutes: 15\n        run: bash ../tools/install-linux-ci-deps.sh build','run: bash ../tools/install-linux-ci-deps.sh build')));assert.throws(()=>checkGate(w.replace('run: bash ../tools/install-linux-ci-deps.sh smoke','run: true')))});

test('post-build native dependency verification remains mandatory',()=>{const w=readFileSync('.github/workflows/verify.yml','utf8');assert.throws(()=>checkGate(w.replace('run: python tool/verify_dependency_provenance.py --target','run: true #')));assert.throws(()=>checkGate(w.replace('run: python3 tests/test-post-build-dependency.py','run: true')))});

test('native skipping requires exact early scope decision',()=>{const w=readFileSync('.github/workflows/verify.yml','utf8');assert.throws(()=>checkGate(w.replace('needs: [qualify-web-hotfix]','needs: []')));assert.throws(()=>checkGate(w.replace("if: needs.qualify-web-hotfix.outputs.eligible != 'true'","if: false")));assert.throws(()=>checkGate(w.replace('run: python3 tests/test-select-web-hotfix.py','run: true')))});

test('native committed lockfile must be checked before and after acceptance',()=>{const w=readFileSync('.github/workflows/verify.yml','utf8');assert.throws(()=>checkGate(w.replace('run: git diff --exit-code -- pubspec.lock','run: true')));assert.throws(()=>checkGate(w.replace("'mobile/pubspec.lock', ",'')));assert.ok(readFileSync('mobile/tool/bootstrap.sh','utf8').includes('flutter pub get --enforce-lockfile'));assert.ok(readFileSync('mobile/pubspec.lock','utf8').includes('# Generated by pub'));});

test('native scaffolding preserves the reviewed dependency lock before enforcement',()=>{const b=readFileSync('mobile/tool/bootstrap.sh','utf8');const save=b.indexOf('cp pubspec.lock "$lock_snapshot"'),scaffold=b.indexOf('flutter create'),restore=b.indexOf('cp "$lock_snapshot" pubspec.lock'),resolve=b.indexOf('flutter pub get --enforce-lockfile');assert.ok(save>=0&&save<scaffold&&scaffold<restore&&restore<resolve);assert.ok(b.includes('Native lockfile changed during bootstrap'));});
