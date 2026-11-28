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

## Round 40 — isolated Windows package interaction

Round 37 Windows build artifact 15258106352 was downloaded and checked locally: manifest commit 73d915c652f734cf3875b025bef84efed003595d, version 0.4.8+30, archive length 13,499,667 bytes, SHA-256 e2bf679db1719d0e2594b2eeccf0bd2a3f167c271289fab9863a7dd1a9648beb matched. Archive contains iris.exe, flutter_windows.dll, sqlite3.dll and the supporting DLLs. This is real package integrity evidence, not an executed Windows UI test.

Dedicated branch qualification/windows-smoke-r40 starts a Windows-only workflow against this exact existing artifact (not a new binary). It checks provenance/hash/components, refuses a known existing catalog, launches the app, creates albums using desktop keyboard input, closes/reopens and checks persistence and catalog integrity, captures screenshots and a JSON report. No native rebuild or deployment runs on this branch's push. Candidate test not yet executed; Windows GUI runner availability and actual known-folder layout remain to be verified. Dedicated disposable runner required. Future merge of a generalized gate must follow results; this workflow is explicitly pinned to the Round 37 artifact and is not a general release gate.

## Round 42 — Windows input qualification correction

Round 40 job 140938560151 launched the actual Windows package and initialized the catalog, then timed out waiting for album creation. No screenshot was captured before that timeout, so the root cause is unknown. Updated the Windows-only test driver to maximize the actual app window, check foreground process identity, use accessible New album/Create buttons when uniquely available, otherwise native key events, and capture screenshots plus a bounded UI Automation tree before opening, after opening, after typing, after submitting, and on failure. Album persistence and clean close remain required. This reruns the exact Round 37 binary without rebuilding or changing main. The improved driver is not yet executed; if the application or runner input subsystem is at fault the test should still fail. No claim of Windows UI acceptance.

## Round 43 — Windows keyboard case mismatch evidence

Round 42 run 46168763744 job 141052160355 failed exact catalog assertion. Downloaded artifact 15272419213, inspected screenshot and UIA JSON: 594 ms launch/catalog, accessible New album button selected, dialog opened, text entered as lowercase "smoke first album" although expected string was "Smoke First Album", Create submitted and dialog dismissed. This establishes a test input mismatch, not yet persisted catalog success. Updated both input fixtures and exact assertions to lowercase, read UIA ValuePattern when exposed and reject differing entered text, record actual catalog names on failure and require exact final two-album inventory. No direct DB writes. Reuse same Round 37 package, keep main CI running. Actual Windows retest pending.
