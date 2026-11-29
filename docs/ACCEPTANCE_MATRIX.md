# Mnemosyne acceptance evidence

This ledger distinguishes source implementation, host-executed tests, target build packaging, installed application interaction and physical-device acceptance. Host Flutter tests in Android/iOS jobs run on the CI host; they are not mobile-device tests.

## Confirmed Round 33 evidence

Revision 4123e3b405b2deb753affdea39a62e8575785a70; workflow 46128638944.

| Evidence | Result | Job |
|---|---|---|
| Linux native tests and release packaging | Passed | 140929464716 |
| Windows native tests and release packaging | Passed | 140929464376 |
| Web regression suite | Passed | 140929464529 |
| Encrypted archive round trip, wrong password, tamper and truncation | Passed on Linux host | 140929464716 |
| Salted verifier and malformed lock record | Passed on Linux host | 140929464716 |
| Marked private staging cleanup | Passed on Linux host | 140929464716 |
| Privacy reset and ordinary media preservation | Passed on Linux host | 140929464716 |
| Verified export, memberships and privacy defaults | Passed on Linux host | 140929464716 |

## Round 35 acceptance gate

Each native matrix job must run mobile/acceptance/library_acceptance_test.dart and preserve its machine-readable result with the revision and target in the artifact name. It exercises:
- Real generated PNG originals, exact duplicate identity, tracked source mapping, automatic album assignment.
- Bulk organization, metadata overrides, date and GPS search, timeline, reversible trash.
- Verified export, original hashes, album memberships and GPS omission from the portable manifest.
- Consistent backup, authenticated archive extraction, isolated restore, removal of inherited access permissions, privacy reset, original and active-library preservation.
- 10,000 synthetic catalog rows, 120-row keyset paging, duplicate-free traversal, exact query matching and optional FTS acceleration.

The new scenarios are authored, not yet executed. Large-catalog test measures catalog traversal only, not photo decoding, rendering, import throughput, RAM or physical device performance. The acceptance suite does not interact with the Flutter UI, OS file pickers, removable devices, camera or permissions. Full device acceptance and original 125-item audit closure remain pending.

Workflow: https://github.com/marcusdhaynes/Mnemosyne/actions

## Round 35 confirmed Linux acceptance

Revision 10aa06dbe6453a9ecc6bd46f03ccb099a970ff1b, workflow 46129550867, Linux job 140931675534: both native_catalog_acceptance and large_catalog_acceptance completed successfully. Actual catalog traversal: 10,000 synthetic rows, 84 pages, 2,010 ms, FTS enabled. This is not a render/import benchmark.

## Round 36 package interaction gate

Linux CI now extracts the exact hashed release package into an isolated directory, launches its executable under Xvfb/Openbox, waits for a visible window and initialized catalog, creates an album using real keyboard events, closes, relaunches, verifies persisted album state, repeats in a 600px wide window, and checks catalog integrity. Captures screenshots, logs and a JSON report separately from the qualified package. This test is authored, not yet run; no installed-device evidence on other targets. The app uses a compact tools menu under 1000 logical pixels and desktop Ctrl/Cmd+N for new albums. No new database schema.

## Round 37 beta distribution gate

Round 35 Android host acceptance succeeded (10,000 rows, 84 pages, 1,766 ms, FTS enabled), and the namespace conflict no longer blocked manifest merge. APK release then failed AAR validation (TensorFlow Lite compileSdk 31) and R8 missing classes. Targeted dependency corrections are committed, not yet build verified.

Distribution is a separate main-branch job requiring the full qualification gate (including the Linux UI smoke test). It revalidates all five downloaded packages against the same workflow report, stages checksums, creates a draft prerelease, checks the server asset identities, sizes and SHA-256 digests, then publishes as a non-latest beta. Existing releases/tags are never replaced. Upload failures leave a draft requiring review; lack of a server digest blocks publication. iOS remains unsigned; device acceptance and stable signing are not established.

## Round 38 candidate branch — Android packaged application acceptance

Branch qualification/android-install-smoke-r38 is deliberately separate from main to avoid superseding the queued Round 37 release candidate. Android test uses the exact hashed APK, Android build-tools identity and signature verification, ZIP entries/ABI validation, dedicated API 35 x86_64 emulator, fresh install, two foreground launches, process and crash-buffer checks, screenshots and a JSON evidence report. Existing installation is refused. A passing result does not establish production signing, physical Android hardware, permissions/media import behavior, or comprehensive interaction coverage. Eight local synthetic identity/ZIP fixture checks passed; the emulator gate is not yet executed. Merge only after review of candidate results and the main release run.

## Round 39 — observed real Linux interaction, shutdown blocker

Main revision 73d915c652f734cf3875b025bef84efed003595d, workflow 46130499384, Linux job 140935120894, artifact 15257393861: downloaded actual screenshots, logs, and smoke-report.json. First launch/window+catalog 1,864 ms, first real keyboard album creation and normal close passed; second launch 446 ms, persistence and compact-window album creation passed. Second normal close failed with SIGSEGV (-11), preventing the final integrity check. The separate qualification base job also failed on normal close. Launch logs show Impeller OpenGLESSDF, DRI3 failure, and GSettings warning under Xvfb; these are clues, not proof of root cause. Candidate uses Flutter's documented Linux-only legacy renderer fallback, installs desktop schemas, lets the UI settle before close, and preserves strict exit status plus an isolated GDB diagnostic retry with native backtraces on failure. Not yet validated; no test bypass or false success. Windows installed interaction remains pending, deliberately deferred until the observed release blocker is resolved.

## Round 41 — first six-target compilation milestone

Revision 22fcff5f96bbd50a60f0a616e3f8357d17cfaa2d, run 46131491825: Windows, macOS, Linux and iOS native jobs and web passed. Android job 140940536903 successfully compiled a 177.5 MB APK, completed package manifest generation and started the emulator, then failed during AAPT2 badging parsing before install because the legacy sdkVersion label was expected. AOSP commit d228691c8c4e documents the rename to minSdkVersion. Updated parser supports both labels, rejects missing/conflicting values, preserves raw badging and error evidence. Eight local minimum-SDK parser fixtures passed. Actual installation remains unverified. Added separately named unqualified Android candidate artifact before emulator verification; this is excluded from the qualification/release pattern and is not a release.

Windows-only run 46131857708 job 140938560151 failed waiting for album creation through keyboard input; actual executable launch and catalog initialization succeeded before the timeout. Windows installed interaction remains open; no claim that the app itself or the input driver is the root cause. Linux interaction and shutdown passed on the Android qualification revision. Main promoted to include the compilation-tested candidate changes plus inspector correction; full same-revision CI and publication remain outstanding.

## Round 45 — same-revision Windows package release gate (candidate)

The corrected Round 43 driver from 77b183a849b3c4ab4cc572219e7a55d96cdbbd51 is now integrated with the full verification pipeline on qualification/windows-release-r45, based on main 87b4295d5ecc7a697bd35a9f82394f46fa95bac8. The Windows matrix job verifies the exact freshly packaged archive against commit, workflow ID, attempt, version, size and hash; checks that no existing catalog is present; requires genuine UI creation of two albums across two launches, clean exits, persistence, exact final inventory and SQLite integrity. UI screenshots and automation snapshots are preserved even on interaction failure. An unqualified troubleshooting artifact is uploaded before the smoke test and cannot match the release package pattern. Successful Windows interaction is required before the native job uploads its beta package and before release qualification. Main and existing independent Windows and Android ABI test branches are unchanged. No current runner evidence was returned by the PR-only workflow lookup; the new integrated test is authored, not verified. No additional strict audit closure.

## Round 53 — verified Android interaction promoted to main

Round 49 candidate 03d05e795e6d7a0ac38d89c8ee331a3b6ad3a940, workflow 46202021563, Android job 141159066784 completed successfully. Actual APK fresh install, first launch (am start 2240 ms), first real UI album creation, force-stop and read-only catalog snapshot passed. Second launch (2174 ms), second album creation, persisted exact inventory [android first album, android reopened album], SQLite quick_check and foreign_key_check passed. Log ends relaunch_and_album_persistence_passed. Promote exact tested Android driver and host fixtures into current main without importing failed macOS/iOS gates or reverting web redesign. Current main 2030e8b4 workflow 46206086300 passed all six build jobs, release qualification, Pages deployment and beta publication (beta-0.4.8-30-2030e8b40eb3). New combined revision requires re-verification. macOS corrected candidate reached GUI but timed out on album creation (141159066787); iOS integration command returned success but app data container lookup failed (141159067261), so persistence not proved. ABI split run 46202451781 failed x86_64 version-code assertion after certificate correction; size qualification remains open. No physical-device or stable signing evidence; strict audit total stays 0/125 until full requirement mapping.

## Round 59 — verified iOS functional acceptance promoted to main

Candidate f9caf21403a5fbe49287183ea6ab51d69637d32d, workflow 46220865567, iOS job 141215012877 passed. Actual test logs confirm persisted_after_test, after_normal_install, normal_relaunch_and_integrity and container_relocated=true. Promote exact tested iOS integration driver, runtime test, host fixtures and dependency plus mandatory native workflow gate to main. This leaves web viewport-fit source and its successful independent Pages deployment (run 46221996302, web and deploy jobs passed) intact, retains Windows/Linux/Android gates and excludes failing macOS accessibility candidate. Combined revision requires fresh verification. Physical iOS hardware and signed installable distribution remain outstanding; no strict audit closures asserted. Android split installation run 46220492982 failed; macOS candidate still outstanding.

## Round 60 — release stability and evidence mapping

Main viewport run 46221996302 web/deploy passed, Windows/Linux/macOS/iOS packaging passed, but Android job 141220753697 failed during read-only catalog pull with `error: device offline` after app interaction. Native beta publication correctly blocked. Harden snapshot acquisition: wait for selected emulator root/boot transport, bounded retries only for recognized transport errors, create independent directories for each attempt to avoid mixing WAL/SHM, retain exact inventory and SQLite integrity checks; no retry of UI writes or permission/data errors. Added host fixtures. macOS candidate run 46221078442 job 141221116318 failed with `No matching accessibility control: Library tools`; not counted as passing. Latest combined iOS main run 46223387312 web passed at inspection, native jobs pending.

Evidence mapping (not strict closure): 01.03 web Pages gated by web regression, actual successful deployment 46221996302; native beta gate separately prevented publication after Android failure. Original full cross-platform Pages dependency was changed intentionally, so original criterion must be reviewed. 01.06 actual revision-specific published beta 5a489ed7a59b, stable signing remains open. 05.01 host acceptance includes exact duplicate reuse and verified originals, real device breadth still missing. 11.04 cache version stamping exists and viewport deployment verified; offline upgrades and Safari acceptance remain open. Strict audit count stays 0/125; original complete requirement text and remaining target evidence must be reconciled before closure.
