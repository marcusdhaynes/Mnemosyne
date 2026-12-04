# Mnemosyne CI/CD completion register

Round 4 — 2026-12-03 (US Eastern). Scope: Universal GitHub CI/CD Master Directive + Continuous Development & Completion Directive. This is the authoritative tracked checklist; do not delete tasks or relax acceptance criteria. Register is stored on the dedicated `ci-completion-register` branch to keep the active main qualification untouched; documentation-only updates on this branch use [skip ci], not on application or deployment changes. Each category has four equally weighted measurable requirements. Only VERIFIED contributes credit; pending, unverified and blocked contribute zero. Evidence must be refreshed when relevant code/config changes. No N/A exclusions currently. New discovered requirements must be recorded and scoring adjusted transparently; no arbitrary completion claims.

Baseline: `c0a0aab013299d87ab793a3a545c26ee1556e443`, [successful run 47236833101](https://github.com/marcusdhaynes/Mnemosyne/actions/runs/47236833101), 29m37s (creation to last update). Optimized: `fe30e834fcf10ae0597651a452659be09d0cb104`, [active run 47242534796](https://github.com/marcusdhaynes/Mnemosyne/actions/runs/47242534796). Previous failed run [47159206169](https://github.com/marcusdhaynes/Mnemosyne/actions/runs/47159206169). Previous verified score: 35.00%. Current verified score: **36.25%**. Round gain: 1.25 percentage points. Totals: 20 verified, 23 unverified, 8 pending, 1 blocked.

| Category | Weight | Verified | Completion | Contribution |
|---|---:|---:|---:|---:|
| Comprehensive Infrastructure Audit | 5% | 2/4 | 50% | 2.50 |
| Root-Cause Failure Resolution | 15% | 1/4 | 25% | 3.75 |
| Build Speed Optimization | 15% | 2/4 | 50% | 7.50 |
| Independent Platform Qualification | 10% | 1/4 | 25% | 2.50 |
| Test Reliability and Coverage | 10% | 2/4 | 50% | 5.00 |
| Infrastructure Resilience and Recovery | 10% | 0/4 | 0% | 0.00 |
| Dependency and Toolchain Stability | 5% | 0/4 | 0% | 0.00 |
| Queue and Concurrency Management | 5% | 1/4 | 25% | 1.25 |
| Artifact and Release Management | 5% | 2/4 | 50% | 2.50 |
| Live Deployment and Cache Verification | 5% | 1/4 | 25% | 1.25 |
| Security and Permission Integrity | 5% | 2/4 | 50% | 2.50 |
| Application Preservation Verification | 5% | 3/4 | 75% | 3.75 |
| Rollback and Regression Prevention | 5% | 3/4 | 75% | 3.75 |

## Tasks

### Comprehensive Infrastructure Audit (5%)

| ID | Priority | Requirement | Acceptance criterion | Status | Implementation / verification evidence | Commit / run | Remaining |
|---|---|---|---|---|---|---|---|
| AUD-01 | P0 | Inventory all workflows, jobs, gates and toolchain | Inspect all current workflow files and record job graph, publish gates and toolchain | VERIFIED | Only verify.yml exists; inspected complete YAML including web, native matrix, qualification, Pages and beta publication | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | None for inventory |
| AUD-02 | P0 | Inspect failure and cancellation history | Read recent successful, failed, cancelled and active runs; identify first failing step | VERIFIED | Recent eight runs inspected; old browser selector failure traced to job 144449338666; five superseded runs identified | 04e9e91d2809b9c8f8b0e73b7e91492f1c5db674 / run 47159206169; c0a0aab013299d87ab793a3a545c26ee1556e443 / run 47236833101 | None for sampled history |
| AUD-03 | P1 | Audit dependency manifests, lockfiles, build/packaging and external dependencies | Inventory all applicable manifests, versions, caches, scripts and external endpoints; evaluate reproducibility | UNVERIFIED | Workflow, asset staging, release scripts and partial package metadata inspected | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Full manifest/toolchain audit |
| AUD-04 | P0 | Audit permissions, Pages configuration and branch/release protection | Verify effective permissions and configuration, not just declarations | UNVERIFIED | Scoped YAML permissions and existing deployment destination inspected | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Effective settings and protections not verified |

### Root-Cause Failure Resolution (15%)

| ID | Priority | Requirement | Acceptance criterion | Status | Implementation / verification evidence | Commit / run | Remaining |
|---|---|---|---|---|---|---|---|
| ROOT-01 | P0 | Correct obsolete import selector failure | Replacement acceptance test passes and release workflow succeeds | VERIFIED | Browser acceptance test repaired; exact corrective commit full run succeeded | c0a0aab013299d87ab793a3a545c26ee1556e443 / run 47236833101 | None for known obsolete selector |
| ROOT-02 | P0 | Resolve active workflow failures | Inspect each new failed job and demonstrate its resolution without bypassing checks | PENDING | Repeat qualification run completed successfully, including all five native jobs and aggregate; main run still reports in progress with no failed jobs returned | fe30e834fcf10ae0597651a452659be09d0cb104 / runs 47243659629, 47242534796 | Main terminal outcome and candidate qualification needed |
| ROOT-03 | P1 | Resolve recurrent cancellation/queue inefficiency | Prove superseded verification does not consume redundant runners or interrupt publication | UNVERIFIED | Consolidated candidate removes obsolete cancellation job and excludes tracking branch; no live change yet | c44f5cc1fe19b571ef98f0e2c518fdaaf62c4a34 / run 47243659629 diagnosis | Measure safe supersession after applying |
| ROOT-04 | P0 | Separate genuine application defects from CI failures | Classify every remaining failure with logs; leave application defects untouched | UNVERIFIED | Known prior import test classified; remaining platform/infrastructure audit incomplete | 04e9e91d2809b9c8f8b0e73b7e91492f1c5db674 / run 47159206169 | Complete cross-platform failure review |

### Build Speed Optimization (15%)

| ID | Priority | Requirement | Acceptance criterion | Status | Implementation / verification evidence | Commit / run | Remaining |
|---|---|---|---|---|---|---|---|
| SPEED-01 | P0 | Establish total workflow baseline | Record exact revision, successful workflow wall time and timestamp source | VERIFIED | Run created 00:31:13Z and updated 01:00:50Z; 1777 seconds | c0a0aab013299d87ab793a3a545c26ee1556e443 / run 47236833101 | None for aggregate baseline; separate timings below |
| SPEED-02 | P0 | Parallel browser tests and reuse verified staged assets | All 45 scripts run across three mandatory shards using same-revision artifacts; successful execution | VERIFIED | All three same-SHA browser shards passed; logs enumerate 15 distinct scripts each; web aggregate and preflight passed; downloads use exact-SHA assets | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47243659629 (same revision; documentation branch), jobs 144741314450, 144741314457, 144741314634; aggregate 144742520157 | Main run still active; end-to-end speed tracked separately |
| SPEED-03 | P1 | Optimize cache, dependency installs, compiler reuse and affected-platform routing | Audit cache keys and hit rates; eliminate proven redundant work while preserving coverage | PENDING | Both baseline and repeat iOS jobs hit Flutter SDK and pub caches. Simulator acceptance dominates long iOS job. Staged candidate overlaps asynchronous simulator boot with generic simulator compilation, records phase timings, retains bootstatus and full integration tests; local mocked helper checks passed | 172fa966d28dfa708a0fc1b4f62def76e5d18755 / baseline job 144718021472; repeat job 144740749943 | Actual macOS runner qualification, cache audit and platform routing still required |
| SPEED-04 | P0 | Benchmark end-to-end improvement and runner consumption | Compare queue, cold/warm, test, build, packaging, deploy, commit-to-live and runner-seconds across equivalent repeated runs | UNVERIFIED | Baseline job and repeat timings recovered: qualification wall time 1558 s vs 931 s; baseline includes publication separately; iOS job 1546 vs 754 s, both Flutter caches hit; not controlled, main not terminal | fe30e834fcf10ae0597651a452659be09d0cb104 / runs 47236833101, 47243659629, 47242534796 | Cold/warm comparison, repeat same-condition runs, commit-to-live and runner consumption evidence still required |

### Independent Platform Qualification (10%)

| ID | Priority | Requirement | Acceptance criterion | Status | Implementation / verification evidence | Commit / run | Remaining |
|---|---|---|---|---|---|---|---|
| PLAT-01 | P0 | Preserve full native release qualification | All five native packages and exact-SHA release gate succeed | VERIFIED | Baseline succeeded; published beta lists five platform packages plus qualification and checksums | c0a0aab013299d87ab793a3a545c26ee1556e443 / run 47236833101 | Existing beta scope only; no signing claim |
| PLAT-02 | P0 | Preserve scoped independent web qualification | Prove unchanged native scope and mandatory web checks; exercise eligible and ineligible paths | UNVERIFIED | Existing narrow hotfix guard retained; static gate validation added | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Exercise both cases |
| PLAT-03 | P1 | Avoid unrelated platform rebuilds | Prove affected-platform analysis and shared-dependency invalidation; no skipped necessary checks | UNVERIFIED | Native matrix still starts for every push | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Design safe scope routing |
| PLAT-04 | P0 | Validate each existing platform and distribution route | Verify actual artifacts and applicable signing/simulator/device requirements without changing architecture | UNVERIFIED | Baseline beta release available; iOS explicitly unsigned | c0a0aab013299d87ab793a3a545c26ee1556e443 / run 47236833101 | Latest optimized build, physical-device and distribution qualification as applicable |

### Test Reliability and Coverage (10%)

| ID | Priority | Requirement | Acceptance criterion | Status | Implementation / verification evidence | Commit / run | Remaining |
|---|---|---|---|---|---|---|---|
| TEST-01 | P0 | Retain browser and native regression coverage | Inventory all 45 browser scripts, confirm exactly once execution and native checks retained | VERIFIED | All 45 unique scripts present in three successful shard logs; native job definitions preserved; four main native jobs passed, iOS remains in progress | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47243659629 (same revision; documentation branch), jobs 144741314450, 144741314457, 144741314634; aggregate 144742520157; main 47242534796 | Full platform qualification tracked separately |
| TEST-02 | P0 | Correct stale expectations without lowering test strength | Known obsolete import selector replaced by direct import, protected folder and cancellation checks; successful run | VERIFIED | Corrective baseline passed full workflow | c0a0aab013299d87ab793a3a545c26ee1556e443 / run 47236833101 | None for identified test |
| TEST-03 | P1 | Replace fragile readiness and timing assumptions | Use bounded readiness checks and deterministic fixtures; verify repeated execution | PENDING | Existing readiness polling successful on repeat web qualification. New iOS test-only helper overlaps boot/compile and retains bootstatus before device interaction; mocked order, phase timing and three failure cases passed | 172fa966d28dfa708a0fc1b4f62def76e5d18755 / local mocked helper; repeat 47243659629 | Actual iOS run and broader timing audit pending |
| TEST-04 | P0 | Audit test completeness and regression coverage | Review all required test suites and failure modes, including negative tests and release gate integrity | UNVERIFIED | Existing audit gate and new negative checks inspected | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Full coverage audit and repeat qualification |

### Infrastructure Resilience and Recovery (10%)

| ID | Priority | Requirement | Acceptance criterion | Status | Implementation / verification evidence | Commit / run | Remaining |
|---|---|---|---|---|---|---|---|
| RES-01 | P1 | Bound test-server startup and cleanup | Health checks, bounded startup, process cleanup and failure logs verified | PENDING | Readiness polling, trap cleanup and shard logs committed | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Run evidence |
| RES-02 | P1 | Bound external dependency and artifact retries | Classify transient errors and verify bounded retry/backoff, no deterministic failure masking | UNVERIFIED | Consolidated candidate retains bounded Pages readiness recovery for missing metadata, transient HTTP errors and request timeouts | 172fa966d28dfa708a0fc1b4f62def76e5d18755 / detached | Actual Pages recovery and other external dependency retries |
| RES-03 | P1 | Recover emulator, runner and cache failures safely | Verify bounded recovery and useful diagnostics without skipping real errors | UNVERIFIED | Existing emulator and failure evidence steps inspected | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Fault-injection/repeat evidence |
| RES-04 | P0 | Prevent hangs and classify errors | All critical jobs/steps have appropriate timeouts and distinguish infrastructure from correctness failures | UNVERIFIED | Web/native timeouts exist; publication and diagnostics review pending | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Complete timeout audit |

### Dependency and Toolchain Stability (5%)

| ID | Priority | Requirement | Acceptance criterion | Status | Implementation / verification evidence | Commit / run | Remaining |
|---|---|---|---|---|---|---|---|
| DEP-01 | P1 | Pin runtime/compiler versions | Verify reproducible versions across applicable jobs and local environment | UNVERIFIED | Node 22.16.0, Python 3.12, Flutter 3.50.1 specified | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Exact Python and other toolchain/dependency review |
| DEP-02 | P0 | Audit dependencies and vulnerabilities | Review lockfiles and current security results; no forced upgrades or suppressed findings | UNVERIFIED | No comprehensive vulnerability audit retrieved | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Dependency security evidence |
| DEP-03 | P1 | Modernize and pin workflow actions | Verify compatible immutable revisions and migrate deprecated actions without behavior change | UNVERIFIED | Actions v4/v5 and other mutable tags remain | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Verified version mapping and upgrade tests |
| DEP-04 | P1 | Reproducible asset and dependency provisioning | Pin/verify external assets, cache inputs, install versions and provenance | UNVERIFIED | OCR packages pinned; vision provenance emitted; Playwright unpinned | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Audit and test integrity pinning |

### Queue and Concurrency Management (5%)

| ID | Priority | Requirement | Acceptance criterion | Status | Implementation / verification evidence | Commit / run | Remaining |
|---|---|---|---|---|---|---|---|
| QUEUE-01 | P1 | Consolidate CI changes | Verify optimization is a single main commit with no unrelated edits | VERIFIED | Compare API reports one commit and three infrastructure files only | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | None for optimization round |
| QUEUE-02 | P0 | Safe cancellation and publication ordering | Prove supersession cannot interrupt publication or allow old builds to overwrite newer output | PENDING | Consolidated candidate retains serialized publication, current-main guard and non-cancelling concurrency; includes earlier local guard tests | 172fa966d28dfa708a0fc1b4f62def76e5d18755 / detached; main unchanged | Apply after active main qualification; concurrent publication integration verification |
| QUEUE-03 | P1 | Reduce redundant runs from documentation and unrelated paths | Scope changes safely without weakening any required checks | PENDING | Consolidated candidate excludes dedicated tracking branch push CI, retains PR/manual and other branch triggers | 172fa966d28dfa708a0fc1b4f62def76e5d18755 / detached | Apply and verify route; other path routing remains open |
| QUEUE-04 | P1 | Measure queue and runner utilization | Collect comparable job start/end and queue times; establish actual reductions | UNVERIFIED | Recent cancellation pattern documented | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Per-job timing API and repeat runs |

### Artifact and Release Management (5%)

| ID | Priority | Requirement | Acceptance criterion | Status | Implementation / verification evidence | Commit / run | Remaining |
|---|---|---|---|---|---|---|---|
| ART-01 | P0 | Exact revision and complete release inventory | Verify published baseline beta has five packages, qualification, checksum file and SHA-256 digest metadata | VERIFIED | GitHub Releases API returned seven uploaded assets with SHA-256 digests; target commit exact | c0a0aab013299d87ab793a3a545c26ee1556e443 / run 47236833101 | Baseline metadata scope |
| ART-02 | P0 | Verify package integrity before publication | Confirm aggregate qualification and server digest checks ran successfully | VERIFIED | Baseline full workflow success and published beta; workflow validates all five and remote digests before publishing | c0a0aab013299d87ab793a3a545c26ee1556e443 / run 47236833101 | New build evidence pending |
| ART-03 | P1 | Prevent artifact availability races and premature expiration | Verify artifact availability before consumption, retry only transient errors and enforce correct retention | PENDING | Consolidated candidate retains bounded Pages exact-run artifact visibility check and its six prior local regression cases | 172fa966d28dfa708a0fc1b4f62def76e5d18755 / detached | Verify real Pages propagation and native artifact/retention audit |
| ART-04 | P0 | Verify actual downloads/update behavior | Retrieve exact released bytes, check digest and exercise existing distribution/update route | UNVERIFIED | API metadata only; binary download not tested | c0a0aab013299d87ab793a3a545c26ee1556e443 / run 47236833101 | Independent download/update evidence |

### Live Deployment and Cache Verification (5%)

| ID | Priority | Requirement | Acceptance criterion | Status | Implementation / verification evidence | Commit / run | Remaining |
|---|---|---|---|---|---|---|---|
| LIVE-01 | P0 | Preserve live revision and service-worker stamp gate | Exact expected build-info and cache revision checked by mandatory deploy steps | VERIFIED | Baseline full workflow success; deploy verification script validates expected revision and cache stamp | c0a0aab013299d87ab793a3a545c26ee1556e443 / run 47236833101 | Baseline CI evidence, not fresh live read |
| LIVE-02 | P0 | Independently verify current publicly served revision | Retrieve live build metadata and worker stamp and confirm actual published commit | BLOCKED | Fresh independent retrieval of build-info.js and sw.js returned inaccessible; baseline workflow had succeeded | fe30e834fcf10ae0597651a452659be09d0cb104 / main 47242534796 pending | Independent live endpoint access remains unavailable |
| LIVE-03 | P0 | Confirm optimized live deployment and no stale overwrite | New exact-SHA build must be published and verified | PENDING | Latest optimized run active | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Await qualified publication |
| LIVE-04 | P1 | Verify routing, assets, cache refresh and local-data preservation | Exercise production startup and refresh with non-destructive synthetic data; verify existing URL/domain | UNVERIFIED | Prior cache bump and rollback tests retained | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Fresh browser/live acceptance |

### Security and Permission Integrity (5%)

| ID | Priority | Requirement | Acceptance criterion | Status | Implementation / verification evidence | Commit / run | Remaining |
|---|---|---|---|---|---|---|---|
| SEC-01 | P0 | Preserve mandatory security and correctness gates | Verify no security checks removed, aggregate release remains enforced | VERIFIED | Compare shows only CI parallelization and stronger gate tests; native and release requirements retained | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Runtime requalification separately tracked |
| SEC-02 | P0 | Audit least-privilege permissions and credential handling | Review effective workflow token scopes, protected settings, secrets use and exposure risk | UNVERIFIED | Contents read default; scoped actions/pages/id-token/contents write reviewed | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Effective settings and secrets handling audit |
| SEC-03 | P0 | Verify dependency and supply-chain security | Run applicable security checks, resolve compatible vulnerabilities or report application blocker | UNVERIFIED | No full audit result retrieved | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Security evidence |
| SEC-04 | P1 | No unauthorized costs and external changes | Confirm no paid services or changes to billing, hosting, domains or credentials | VERIFIED | Three-file infrastructure diff contains no paid service, hosting or billing changes; no external configuration changed in this round | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Measure runner consumption before cost claims |

### Application Preservation Verification (5%)

| ID | Priority | Requirement | Acceptance criterion | Status | Implementation / verification evidence | Commit / run | Remaining |
|---|---|---|---|---|---|---|---|
| PRES-01 | P0 | Prove infrastructure-only diff | Compare entire main optimization diff against pre-overhaul baseline; zero application/asset changes | VERIFIED | Compare API: verify.yml, check-audit-register.mjs and audit-register.test.js only | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | None for current diff |
| PRES-02 | P0 | Preserve intended behavior and appearance | Run existing UI, native and browser acceptance against optimized revision | VERIFIED | Same exact optimized revision passed complete web aggregate, all five native jobs and aggregate release qualification on tracking branch; application source and assets unchanged | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47243659629; aggregate 144748632573 | Runtime evidence for new staged candidate remains pending |
| PRES-03 | P0 | Preserve user data, schema and preferences | Verify no modifications to production data/schema; run persistence and rollback checks | VERIFIED | No application/database files or production data touched; optimized exact-SHA browser rollback, migration, durable import persistence and backup tests passed | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47243659629 jobs 144741314450, 144741314457, 144741314634 | Final production/live acceptance remains separate |
| PRES-04 | P0 | Preserve integrations, architecture and distribution | Compare changes and qualify existing endpoints and package formats | UNVERIFIED | No app source or hosting edits; fresh live and platform checks pending | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | End-to-end qualification |

### Rollback and Regression Prevention (5%)

| ID | Priority | Requirement | Acceptance criterion | Status | Implementation / verification evidence | Commit / run | Remaining |
|---|---|---|---|---|---|---|---|
| ROLL-01 | P0 | Preserve historical checkpoints | Confirm workflow uses exact original rollback fixture revisions and no release/tag overwritten | VERIFIED | Original three historical fixture SHAs retained; previous beta releases still listed; no tag mutation performed | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796; c0a0aab013299d87ab793a3a545c26ee1556e443 / run 47236833101 | None for preservation |
| ROLL-02 | P0 | Exercise rollback and data recovery | Run rollback rehearsal, legacy migration and backup acceptance after optimization | VERIFIED | Same-SHA browser shard logs show successful rollback rehearsal (schema upgrade, unsafe downgrade refusal, archive restore), legacy migration and backup tests; aggregate passed | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47243659629 (same revision; documentation branch), jobs 144741314450, 144741314457, 144741314634; aggregate 144742520157 | Fresh main deployment still pending |
| ROLL-03 | P0 | Prevent regression of qualification gate | New negative tests reject missing shards, test inventory or incorrect stride; verify execution | VERIFIED | New gate checks included in successful npm/node preflight on main and same-SHA tracking-branch run; existing mandatory gate retained | fe30e834fcf10ae0597651a452659be09d0cb104 / main job 144736655188; branch preflight 144740749108 | New publication guard separately pending |
| ROLL-04 | P0 | Final repeat qualification and recovery documentation | Complete repeat runs, prove failure-safe publication, document recovery and final acceptance evidence | UNVERIFIED | Previous full success; optimized run active | c0a0aab013299d87ab793a3a545c26ee1556e443 / run 47236833101; fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Final repeat runs and recovery documentation |

## Performance baseline and comparison

| Metric | Baseline | Optimized |
|---|---|---|
| Workflow creation to last update | 1777 s | Pending |
| Workflow-level queue time | Created and started timestamps identical at returned precision | Same at returned precision; per-job queue unknown |
| Cold-cache build time | Not measured | Not measured |
| Warm-cache build time | Not measured | Not measured |
| Test, packaging, deployment phase durations | Job list request timed out | Pending |
| Commit-to-live publication | Not independently measured | Pending |
| Aggregate runner-seconds | Not measured | Pending |
| Browser script distribution | 45 sequential | 3 x 15 executed successfully on same-SHA branch run |

Release inventory: [baseline beta](https://github.com/marcusdhaynes/Mnemosyne/releases/tag/beta-0.4.8-30-c0a0aab01329) contains five native packages and two evidence assets. iOS unsigned; do not claim physical-device signing. Public build-info.js and sw.js were inaccessible to the independent retrieval tool. No app files, data, credentials, release tags, checkpoints or billing settings modified in this round. Current main is not changed by this register. Next: inspect run 47242534796 terminal results, collect phase and runner times, repair actual failures, then audit cache/action pins and safe publication ordering without changing the application. Final acceptance requires all applicable tasks verified, repeated runs, actual live evidence and no open blockers.


## Round 2 evidence and implementation

- Main run 47242534796 still active: web preflight, browser shards 1/2, Windows/macOS/Linux/Android passed; iOS and shard 0 active at inspection. Publication not confirmed.
- Same-revision [tracking branch run 47243659629](https://github.com/marcusdhaynes/Mnemosyne/actions/runs/47243659629): web preflight, all three browser shards and aggregate passed. Inspected all 45 script groups, exactly 15 per shard, no duplicate scripts. Individual shard logs spanned approximately 112, 75 and 86 seconds including setup/cleanup (first to last log timestamps); these are not a comparable baseline speed measurement or total runner consumption.
- Redundant tracking-branch run revealed branch creation itself triggers full CI. Prepared [infrastructure candidate 7c42052](https://github.com/marcusdhaynes/Mnemosyne/commit/7c420523c6f5421db735905a56df9a9ea50c8f98) as a direct child of main fe30e834fcf10ae0597651a452659be09d0cb104, without moving main while its run is active. Candidate includes exact tracking-branch push exclusion, removal of redundant active-run cancellation and its write permission, finite Pages job timeouts, current-main checks immediately before Pages publish and beta draft creation/promotion, and negative tests for guards. Existing aggregate release gate and historical checkpoints remain unchanged. Stale draft may remain unpublished if main advances mid-release; no automatic deletion or overwrite. A head check cannot atomically lock a concurrent push, so serialized publication and concurrency behavior still require integration verification.
- Candidate comparison: exactly five CI/test files changed, no application sources/assets. Local bash syntax and mock test succeeded for matching, stale, empty, transport-error and malformed SHA. Local test and helper bytes verified against Git blob SHAs bf75855ad9397e49930004f56913845488a7e6a2 and 3444f67bcb6a3b74f1f0c963c87721011f2f910b. Candidate workflow itself has not executed; no credit for unverified queue changes.
- Next: confirm terminal main run, then fast-forward candidate only if main remains at its parent; otherwise rebase/review safely. Capture job timings and full live/qualification evidence. Do not trigger additional redundant full CI while active. No application files, data, security settings, credentials or rollback checkpoints changed.


## Round 3 evidence and implementation

- Main fe30e834fcf10ae0597651a452659be09d0cb104 still active at last inspection (run 47242534796); web preflight, shards 1/2, Windows/macOS/Linux/Android passed. iOS and shard 0 not terminal. Tracking branch run 47243659629 summary still in progress; paginated job endpoint returned successful native jobs but conflicts with the summary snapshot. Do not infer terminal release status. No new live publication verified.
- Baseline API timings (run 47236833101): web 592 s; iOS 1546 s; Android 861 s; Windows 441 s; macOS 657 s; Linux 191 s; release qualification 6 s; Pages job 123 s; beta publication 216 s. These are job wall durations, not pure compilation or billable usage. Baseline job web serial browser-script step 96 s. The apparent difference between job duration and summed step times means queue/service overhead is material or timestamps incomplete. Optimized branch run 47243659629: preflight started 01:27:51Z, web aggregate completed 01:30:37Z, 166 s elapsed (71.96% shorter than baseline web job in this single non-equivalent observation); shards 91/116/78 s respectively. Main run preflight took 468 s alone (01:19:59Z to 01:27:47Z), demonstrating substantial runner/artifact overhead variation. No controlled speedup or whole-run speedup established. Cold/warm, detailed queue times and full runner consumption remain open.
- Prepared consolidated direct child of main [c44f5cc](https://github.com/marcusdhaynes/Mnemosyne/commit/c44f5cc1fe19b571ef98f0e2c518fdaaf62c4a34); supersedes detached candidate 7c420523, preserving its safeguards. New Python readiness check uses current run ID and exact github-pages artifact name; requires unique, unexpired, nonempty artifact; eight bounded attempts, request timeout 15 seconds, exponential delay capped at 15 seconds, retries transient HTTP 429/5xx and missing metadata, fails closed on permissions errors. Both Pages jobs require this check before current-main guard and publication. Least-privilege actions:read granted only in two Pages jobs. No changes to release qualification or app source. Six local unit tests passed including immediate visibility, propagation/503, timeout, retry exhaustion, denied access, expired/empty/duplicate artifacts. Verified local test and helper bytes against Git blob IDs df5394fc7b6a3b79584dcb7c8a3afa70c28b57ff and 6d7daef7c4219b599eb60386e79d79635fe6e498. Compare API confirmed exactly seven CI/test paths: .github/workflows/verify.yml, tests/audit-register.test.js, tests/ci-publication-guard.test.sh, tests/test-wait-pages-artifact.py, tools/assert-current-main.sh, tools/check-audit-register.mjs, tools/wait-pages-artifact.py. Candidate not moved onto main to preserve active qualification. No verification credit for unexecuted GitHub changes.
- Next: recheck terminal main run; if main is still at parent and publication finished, fast-forward consolidated candidate. Verify actual deployment and artifact guard behavior, audit dependencies and optimize critical native path without weakening existing release checks. No app, data, checkpoint, billing or external account changes.


## Round 4 evidence and implementation

- Same-revision tracking-branch [run 47243659629](https://github.com/marcusdhaynes/Mnemosyne/actions/runs/47243659629) is now terminal success (creation 01:27:47Z, last update 01:43:19Z, 932 s). All five native jobs and all browser shards succeeded; release qualification job 144748632573 succeeded. Pages and beta publishing were deliberately skipped on non-main. This supports full existing platform/UI acceptance of the previous infrastructure-only revision, not a live deployment claim. Main run 47242534796 still returns in_progress (iOS and browser shard 0 active in last job snapshot); no terminal publication confirmation.
- Baseline qualification through aggregate release job (created 00:31:13Z to qualification completion 00:57:11Z) was 1558 s. Repeat tracking-branch qualification through aggregate job (01:27:47Z to 01:43:18Z) was 931 s, observed 40.24% shorter. Not a controlled benchmark; branch skips actual publication and runner conditions differ. iOS job was 1546 s baseline and 754 s repeat, observed 51.23% shorter. Baseline and repeat both logged Flutter SDK and pub cache hits. iOS simulator acceptance step from initial log group to next upload was approximately 958 s baseline, 363 s repeat; Xcode reported device compilation 169.1 s vs 76.2 s. These observations expose variability and simulator work as a major critical path, not proven causal speedup from browser sharding. Baseline web 592 s vs repeat web qualification 166 s remains observational. Cold-cache, comparable warm-cache, exact queue and billable runner consumption and live publication timings remain unverified.
- Staged [candidate 172fa96](https://github.com/marcusdhaynes/Mnemosyne/commit/172fa966d28dfa708a0fc1b4f62def76e5d18755), direct child of current main fe30e834fcf10ae0597651a452659be09d0cb104; supersedes c44f5cc while retaining all prior artifact and publication protections. Only iOS CI acceptance harness and its unit test were added to the previous seven infrastructure changes. Existing unsigned device archive verification, simulator boot and bootstatus, generic simulator build, flutter drive, persistence, launch and cleanup checks remain mandatory. Asynchronous simctl boot is initiated before generic compilation; the unchanged bootstatus call must pass before any device interaction. Reports separate simulator preparation, build, remaining boot wait and integration durations. The local reconstructed helper mock passed call order, timing, and boot/build/readiness failure propagation; actual macOS execution and complete suite not run locally. Retrieved exact helper and compared with the tested implementation. Candidate compare shows nine paths, all workflow/test tooling; mobile/tool/ios_simulator_smoke.py is a CI test harness, not application source. No changes to app code, settings, data, existing security gates, distribution channels or checkpoints. No paid service introduced. No candidate runtime credit assigned. Main remains unchanged to avoid disrupting ongoing deployment. Next: verify terminal main result, fast-forward consolidated candidate only if parent still matches, qualify actual Pages and iOS path; then address Node action deprecations, lockfile/toolchain audit and safe platform-aware scheduling.

**INCOMPLETE — 36.25%**
