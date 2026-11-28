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

## Round 03 — persistent folder scans (0.2.2 native)
- Repaired malformed duplicated Dart source in the Round 02 import journal validation.
- Schema 3 adds durable scan jobs and per-file attempt records; running jobs become interrupted after restart. History and explicit authorized retry added. Retry re-enumerates and rehashes rather than skipping files on timestamp evidence alone.
- Folder traversal isolates nested directory failures, excludes internal library paths and does not follow symbolic links. Three walk tests added; native execution remains pending.
- Categories 02, 04, 10 and 13 advanced. OS background execution, USB identity and incremental journal optimization remain open. Verified complete count unchanged: 0/125.

## Round 04 — duplicate import and scan status hardening
- Verified managed duplicates are linked directly without creating a full-size staging copy. New originals still use a uniquely reserved stage, verify the source snapshot and staged digest, and follow journaled promotion. Corrupt managed originals fail closed and are retained.
- Recovery now validates the recorded byte count as well as SHA-256 before attaching a staged or managed original.
- Scan completion no longer reports an interrupted scan as finished; final refresh remains inside the busy state.
- Three storage regression cases added (duplicate reuse and metadata preservation, corrupt original preservation, journal byte-count mismatch). Native execution remains unverified.
- Categories 04, 05, 10 and 13 advanced. Verified complete count unchanged: 0/125. Next: native CI evidence, bounded thumbnail decoding, migrations, and source identity / authorization durability.

## Round 05 — bounded thumbnail pipeline and migration coverage
- Native thumbnails use Flutter image descriptors to inspect dimensions before frame decoding and request a maximum 320-pixel edge. Conservative limits: 40 MiB encoded input, 32 million source pixels, 16,384 pixels per source edge. Read allocation is tied to measured file length. Unsupported/oversized inputs retain catalog entries and originals without a thumbnail; full-resolution rendering and broader RAW/HEIC support are not covered.
- Source bytes are checked against the catalog SHA-256 before thumbnail generation. Cache writes use a flushed temporary file and rename; image/codec/descriptor/buffer resources are disposed in all paths. Decoder internals can still allocate source-sized buffers; device memory benchmarks remain necessary.
- Five additional regression cases: dimension guard, real image output/digest and cache, schema 1 and 2 upgrade fixtures, interrupted scan persistence. Fixtures reconstruct historical additive table layouts; real installed upgrade tests and native execution remain pending.
- Categories 04, 05, 10 and 13 advanced. No measured performance or new verified completion claimed; verified complete remains 0/125. Next: source authorization/identity and persistent automatic scan queue, and native CI results.

## Round 06 — identified and authorized desktop volume queue
- Desktop polling discovers filesystem identifiers: Windows volume serial, Linux UUID via lsblk, macOS Volume UUID via diskutil. Missing and simultaneously duplicated IDs are ineligible for remembered authorization. These identifiers are not cryptographic device credentials and may be cloned or reused.
- Connected drives UI supports scan once, always allow by storage mode, and forgetting permission; remembered permissions can also be revoked while offline. Existing blanket auto-scan setting no longer implicitly grants every detected volume access.
- Schema 4 adds a volume ID to scan history and a durable queued state; authorized jobs survive restart and follow a changed mount path. Interrupted jobs may resume when the approved source returns; explicitly paused jobs do not auto-resume. Revocation discards pending jobs, not photos.
- Polling continues during scanning; identified source changes interrupt the scan on the next observed check. Polling is not native hotplug, cannot guarantee instantaneous detection, and cannot detect every swap between polls. Unidentified sources require manual selection. Mobile USB, MTP, background service, physical-device validation and full hardware identity remain open.
- Five regression cases added for identifiers, authorization, queue restart/relocation, revocation and schema 3 migration. No executed native test evidence. Verified complete remains 0/125; categories 02, 04, 10 and 13 advanced.

## Round 07 — native metadata and smart collections (0.2.3)
- Fixed missing catalog creation method closing brace introduced by Round 06.
- Bounded 1 MiB header parser for JPEG EXIF (both byte orders) and PNG dimensions; extracts capture wall clock, camera make/model, orientation, dimensions and valid GPS coordinates. No image pixels decoded for metadata. Unknown formats retain originals and catalog entries; full HEIC/RAW/video metadata remains open.
- Schema 5 adds one metadata row per digest, including a filename-based screenshot heuristic. Metadata is indexed automatically on import/reference/recovery, with digest and file-stat checks; failures can be retried via a cancellable existing-library backfill. No file moves, original changes or network geocoding.
- Native Smart Collections groups by year and camera, with screenshot and GPS-present filters; photo details display extracted information. Multi-term search includes format, dates and camera fields. Capture ordering uses EXIF local wall clock where available, otherwise catalog timestamps; mixed time zones are not normalized. Screenshot classification is heuristic, not visual AI.
- Seven regression cases added for metadata parser, truncation, dates, query filters, backfill and migration. Four representative SQL query checks passed on local Python SQLite; Dart/Flutter tests and device acceptance remain unexecuted here. Verified complete count stays 0/125.
- Next major milestone: perceptual similarity and reviewable duplicate clusters, followed by facial recognition and large-library performance; native CI and actual release evidence remain required.

## Round 08 — visual duplicate review (0.2.4 native) and Supabase provisioning
- Schema 6 adds 64-bit difference fingerprints, eight indexed byte bands and persistent review pairs. A Hamming distance of at most six implies at least two exact byte bands; candidates are then verified by full distance. This is a heuristic, not image identity proof; low-texture or missing thumbnails are skipped, crop/rotation invariance is not guaranteed, and dense candidate sets may be expensive.
- Native review displays paired thumbnails and sizes, with pending, similar and distinct decisions, reversible without modifying original files. Import fingerprints cached previews; existing libraries can be indexed in a cancellable pass. No automatic deletion or merging.
- Five additional regression cases authored; native execution and representative accuracy/scale benchmarks still required.
- Dedicated private Supabase schema app_mnemosyne and executor provisioned in the existing Somniel Holdings LLC project; registered in app_directory.app_routes. Five tables, RLS enabled, no anonymous or authenticated direct read grants. Security advisor output contained no Mnemosyne finding at inspection. See docs/SUPABASE.md. Cloud client connection, sync and publication remain unconnected; local photos and biometric data are not uploaded.
- Verified audit completion remains 0/125 pending native and platform acceptance evidence. Next milestone: local face detection and reviewable people collections, plus release verification.

## Round 09 — People Collections (0.2.5 native)
- Schema 7 adds named people, face assignments and per-photo completed detector scans. Collections count distinct photos, support multi-person search, rename, merge, reassign, ignore and remove names without changing originals. Manual tagging is available on all native targets.
- Explicitly initiated, cancellable local face detection uses pinned ML Kit Flutter adapter 0.13.1 on Android/iOS cached previews; persists normalized face rectangles and leaves identities unnamed for user review. Small faces, unavailable previews and unsupported platforms are limitations. No embedding model or automatic cross-photo identity recognition yet; no facial data is uploaded to Supabase. Mobile build settings adjusted for documented minimum iOS 15.5 and Android minimum SDK 23; compile SDK relies on generated Flutter tooling.
- Six additional regression cases authored. Five isolated SQLite checks passed locally (collection counts, name search, merge, removal, invalid geometry); Flutter compilation, plugin operation, device accuracy and native regression execution remain unverified. Verified complete count remains 0/125.
- Next: offline recognition/embedding model qualification, cross-platform detector coverage, and native CI evidence before release.

## Round 10 — local identity suggestion pipeline (0.2.6 native)
- Schema 8 adds model-digest-isolated embeddings and persistent rejected identities. Confirmed faces provide reference examples; cosine similarity and a runner-up margin gate suggestions, which require explicit confirmation. Reassigning a face records rejection of its old person. Active catalog biometric reset retains originals and confirmed names.
- Pinned TensorFlow Lite 0.11.0 adapter for trusted user-supplied float32 RGB 112x112 face models; bounded preview crops, vector normalization and local inference. No bundled or automatically downloaded weights; compatible model and native runtime are required. Mobile only for inference; no cross-photo unknown-person clustering yet.
- Native UI provides model selection, cancellable indexing, paginated review, accept/reject/manual assignment, and biometric reset. Existing Supabase remains private and unconnected; no biometric uploads.
- Five additional regression cases authored; no native test execution available here (Dart/Flutter SDK absent). CI status endpoint and PR-filtered workflow endpoint supplied no passing evidence. Thresholds are initial heuristics, not validated accuracy measurements. See docs/LOCAL_IDENTITY.md for release gates.
- Strict verified audit remains 0/125. Next major priorities: qualify model distribution and native builds, unknown-person clustering, and content classification.

## Round 11 — recurring unnamed faces and reviewable identity groups (0.2.7 native)
- Repaired Round 10 catalog duplication caused by a malformed source replacement and the missing catalog creation method terminator. Rechecked that the affected methods occur once.
- Schema 9 adds model-isolated unknown-face clusters, membership constraints and persistent face-pair rejections. Complete-linkage grouping requires every pair to meet cosine >= 0.88, excludes same-photo detections, and limits groups to 12 faces. Processing windows contain at most 256 ungrouped faces; matches across windows or existing groups are not guaranteed. No automatic naming.
- Native UI provides cancellable grouping, paginated review, separation, group rejection and explicit confirmation into a new/existing person. Confirmation checks the reviewed membership has not changed; confirmed/ignored/trashed members are pruned. Biometric reset removes vectors, groups and rejection history, not originals or confirmed tags.
- Seven new Flutter regression cases authored. Six isolated SQLite checks passed locally using equivalent DDL and queries: model FK isolation, unique membership, canonical rejection, rejection lookup, stale cluster pruning/cascade and foreign-key consistency. Added tests/check_cluster_schema.py to CI to run actual source DDL independently of Flutter; CI execution remains unverified.
- Recognition still requires a trusted compatible user-selected model, and Android/iOS inference, model redistribution, calibration, larger-scale grouping and desktop inference remain unqualified. Supabase stays private and unconnected to biometric data. Strict audit remains 0/125 pending native acceptance evidence.
- Next milestone: intelligent content classification and smart library organization, plus model and native-build qualification.

## Round 12 — automatic content labels and searchable collections (0.2.8 native)
- Schema 10 adds content labels, scan completion markers and persistent per-photo label suppression. Metadata rules automatically run on new imports; backfill supports existing metadata. Categories include possible documents and screenshots (filename heuristics), orientation, wide images, high resolution and geotagged images.
- Android/iOS visual classification uses the pinned ML Kit image labeling 0.14.1 base model; opt-in cancellable processing of cached previews, up to 20 normalized labels above the initial 0.65 score threshold. No Firebase remote models or Supabase uploads. Desktop has metadata rules, not neural visual classification. Document OCR and actual visual document accuracy remain open.
- Smart content collections count distinct photos, search includes visible automatic tags, per-photo label review supports hide/restore, and model reset preserves metadata labels, corrections and personal tags. Unsupported/missing previews remain retryable.
- Six isolated SQLite checks actually executed locally and passed using equivalent production DDL and queries: distinct counts/trash exclusion, lookup, cross-source suppression, suppression after reclassification, model-only reset, score constraint/cascade. Added tests/check_content_schema.py to verify actual source SQL in CI. Five additional Flutter regression cases authored but unexecuted; native ML inference and device acceptance remain unverified.
- Strict release audit remains 0/125; no passing native build evidence returned. Supabase dedicated schema remains provisioned, unconnected to photo/biometric data. Next major milestone: local video/short-form indexing and media organization; native release validation remains a priority.

## Round 13 — photo/video library and Shorts (0.2.9 native)
- Schema 11 adds video_info with duration, dimensions and container metadata. Folder/drive traversal, file picker and mobile gallery now discover videos as well as photos. Existing digest-based reference/copy import, journaling, albums, tags, favorites and trash apply to both. Video detection is extension-based, not content authentication; exact-file deduplication only.
- Bounded seek-based ISO BMFF parser reads movie duration and track dimensions without decoding media payloads. MP4/MOV/M4V metadata supported initially; other discovered formats may have unknown duration. Shorts are defined as known duration <=180 seconds, longer videos and unknown duration are separate collections. Video records do not enter image-only metadata, visual hash, face or content-label queues.
- Android/iOS video thumbnails, embedded playback on Android/iOS/macOS, external-player launch on Windows/Linux, media details and cancellable preview refresh wired. Platform codec support, thumbnail generation and playback remain unverified. Desktop generated video thumbnails, perceptual video duplicate detection and web video library support remain open. Originals stay local.
- Seven local Python SQLite checks actually executed and passed (photo/video separation, shorts boundary, longer and unknown durations, invalid duration constraint, cascade/foreign keys). Added independent source SQL gate to CI, repaired stale cluster/content gate boundaries after additive migrations, and authored five Flutter cases plus extended traversal test. No Flutter SDK in local environment; native compilation and playback acceptance not yet verified.
- Strict release audit remains 0/125 pending native acceptance evidence. Next major milestone: local OCR, document text indexing and searchable document collections.

## Round 14 — local OCR and searchable document collections (0.3.0 native)
- Schema 12 adds per-image OCR records with extracted and corrected text, normalized search text, source, document category, hidden flag and completion marker. Search includes recognized image text; document/receipt/invoice suggestions and all-text collections exclude hidden and trashed records. Empty scans are marked complete. Corrections survive reclassification and can be reset.
- Explicit opt-in, cancellable native batch scan uses digest-verified originals rendered to at most 2048 pixels per edge (existing 40 MiB encoded/32 MP source limits). Temporary derivatives are deleted on normal cleanup; crash cleanup is not guaranteed. Android/iOS use pinned ML Kit text recognition 0.15.0 Latin-script engine. Desktop uses optional installed Tesseract executable with selected installed language packs, bounded output and timeout; packaging, macOS sandbox access and Windows execution remain unverified. Neither engine uploads OCR inputs or results through Mnemosyne.
- UI includes document collections, editable recognized text, copy, hide/restore search, reset correction, erase active index. Document types are text heuristics, not definitive identification. Arabic and other non-Latin scripts require desktop Tesseract packs; mobile non-Latin dependencies and OCR of video frames/PDFs are not implemented.
- Actual local verification: six isolated SQLite checks passed using the equivalent production DDL and queries (search, grouping, empty/video exclusion, corrections, hidden/rescan exclusion, cascade). Standalone installed Tesseract successfully extracted INVOICE 001 and AMOUNT DUE 250 from a generated fixture. This verifies the standalone engine, not the Flutter adapter. Six Flutter tests authored but not executed. Added source SQL check to CI and repaired video gate boundary. Dart/Flutter SDK and GitHub native passing evidence remain unavailable.
- Strict audit remains 0/125 fully verified. Next major milestone: indexed advanced search, pagination and query performance for large libraries; native release evidence remains required.
