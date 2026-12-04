# Mnemosyne CI/CD completion register

Round 1 — 2026-12-03 (US Eastern). Scope: Universal GitHub CI/CD Master Directive + Continuous Development & Completion Directive. This is the authoritative tracked checklist; do not delete tasks or relax acceptance criteria. Register is stored on the dedicated `ci-completion-register` branch to keep the active main qualification untouched; documentation-only updates on this branch use [skip ci], not on application or deployment changes. Each category has four equally weighted measurable requirements. Only VERIFIED contributes credit; pending, unverified and blocked contribute zero. Evidence must be refreshed when relevant code/config changes. No N/A exclusions currently. New discovered requirements must be recorded and scoring adjusted transparently; no arbitrary completion claims.

Baseline: `c0a0aab013299d87ab793a3a545c26ee1556e443`, [successful run 47236833101](https://github.com/marcusdhaynes/Mnemosyne/actions/runs/47236833101), 29m37s (creation to last update). Optimized: `fe30e834fcf10ae0597651a452659be09d0cb104`, [active run 47242534796](https://github.com/marcusdhaynes/Mnemosyne/actions/runs/47242534796). Previous failed run [47159206169](https://github.com/marcusdhaynes/Mnemosyne/actions/runs/47159206169). Previous verified score: not established. Current verified score: **25.00%**. First measured register, not a claimed improvement from zero. Totals: 14 verified, 28 unverified, 9 pending, 1 blocked.

| Category | Weight | Verified | Completion | Contribution |
|---|---:|---:|---:|---:|
| Comprehensive Infrastructure Audit | 5% | 2/4 | 50% | 2.50 |
| Root-Cause Failure Resolution | 15% | 1/4 | 25% | 3.75 |
| Build Speed Optimization | 15% | 1/4 | 25% | 3.75 |
| Independent Platform Qualification | 10% | 1/4 | 25% | 2.50 |
| Test Reliability and Coverage | 10% | 1/4 | 25% | 2.50 |
| Infrastructure Resilience and Recovery | 10% | 0/4 | 0% | 0.00 |
| Dependency and Toolchain Stability | 5% | 0/4 | 0% | 0.00 |
| Queue and Concurrency Management | 5% | 1/4 | 25% | 1.25 |
| Artifact and Release Management | 5% | 2/4 | 50% | 2.50 |
| Live Deployment and Cache Verification | 5% | 1/4 | 25% | 1.25 |
| Security and Permission Integrity | 5% | 2/4 | 50% | 2.50 |
| Application Preservation Verification | 5% | 1/4 | 25% | 1.25 |
| Rollback and Regression Prevention | 5% | 1/4 | 25% | 1.25 |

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
| ROOT-02 | P0 | Resolve active workflow failures | Inspect each new failed job and demonstrate its resolution without bypassing checks | PENDING | Parallel workflow in progress; no result yet | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Collect terminal job results |
| ROOT-03 | P1 | Resolve recurrent cancellation/queue inefficiency | Prove superseded verification does not consume redundant runners or interrupt publication | UNVERIFIED | Five cancellations in recent run history; existing retire-stale job inspected | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Design and measure safe supersession |
| ROOT-04 | P0 | Separate genuine application defects from CI failures | Classify every remaining failure with logs; leave application defects untouched | UNVERIFIED | Known prior import test classified; remaining platform/infrastructure audit incomplete | 04e9e91d2809b9c8f8b0e73b7e91492f1c5db674 / run 47159206169 | Complete cross-platform failure review |

### Build Speed Optimization (15%)

| ID | Priority | Requirement | Acceptance criterion | Status | Implementation / verification evidence | Commit / run | Remaining |
|---|---|---|---|---|---|---|---|
| SPEED-01 | P0 | Establish total workflow baseline | Record exact revision, successful workflow wall time and timestamp source | VERIFIED | Run created 00:31:13Z and updated 01:00:50Z; 1777 seconds | c0a0aab013299d87ab793a3a545c26ee1556e443 / run 47236833101 | None for aggregate baseline; separate timings below |
| SPEED-02 | P0 | Parallel browser tests and reuse verified staged assets | All 45 scripts run across three mandatory shards using same-revision artifacts; successful execution | PENDING | Three shards of 15, mandatory aggregate and reusable OCR/vision/fixture assets committed | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Await shard results |
| SPEED-03 | P1 | Optimize cache, dependency installs, compiler reuse and affected-platform routing | Audit cache keys and hit rates; eliminate proven redundant work while preserving coverage | UNVERIFIED | Flutter cache enabled; repeated browser setup and broad native matrix identified | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Measure and implement safe cache/path changes |
| SPEED-04 | P0 | Benchmark end-to-end improvement and runner consumption | Compare queue, cold/warm, test, build, packaging, deploy, commit-to-live and runner-seconds across equivalent repeated runs | UNVERIFIED | Aggregate baseline available; per-job API request timed out | c0a0aab013299d87ab793a3a545c26ee1556e443 / run 47236833101; fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Comparable phase-level measurements and repetitions |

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
| TEST-01 | P0 | Retain browser and native regression coverage | Inventory all 45 browser scripts, confirm exactly once execution and native checks retained | PENDING | Static comparison confirmed same 45 scripts; new CI checks enforce inventory and aggregate gate | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Runtime evidence for all shards |
| TEST-02 | P0 | Correct stale expectations without lowering test strength | Known obsolete import selector replaced by direct import, protected folder and cancellation checks; successful run | VERIFIED | Corrective baseline passed full workflow | c0a0aab013299d87ab793a3a545c26ee1556e443 / run 47236833101 | None for identified test |
| TEST-03 | P1 | Replace fragile readiness and timing assumptions | Use bounded readiness checks and deterministic fixtures; verify repeated execution | PENDING | Server readiness polling and cleanup committed | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Repeated execution and other timing audit |
| TEST-04 | P0 | Audit test completeness and regression coverage | Review all required test suites and failure modes, including negative tests and release gate integrity | UNVERIFIED | Existing audit gate and new negative checks inspected | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Full coverage audit and repeat qualification |

### Infrastructure Resilience and Recovery (10%)

| ID | Priority | Requirement | Acceptance criterion | Status | Implementation / verification evidence | Commit / run | Remaining |
|---|---|---|---|---|---|---|---|
| RES-01 | P1 | Bound test-server startup and cleanup | Health checks, bounded startup, process cleanup and failure logs verified | PENDING | Readiness polling, trap cleanup and shard logs committed | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Run evidence |
| RES-02 | P1 | Bound external dependency and artifact retries | Classify transient errors and verify bounded retry/backoff, no deterministic failure masking | UNVERIFIED | Android dependency retry and Pages verification retries already present | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Audit and exercise recovery |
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
| QUEUE-02 | P0 | Safe cancellation and publication ordering | Prove supersession cannot interrupt publication or allow old builds to overwrite newer output | UNVERIFIED | Existing workflow concurrency and retire-stale logic reviewed | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Design stale revision checks and verify concurrency |
| QUEUE-03 | P1 | Reduce redundant runs from documentation and unrelated paths | Scope changes safely without weakening any required checks | UNVERIFIED | All pushes currently trigger workflow; register branch isolates this round | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Evaluate safe routing |
| QUEUE-04 | P1 | Measure queue and runner utilization | Collect comparable job start/end and queue times; establish actual reductions | UNVERIFIED | Recent cancellation pattern documented | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Per-job timing API and repeat runs |

### Artifact and Release Management (5%)

| ID | Priority | Requirement | Acceptance criterion | Status | Implementation / verification evidence | Commit / run | Remaining |
|---|---|---|---|---|---|---|---|
| ART-01 | P0 | Exact revision and complete release inventory | Verify published baseline beta has five packages, qualification, checksum file and SHA-256 digest metadata | VERIFIED | GitHub Releases API returned seven uploaded assets with SHA-256 digests; target commit exact | c0a0aab013299d87ab793a3a545c26ee1556e443 / run 47236833101 | Baseline metadata scope |
| ART-02 | P0 | Verify package integrity before publication | Confirm aggregate qualification and server digest checks ran successfully | VERIFIED | Baseline full workflow success and published beta; workflow validates all five and remote digests before publishing | c0a0aab013299d87ab793a3a545c26ee1556e443 / run 47236833101 | New build evidence pending |
| ART-03 | P1 | Prevent artifact availability races and premature expiration | Verify artifact availability before consumption, retry only transient errors and enforce correct retention | UNVERIFIED | Same-revision artifact names used; no explicit availability readiness test | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Implement and test |
| ART-04 | P0 | Verify actual downloads/update behavior | Retrieve exact released bytes, check digest and exercise existing distribution/update route | UNVERIFIED | API metadata only; binary download not tested | c0a0aab013299d87ab793a3a545c26ee1556e443 / run 47236833101 | Independent download/update evidence |

### Live Deployment and Cache Verification (5%)

| ID | Priority | Requirement | Acceptance criterion | Status | Implementation / verification evidence | Commit / run | Remaining |
|---|---|---|---|---|---|---|---|
| LIVE-01 | P0 | Preserve live revision and service-worker stamp gate | Exact expected build-info and cache revision checked by mandatory deploy steps | VERIFIED | Baseline full workflow success; deploy verification script validates expected revision and cache stamp | c0a0aab013299d87ab793a3a545c26ee1556e443 / run 47236833101 | Baseline CI evidence, not fresh live read |
| LIVE-02 | P0 | Independently verify current publicly served revision | Retrieve live build metadata and worker stamp and confirm actual published commit | BLOCKED | Public endpoint inaccessible via available web tool; GitHub baseline deployment gate succeeded | c0a0aab013299d87ab793a3a545c26ee1556e443 / run 47236833101 | Independent live endpoint access |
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
| PRES-02 | P0 | Preserve intended behavior and appearance | Run existing UI, native and browser acceptance against optimized revision | PENDING | All existing scripts retained; optimized run pending | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Runtime results |
| PRES-03 | P0 | Preserve user data, schema and preferences | Verify no modifications to production data/schema; run persistence and rollback checks | UNVERIFIED | No application/database files or production data touched; runtime acceptance pending | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Fresh preservation checks |
| PRES-04 | P0 | Preserve integrations, architecture and distribution | Compare changes and qualify existing endpoints and package formats | UNVERIFIED | No app source or hosting edits; fresh live and platform checks pending | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | End-to-end qualification |

### Rollback and Regression Prevention (5%)

| ID | Priority | Requirement | Acceptance criterion | Status | Implementation / verification evidence | Commit / run | Remaining |
|---|---|---|---|---|---|---|---|
| ROLL-01 | P0 | Preserve historical checkpoints | Confirm workflow uses exact original rollback fixture revisions and no release/tag overwritten | VERIFIED | Original three historical fixture SHAs retained; previous beta releases still listed; no tag mutation performed | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796; c0a0aab013299d87ab793a3a545c26ee1556e443 / run 47236833101 | None for preservation |
| ROLL-02 | P0 | Exercise rollback and data recovery | Run rollback rehearsal, legacy migration and backup acceptance after optimization | PENDING | Tests retained in mandatory shards | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | Await results |
| ROLL-03 | P0 | Prevent regression of qualification gate | New negative tests reject missing shards, test inventory or incorrect stride; verify execution | PENDING | Gate guard and tests committed | fe30e834fcf10ae0597651a452659be09d0cb104 / run 47242534796 | CI result |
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
| Browser script distribution | 45 sequential | 3 x 15 planned; actual time pending |

Release inventory: [baseline beta](https://github.com/marcusdhaynes/Mnemosyne/releases/tag/beta-0.4.8-30-c0a0aab01329) contains five native packages and two evidence assets. iOS unsigned; do not claim physical-device signing. Public build-info.js and sw.js were inaccessible to the independent retrieval tool. No app files, data, credentials, release tags, checkpoints or billing settings modified in this round. Current main is not changed by this register. Next: inspect run 47242534796 terminal results, collect phase and runner times, repair actual failures, then audit cache/action pins and safe publication ordering without changing the application. Final acceptance requires all applicable tasks verified, repeated runs, actual live evidence and no open blockers.

**INCOMPLETE — 25.00%**
