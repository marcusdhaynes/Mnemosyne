# Mnemosyne — local-first photo management
Version 0.2.0 is an initial implementation in the Mnemosyne repository, not a production-ready release.

- Native Flutter (Android, iPhone/iPad, Windows, macOS, Linux) with SQLite and content-addressed originals.
- Browser PWA with IndexedDB and SHA-256 exact-byte deduplication. No uploads or account needed.
- Virtual albums reference a single original. Primary album is logical, not a physical folder yet.
- Source files never modified or deleted. Import creates one managed copy per unique content; reference-in-place is planned.
- Native authorized gallery scanning, selected files/folders, opt-in desktop mounted-volume polling while running, mobile change notifications and resume scanning. No guaranteed scanning while suspended or instant USB access on mobile/web.
- Search, tags, favorites, trash/restoration, thumbnails; web bulk membership, export and permanent deletion of managed copies.

Web: Node 22, npm test, npm start, open http://localhost:8080.
Native: install Flutter stable and platform tools; cd mobile; bash tool/bootstrap.sh; flutter run. Apple builds require Xcode and signing for distribution. GitHub Actions builds and tests the native and web targets; Pages promotion requires the same commit's complete build/test matrix. Pages must use Actions as the deployment source.

Remaining: reference-in-place, physical primary folder routing, durable import recovery, incremental scan scheduling, Android USB/SAF, iOS external-drive access, performance profiling, metadata, smart albums, sync and optional AI. No native release or device compatibility claim until tested. Browser storage may be evicted; retain backups. Old catalog migration not implemented.

Original application preserved at checkpoint/pre-photo-manager-replacement.

## Native storage update (0.2.1)
Desktop folder scans now default to reference-in-place, with an option to copy instead. Mobile media-picker/gallery import still copies. External references retain thumbnails if disconnected; full resolution requires verified original bytes. Schema 2 adds a recovery journal and external-reference table without resetting existing storage. No external source is deleted. Native builds and storage tests must pass before release.

## Native scan history (0.2.2)
Folder scans persist progress and attempt counts in SQLite schema 3. Use Scan history to retry paused, interrupted or failed jobs after confirming the source. Retry rehashes files, keeping one catalog item per content digest. Native verification is pending.

## Release evidence (Round 101)

The canonical 125-requirement register is `docs/audit-register.json`, transcribed from the 27 November 2026 audit. Run `node tools/check-audit-register.mjs` to check its counts, evidence fields, and full-matrix publication gate. Historical verification is scoped to the exact tested commit, not proof of a later production deployment. Round 97 passed all six CI targets on PR merge SHA `dcde77c687d99f4a6f533f25909738c6cdd32f82`; Round 100 browser recognition acceptance passed on PR merge SHA `dc11a1c88fc92bb41cc46ff9bcf67feec6bb197b`. Web and native publication both require complete qualification. Physical device signing, production smoke and rollback rehearsal remain outstanding.
