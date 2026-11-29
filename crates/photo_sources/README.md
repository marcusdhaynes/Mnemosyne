# photo_sources

Rust library and CLI for Mnemosyne **source adapters** and **journaled commit/undo**.

This crate locates folders, USB/removable drives (Windows-first) and social/Takeout exports, unpacks zips, and enumerates media plus sidecar files. It then calls a **format hook** (`FormatResolver`); on the web path the equivalent is Spin's `resolveMedia` in `web/formats/index.js`. The default hook is a pass-through and does **not** parse sidecar dates, pair Live/Motion Photos, or group bursts.

On Windows, phones and cameras that appear as a **portable device** (MTP/PTP) instead of a drive letter are read through Windows Portable Devices (`sources::wpd`, `wpd://<device-id>/...` paths). This is strictly read-only on the device: it lists devices (friendly name, manufacturer, model), walks DCIM, Pictures, Movies, Screenshots and WhatsApp/Media, and copies files out with size and blake3 verification. Commit may copy from `wpd://` paths and refuses to move, rename or write them. Non-Windows builds compile and report `portable devices are Windows-only`.

Exports are labeled per subtree: in a mixed folder only the `Takeout/` (or `ig/`, ...) part is labeled, and Takeout requires real Takeout signals such as the `Google Photos` layout or supplemental-metadata JSON.

Cloud account APIs and MTP outside Windows (libmtp) are documented stubs with **no network or device calls**.

Commit defaults to creating albums. Moving or renaming files is opt-in, requires `confirmed: true`, writes a journal, and can be fully undone.

See `docs/SOURCES-AND-COMMIT.md`, `docs/FORMAT-HOOK.md` and `docs/ITEM-CONTRACT.md` in the repo root.

```bash
cargo test
cargo run --bin photo_sources -- discover            # drives and portable devices, labeled
cargo run --bin photo_sources -- enumerate "wpd://<device-id>"
cargo run --bin photo_sources -- copy-out "wpd://<device-id>/<storage>/DCIM/Camera/IMG_1.jpg" ./IMG_1.jpg
cargo run --bin photo_sources -- bench --count 30000 --dir /tmp/mnemosyne-sources-bench
cargo build --release --target x86_64-pc-windows-gnu --bin photo_sources
```
