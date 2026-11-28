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
