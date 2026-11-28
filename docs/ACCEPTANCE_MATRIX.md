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
