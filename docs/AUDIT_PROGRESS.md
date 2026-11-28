# Mnemosyne release audit ledger
Baseline: 125 requirements. This pass addresses parts of 01.03, 01.04, 01.05, 01.06, 04.06, 05.01, 05.02, 11.04 and 18 release gates.
Verified complete: 0/125 until acceptance evidence on all applicable targets is recorded.

| ID | Status | Change / remaining evidence |
|---|---|---|
| 01.03 | Implemented, unverified | Pages now depends on the same workflow's full native matrix and browser checks. Prove failure blocks deployment and confirm deployed SHA. |
| 01.04 | Partial | checkpoint/audit-phase-0-baseline exists; restore rehearsal outstanding. |
| 01.05 | Partial | Visible version, SHA, channel and schema in web and native; installed artifact verification outstanding. |
| 01.06 | Partial | SHA-specific beta artifacts; stable promotion/signing still needed. |
| 04.06 | Partial | Browser traversal isolates per-file and nested-directory errors; native disconnect and OS process death outstanding. |
| 05.01 | Partial | Native import checks existing managed original digest before reuse. Test corruption, changed source and exact duplicates on devices. |
| 05.02 | Partial | Unsafe mtime-only skip removed. Rehash conservatively until a trustworthy change journal is implemented. |
| 11.04 | Partial | Shell cache stamped by SHA; new service worker waits instead of forcing mixed-version clients. Test offline upgrade and Safari. |

All other audit requirements remain open. No green build, deployment, full native device testing or release completion is claimed.
Storage paths, SQLite schema and IndexedDB identifiers intentionally stay unchanged to avoid abandoning existing catalogs.

## Round 02 — storage foundation (0.2.1 native)
- Desktop folder reference mode: persistent source paths, multiple aliases per digest, no managed full-resolution copy by default. Managed import still available; mobile gallery and picker imports still copy. Original lookup verifies digest and fails closed if disconnected or changed.
- SQLite schema 2 additive migration preserves existing photos, settings and memberships. Journal records staged imports before file promotion, retries on restart, and retains corrupt or untracked stages for recovery. Five storage regression tests authored; execution and migration tests pending.
- Connected desktop volumes present at watcher startup are queued, not ignored. OS-native hotplug notifications, trust per volume, crash-safe queue and mobile background/USB work remain open.
- Storage work relates to categories 02, 03, 04, 05, 10, 13. No new item is marked fully verified. No performance claims; hashing all bytes on preview and import adds I/O until optimized safely. Physical primary folder routing still outstanding. Native build remains unverified.
