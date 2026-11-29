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

## Round 46 — Android installed application interaction and persistence (candidate)

Extends Round 45 candidate on qualification/mobile-interaction-r46. The existing dedicated API 35 emulator smoke now requires the actual compact Library tools menu, New album dialog, exact typed value and Create action. Two fresh launches each create an album using real accessibility-located taps and native keyboard input. After each force-stop, a read-only SQLite snapshot from the disposable root-capable emulator (including WAL/SHM if present) must contain exactly the expected album inventory and pass quick_check and foreign_key_check. Fresh install, signature and provenance checks remain strict; no application debug backdoor or database writes. Screenshots and accessibility dumps are retained. Requires Android accessibility exposure and root-capable Google APIs emulator; if either is unavailable the gate fails, not passes. Nine additional host fixtures are authored, emulator interaction is not yet executed. No physical hardware or media permission acceptance claimed. Main unchanged; strict audit remains 0/125.

## Round 47 — macOS packaged interaction gate (candidate)

Extends Round 46 on qualification/macos-interaction-r47. Exact same-workflow archive provenance and digest are checked; the extracted bundle's version, executable and engine are inspected. Disposable macOS GUI runner only; refuses existing candidate catalog directories. Native Swift driver checks keyboard event permission and foreground process, sends actual Cmd+N, text and Return, then requests normal application termination. Two launches require real album creation, exact persisted inventory, normal exit and read-only SQLite quick/foreign-key checks. Screenshots and logs retained; unqualified package preserved separately. No TCC bypass, no database writes by tests, no publication before pass. Host fixtures authored; actual Swift compilation, GUI permission, catalog path, keyboard delivery and native runtime behavior remain to be verified. Physical-device acceptance and signing/notarization remain open. Main and prior branches unchanged; strict audit 0/125.

## Round 48 — iOS simulator functional acceptance (candidate)

Extends Round 47 on qualification/ios-interaction-r48. Keeps unsigned physical-device package separate from simulator evidence. Verifies device archive provenance/digest, creates an isolated iPhone simulator, builds a normal debug simulator app, executes Flutter integration_test on the simulator against production UI (two albums, visible chips), checks read-only persisted SQLite inventory and integrity, then installs the normal simulator build over the test app and verifies relaunch and catalog retention. Screenshots, build/test logs and JSON report retained; deletes only the simulator created by this run. New iOS gate blocks beta qualification on failure. Nine host fixtures authored. Actual Xcode runtime, ML Kit simulator architecture compatibility, Flutter test install/retention, and simulator startup remain unverified; simulator test is not evidence of the unsigned device binary or physical iOS devices, signing, or TestFlight. Main unchanged; strict audit 0/125.

## Round 49 — confirmed first beta, Windows promotion and observed blocker corrections

Main 87b4295 passed all jobs, qualification, publication and Pages deployment in run 46168396386. Public prerelease beta-0.4.8-30-87b4295d5ecc contains five platform assets plus qualification JSON and SHA256SUMS; server digest present for every asset. Round 45 run 46192344121 passed all six targets including Windows genuine UI interaction and release qualification; promoted exact tested revision efa8be3 to main via non-forced fast-forward. Existing published beta untouched. Latest candidate run 46199934656 passed web, Windows and Linux, failed Android at Album name accessibility label (job 141152034789) and macOS activation (job 141152034844); iOS was still running at inspection. Android correction identifies a unique actual EditText only within Create/Cancel dialog and verifies exact entered text; six fixtures added. macOS correction requests Launch Services activation of the extracted bundle, retries foreground activation with run loop and preserves command stderr; still requires same process foreground and exact database assertions. These are targeted test-driver corrections, not verified runtime fixes. ABI size branch failed certificate output parsing, remains open. No physical hardware or signing acceptance implied; strict 125-item audit still open pending requirement mapping.

## Round 54 — verified Android optimization and Apple evidence-driven test corrections

Main 5a489ed7a59bfaed94f309ab2137a78cd7ad9fb2 run 46216734839 passed all six platform jobs, release qualification, Pages deployment and beta publication. ABI run 46216794755 job 141202627145 passed archive, signature, architecture and version checks: universal 177530956 bytes, ARM32 54447487 (69.33% reduction), ARM64 70431225 (60.33%), x86_64 76685974 (56.80%). Split install/upgrade and stable signing remain open.

Downloaded actual Apple failure artifacts from candidate run 46202021563. iOS artifact 15287316692 integration-test.log reports one passed test, including both real album UI operations, but simctl get_app_container failed after flutter test exited. Switch to integration_test host driver via flutter drive --keep-app-running (documented Flutter driver flag), explicitly capture app listing and screenshot, terminate only after evidence is collected, and retain the exact same-sandbox normal-build reinstall/relaunch and read-only SQLite assertions. No fabricated data restoration or skip. macOS artifact 15286463666 screenshots before input, dialog and typed stages all show the normal app with no album dialog, despite foreground activation. Correct synthetic Command+N with explicit modifier transitions and physical letter key codes; preserve post-submit screenshot. These changes address observed harness failures, not proven app bugs. Both candidates need real reruns. Prior main and releases untouched; strict audit remains 0/125.

## Round 56 — verified iOS interaction and persisted catalog; replacement correction

Downloaded artifact 15293616352 from workflow 46218391375, job 141207538263. integration-test.log ends All tests passed and Leaving the application running. ios-simulator-smoke.json confirms simulator_widget_interaction_passed and persisted_after_test [ios first album, ios second album] after termination, including quick_check and foreign_key_check. The remaining failure was an equality assertion on simulator data-container absolute paths after normal app installation; the path changed, actual post-install data retention was not checked. Replace path equality with strictly stronger logical retention checks: same simulator and bundle identity, exact original album IDs/names and SQLite schema version, plus integrity before installation, after normal app installation, and after normal app relaunch. No data copying or reconstruction in the runtime driver. Four host fixtures exercise container relocation, changed ID, changed schema and missing album. Actual new run still required. macOS album automation remains failing. Main unchanged; strict audit 0/125.

## Round 57 — macOS accessibility-driven interaction candidate

Downloaded macOS artifact 15292739236 from run 46218391375. The 1-before-input, 1-dialog and 1-typed screenshots show the same ready compact app window; Cmd+N never opened a dialog even with explicit modifier events. Replace shortcut-driven test with scoped native accessibility tree lookup of actual New album button or Library tools menu and New album item; require dialog and album editor, real typed text verification, actual Create button action and unchanged SQLite persistence/normal exit assertions. AX press or mouse click at accessibility-provided bounds; no hardcoded coordinates, direct catalog writes or permission bypass. Preserve accessibility trees before input, during dialog, after typing and on live failure. AX trust and Flutter control roles/hints on macOS runner are not yet verified; failure remains fail-closed. iOS Round 56 and Android split installation runs were queued/running at inspection. Main untouched; strict audit remains 0/125.

## Round 61 — native macOS accessibility bridge activation

Downloaded artifact 15294248817 from run 46221078442, job 141221116318. Before-input and last-live AX trees show native app/window/menu elements but no Flutter text field or Library tools/New album controls. Flutter macOS embedder source (https://api.flutter.dev/macos-embedder/_flutter_engine_8mm_source.html and https://api.flutter.dev/macos-embedder/_flutter_view_controller_8mm_source.html) shows its native accessibility bridge is tied to enhanced accessibility status. The trusted CI GUI driver now explicitly requests AXEnhancedUserInterface on the target app only, checks attribute support and successful write, waits for actual Flutter controls to appear, and records pre/post trees. This is an accessibility-service request, not an OS permission bypass; AX trust and foreground checks remain mandatory. Added exact AXLabel and AXPlaceholderValue matching. No hardcoded coordinates, catalog writes or acceptance waivers. The prior screenshots and report establish package launch in 4606 ms, not UI interaction. The new driver still requires actual runtime validation; attribute availability and Flutter bridge response are not guaranteed. Main, approved web design and Android workflows unchanged. Strict audit remains 0/125.
