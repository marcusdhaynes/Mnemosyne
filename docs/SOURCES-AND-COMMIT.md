# Sources and commit (Anky)

Work lives in this clone on branches `anky/sources-commit` and `anky/wpd-devices` (portable devices and export labeling). The library crate is `crates/photo_sources`. Existing `web/sources.js` is extended, not replaced. `src-tauri/src/indexer.rs` and `catalog.rs` are untouched (Theriz).

## What works

- **Local folders** and **removable devices**: Windows drive-letter discovery (removable first), DCIM layouts for iPhone (`DCIM/100APPLE`), Android (`DCIM/Camera`) and cameras/SD cards. On Linux, `/media`, `/run/media` and `/mnt` plus any roots you pass in.
- **Phones as portable devices (Windows, WPD)**: most Android phones and every iPhone plugged into Windows show up as a portable device (MTP/PTP), not a drive letter. `photo_sources` reads them through Windows Portable Devices with the `windows` crate. See [Portable devices](#portable-devices-windows-wpd) below.
- **Export unpacking**: `.zip` extracts media and sidecar files only (zip-slip rejected). Exports are detected as Takeout, Instagram, Facebook, Snapchat or TikTok by layout and filenames, **per subtree** (see [Export labeling](#export-labeling)).
- **Enumeration**: media + sidecar paths, including nearby `photo.jpg.json` associations **without reading the JSON**.
- **Formats**: on the web path, call Spin's `resolveMedia([...files, ...sidecars], {indexed})` from `web/formats/index.js` (see `docs/MEDIA-FORMATS.md`). In Rust, `FormatResolver` is the native hook; its default is a pass-through until the native side calls Spin's logic.
- **Cloud stubs** (no network): Google Drive, Google Photos (Takeout is the full-library route since March 2025), OneDrive, Dropbox, iCloud (synced folder or export; no public API).
- **Commit**: default `album_only`. `copy`, `move` and `rename_only` are opt-in. `move` / `rename` require `confirmed: true`. Dry-run with conflict detection. Apply writes a journal. Undo is supported. Cross-device moves are copy, verify (blake3), then remove the source. User originals are never hard-deleted by album-only commits; undo of a copy only removes the file we created.

## What is stubbed

- All cloud OAuth APIs
- Direct MTP outside Windows (libmtp on Linux/macOS)
- Sidecar date parsing, Live/Motion pairing, bursts, WhatsApp filename dates (Spin)
- Incremental metadata index, EXIF, thumbnails (Theriz)

## Portable devices (Windows, WPD)

Code: `crates/photo_sources/src/sources/wpd/` (`mod.rs` is portable; `windows.rs` is `#[cfg(windows)]`).

- **Paths**: `wpd://<device-id>/<storage>/<folder>/<file>`. The device id is the Windows PnP id, percent-encoded (`%`, `/`, `\` and control characters only), so it is one path segment. The rest are the names Explorer shows, for example `wpd://%5C%5C?%5Cusb#vid_04e8.../Internal shared storage/DCIM/Camera/IMG_1.jpg`.
- **discover** lists `drives` (drive letters and mounted folders, `transport: "drive"`) and `portable_devices` (`transport: "wpd"`, path `wpd://<device-id>`) separately, with friendly name, manufacturer and model, plus `portable_devices_status` (`ok` or why WPD could not be used). `device_kind` is `iphone`, `android`, `camera` or `portable_device`. A device that is listed but cannot be opened (locked, iPhone without "Trust", Android set to "Charging only") gets a `note`.
- **enumerate `wpd://<device-id>`** walks every storage. On Android it reads only `DCIM`, `Pictures`, `Movies`, `Screenshots`, `WhatsApp/Media` and `Android/media/com.whatsapp/WhatsApp/Media`; on iPhones and cameras (PTP, media only) it reads the whole storage. Hidden folders such as `.thumbnails` are skipped. `enumerate wpd://<device-id>/<storage>` applies the same rules to one storage; a deeper folder is read in full. Records are the same `SourceFile` shape as drive adapters: `source_kind: "device"`, size from `WPD_OBJECT_SIZE`, `mtime_ms` from the WPD modified date (or created date), and a `wpd` object with `object_id`, `date_created_ms` and `date_modified_ms`. WPD dates are often the copy time, not the capture time; Spin's resolver still owns capture dates.
- **Read-only**: the device is opened with `WPD_CLIENT_DESIRED_ACCESS = GENERIC_READ` and shared read/write, so Explorer is not locked out. Only enumeration, property reads and `GetStream(STGM_READ)` are used.
- **Copy-out** (`wpd::copy_out`, CLI `copy-out`): streams the file to a temp file beside the destination, checks the byte count against the size the device reported, re-hashes the file on disk with blake3 and compares it to the bytes read, then renames it into place. It never overwrites a different file; an identical existing file is reported with `created: false`.
- **Commit**: a plan may `copy` from a `wpd://` path (journaled, undo removes only the local copy). `move`, `rename`, `mkdir` on a device and any write to a `wpd://` path are refused in dry run and again in apply.
- **Tauri**: `discover_removable_sources` returns drives and portable devices in one list (`transport` tells them apart); `enumerate_source` accepts `wpd://` paths.
- **Other platforms** compile the same API; every device call returns `portable devices are Windows-only`.
- **Speed caveat**: properties are read one object at a time. A camera roll with thousands of files may take noticeably longer than a drive-letter scan; bulk property reads (`IPortableDevicePropertiesBulk`) are a possible follow-up once there are real-device timings.

Status: the Windows code compiles for `x86_64-pc-windows-gnu` and runs under Wine, where WPD is not installed, so it reports `0x80040154` and lists no devices. It has **not yet been run against a real phone**.

## Export labeling

`detect_export_regions(root)` (Rust) and `detectExportRegions(paths)` (web) find each export where it starts, so a folder holding `Takeout/` next to `DCIM/` and `Vacation/` labels only the `Takeout` files as Takeout. Sibling folders keep their own kind or none. Outer regions win over nested ones.

- **Takeout** needs real Takeout signals: a `Takeout` folder only counts with `Google Photos` (or `Google Fotos`/`Google Foto`) inside it, `archive_browser.html`, or Takeout JSON sidecars (`*.supplemental-metadata.json` and its truncated forms, or `IMG_0001.jpg.json`). A bare `Google Photos` folder only counts with those sidecars or album `metadata.json`. Loose supplemental-metadata JSON marks its own folder.
- **Social**: `your_instagram_activity`, `media/posts_1.json`, `your_facebook_activity`, `photos_and_videos`, `your_posts.json`, `memories_history.*`, `user_data*.json`, or a *folder* named after the service. A bare `Memories` folder is not Snapchat, and a file named `instagram_1.jpg` no longer labels its folder.
- `detect_export_kind` / `detectExportKind` return one kind only when the root is the export, or every media file is inside exports of one kind (for example an unpacked zip whose only top folder is `Takeout/`). Mixed folders return `None`/`null`; their enumeration lists `export_regions` and sets `export_kind` per file.

## How to run

```bash
cd crates/photo_sources
cargo test
cargo run --bin photo_sources -- discover ./fixtures
cargo run --bin photo_sources -- enumerate ./folder --ndjson /tmp/items.ndjson
cargo run --bin photo_sources -- enumerate "wpd://<device-id>"          # Windows only
cargo run --bin photo_sources -- copy-out "wpd://<device-id>/Internal shared storage/DCIM/Camera/IMG_1.jpg" ./IMG_1.jpg
cargo run --bin photo_sources -- unpack export.zip /tmp/unpacked
cargo run --bin photo_sources -- commit-dry plan.json
cargo run --bin photo_sources -- commit-apply plan.json journal.json
cargo run --bin photo_sources -- undo journal.json
cargo run --bin photo_sources -- bench --count 30000 --dir /tmp/mnemosyne-sources-bench
```

Windows build (cross-compiled from Linux with mingw):

```bash
rustup target add x86_64-pc-windows-gnu
cargo build --release --target x86_64-pc-windows-gnu --bin photo_sources
```

Web tests (includes the new adapters and album commit):

```bash
npm test
```

## Benchmark (this Linux box, 2026-11-19, release `photo_sources bench`)

Synthetic library of 30,000 tiny files (27,000 media + 3,000 sidecars) under `/tmp/mnemosyne-sources-bench`:

- First enumerate: **124 ms**
- Rescan enumerate: **119 ms** (a second full walk; incremental indexing is Theriz's)
- Peak RSS (VmHWM): **18,088 KB** (~18 MB)
- Commit apply (70 album + copy ops): **11 ms**
- Undo: **3 ms**

These numbers are for locating files only, not EXIF or format recovery.
