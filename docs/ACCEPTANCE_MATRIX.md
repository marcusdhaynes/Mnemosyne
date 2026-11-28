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
