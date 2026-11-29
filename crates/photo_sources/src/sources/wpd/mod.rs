//! Windows Portable Devices (WPD): phones and cameras that Windows shows as a
//! "portable device" (MTP or PTP) instead of a drive letter. Most Android phones
//! and every iPhone appear this way.
//!
//! Paths look like `wpd://<device-id>/<storage>/<folder>/<file>`. The device id is
//! the Windows PnP id, percent-encoded so it fits in one path segment; the rest
//! are the object names Windows Explorer shows.
//!
//! **Read-only.** The device is opened with `GENERIC_READ` only. Nothing here
//! creates, renames, moves or deletes anything on a device. Commit may copy *out
//! of* a `wpd://` path (see [`copy_out`]) and refuses every other operation on one.
//!
//! The URI, folder rules, record building and copy verification are portable and
//! unit-tested everywhere. The device calls live in the `#[cfg(windows)]`
//! [`windows`] module; on other platforms every device call returns
//! [`windows_only`].

use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use crate::classify::{self, Role};
use crate::error::{self, Error, Result};
use crate::file::{file_id_for, source_id_for, Enumeration, FileRole, SourceFile, SourceKind, WpdObjectInfo};
use crate::formats::FormatResolver;
use crate::sources::{assemble_enumeration, SourceAdapter};

#[cfg(windows)]
mod windows;

pub const SCHEME: &str = "wpd://";

/// Message used everywhere a portable-device call is made on a non-Windows build.
pub const WINDOWS_ONLY: &str = "portable devices are Windows-only";

pub fn windows_only() -> Error {
    Error::Message(format!(
        "{WINDOWS_ONLY}: phones that do not show up as a drive letter are read through Windows Portable Devices (WPD), which this build cannot use"
    ))
}

/// True if a path uses the `wpd://` scheme.
pub fn is_wpd_path(path: &Path) -> bool {
    is_wpd_str(&path.to_string_lossy())
}

pub fn is_wpd_str(s: &str) -> bool {
    s.len() >= SCHEME.len() && s[..SCHEME.len()].eq_ignore_ascii_case(SCHEME)
}

/// A phone or camera found through WPD.
#[derive(Clone, Debug, serde::Serialize, serde::Deserialize, PartialEq)]
pub struct PortableDeviceInfo {
    /// `wpd://<device-id>`; pass this to `enumerate`.
    pub uri: String,
    pub device_id: String,
    pub friendly_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub manufacturer: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// iphone | android | camera | portable_device
    pub device_kind: String,
    /// Set when the device was listed but could not be opened (for example an
    /// iPhone that has not tapped "Trust", or a phone set to "Charging only").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

/// A parsed `wpd://` path.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WpdUri {
    pub device_id: String,
    /// Object names below the device: storage, folders, then the file.
    pub segments: Vec<String>,
}

impl WpdUri {
    pub fn device(device_id: impl Into<String>) -> Self {
        Self {
            device_id: device_id.into(),
            segments: Vec::new(),
        }
    }

    pub fn parse(s: &str) -> Result<Self> {
        if !is_wpd_str(s) {
            return Err(Error::Message(format!("not a wpd:// path: {s}")));
        }
        let rest = &s[SCHEME.len()..];
        // Both separators are accepted: a Windows PathBuf join may add '\'.
        // The device id itself never contains a raw separator (it is encoded).
        let mut parts = rest.split(['/', '\\']).filter(|p| !p.is_empty());
        let device = parts
            .next()
            .ok_or_else(|| Error::Message(format!("wpd:// path has no device id: {s}")))?;
        let device_id = decode(device)?;
        let segments = parts.map(decode).collect::<Result<Vec<_>>>()?;
        Ok(Self { device_id, segments })
    }

    pub fn child(&self, name: &str) -> Self {
        let mut segments = self.segments.clone();
        segments.push(name.to_string());
        Self {
            device_id: self.device_id.clone(),
            segments,
        }
    }

    pub fn device_root(&self) -> Self {
        Self::device(self.device_id.clone())
    }

    pub fn to_path(&self) -> PathBuf {
        PathBuf::from(self.to_string())
    }
}

impl std::fmt::Display for WpdUri {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{SCHEME}{}", encode(&self.device_id))?;
        for seg in &self.segments {
            write!(f, "/{}", encode(seg))?;
        }
        Ok(())
    }
}

/// Percent-encode only what would break a path segment: `%`, both slashes and
/// control characters. Spaces and Unicode stay readable.
pub fn encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '%' | '/' | '\\' => out.push_str(&format!("%{:02X}", ch as u32)),
            c if (c as u32) < 0x20 || c as u32 == 0x7f => {
                out.push_str(&format!("%{:02X}", c as u32))
            }
            c => out.push(c),
        }
    }
    out
}

pub fn decode(s: &str) -> Result<String> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = s
                .get(i + 1..i + 3)
                .and_then(|h| u8::from_str_radix(h, 16).ok())
                .ok_or_else(|| Error::Message(format!("bad %-escape in wpd:// path: {s}")))?;
            out.push(hex);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|_| Error::Message(format!("wpd:// path is not UTF-8: {s}")))
}

/// What to do with a folder, given its names below a storage
/// (for example `["DCIM", "Camera"]`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FolderRule {
    /// Inside a media folder: list everything below it.
    Include,
    /// On the way to a media folder (for example `WhatsApp` or `Android/media`).
    Descend,
    Skip,
}

/// Folders read on a phone. Everything else (Download, Android/data, apps) is skipped
/// unless the user points `enumerate` at it directly.
pub const MEDIA_FOLDERS: &[&[&str]] = &[
    &["dcim"],
    &["pictures"],
    &["movies"],
    &["screenshots"],
    &["whatsapp", "media"],
    // Android 11 and later keep WhatsApp media under Android/media.
    &["android", "media", "com.whatsapp", "whatsapp", "media"],
];

pub fn folder_rule(rel: &[String]) -> FolderRule {
    if rel.iter().any(|n| n.starts_with('.')) {
        return FolderRule::Skip;
    }
    let lower: Vec<String> = rel.iter().map(|s| s.to_lowercase()).collect();
    let mut descend = false;
    for target in MEDIA_FOLDERS {
        if lower.len() >= target.len() && lower[..target.len()].iter().zip(target.iter()).all(|(a, b)| a == b) {
            return FolderRule::Include;
        }
        if lower.len() < target.len() && lower.iter().zip(target.iter()).all(|(a, b)| a == b) {
            descend = true;
        }
    }
    if descend {
        FolderRule::Descend
    } else {
        FolderRule::Skip
    }
}

/// iphone | android | camera | portable_device, from what the driver reports.
pub fn device_kind_for(manufacturer: Option<&str>, model: Option<&str>, name: Option<&str>) -> &'static str {
    let m = manufacturer.unwrap_or("").to_lowercase();
    let md = model.unwrap_or("").to_lowercase();
    let n = name.unwrap_or("").to_lowercase();
    let all = format!("{m} {md} {n}");
    if m.contains("apple") || all.contains("iphone") || all.contains("ipad") {
        return "iphone";
    }
    const CAMERAS: &[&str] = &[
        "canon", "nikon", "fujifilm", "olympus", "om digital", "panasonic", "gopro", "ricoh",
        "pentax", "leica", "sigma", "dji", "insta360", "hasselblad",
    ];
    if CAMERAS.iter().any(|c| m.contains(c)) {
        return "camera";
    }
    if m.contains("sony") && (md.contains("ilce") || md.contains("dsc") || md.contains("alpha") || md.contains("zv-")) {
        return "camera";
    }
    const ANDROID: &[&str] = &[
        "samsung", "google", "oneplus", "xiaomi", "redmi", "motorola", "oppo", "vivo", "huawei",
        "honor", "lge", "lg electronics", "nokia", "hmd", "realme", "asus", "nothing", "zte", "tcl",
        "fairphone", "lenovo", "htc", "sony", "meizu", "tecno", "infinix",
    ];
    if ANDROID.iter().any(|a| m.contains(a)) || all.contains("android") || all.contains("pixel") || all.contains("galaxy") {
        return "android";
    }
    "portable_device"
}

/// iPhones and cameras expose only photos and videos over PTP, so their whole
/// storage is read. Android exposes the full file system, so only media folders are.
pub fn reads_whole_storage(device_kind: &str) -> bool {
    matches!(device_kind, "iphone" | "camera")
}

/// One file found on a device, before it becomes a [`SourceFile`].
#[derive(Clone, Debug, PartialEq)]
pub struct WalkedObject {
    /// Names from the device root: storage, folders, file name.
    pub segments: Vec<String>,
    pub object_id: String,
    pub size: Option<u64>,
    pub created_ms: Option<u64>,
    pub modified_ms: Option<u64>,
}

/// Turn walked device objects into the same records the drive adapters produce.
pub fn build_enumeration(
    root: &WpdUri,
    label: String,
    device_kind: &str,
    objects: Vec<WalkedObject>,
    mut skipped_other: u64,
    resolver: &dyn FormatResolver,
) -> Result<Enumeration> {
    let root_path = root.to_path();
    let source_id = source_id_for(SourceKind::Device, &root_path);
    let mut media = Vec::new();
    let mut sidecars = Vec::new();
    for obj in objects {
        let Some(name) = obj.segments.last().cloned() else {
            skipped_other += 1;
            continue;
        };
        let uri = WpdUri {
            device_id: root.device_id.clone(),
            segments: obj.segments.clone(),
        };
        let path = uri.to_path();
        let role = classify::role_of(Path::new(&name));
        let file_role = match role {
            Role::Media => FileRole::Media,
            Role::Sidecar => FileRole::Sidecar,
            Role::Other => {
                skipped_other += 1;
                continue;
            }
        };
        let virtual_path = obj
            .segments
            .get(root.segments.len()..)
            .filter(|rest| !rest.is_empty())
            .map(|rest| rest.join("/"));
        let rec = SourceFile {
            id: file_id_for(&path),
            source_id: source_id.clone(),
            source_kind: SourceKind::Device,
            media_kind: classify::media_kind(Path::new(&name)),
            path,
            name,
            bytes: obj.size.unwrap_or(0),
            mtime_ms: obj.modified_ms.or(obj.created_ms).unwrap_or(0),
            role: file_role,
            export_kind: None,
            sidecar_paths: Vec::new(),
            virtual_path,
            layout_hint: None,
            format: None,
            wpd: Some(WpdObjectInfo {
                device_id: root.device_id.clone(),
                object_id: obj.object_id,
                date_created_ms: obj.created_ms,
                date_modified_ms: obj.modified_ms,
            }),
        };
        match file_role {
            FileRole::Media => media.push(rec),
            FileRole::Sidecar => sidecars.push(rec),
        }
    }
    assemble_enumeration(
        &root_path,
        source_id,
        SourceKind::Device,
        None,
        label,
        Some(device_kind.to_string()),
        Some(format!("wpd_{device_kind}")),
        media,
        sidecars,
        skipped_other,
        resolver,
    )
}

/// Source adapter for a `wpd://` path. Construction is cheap; device calls happen
/// in `enumerate`.
pub struct WpdAdapter {
    uri: WpdUri,
    root: PathBuf,
    label: String,
}

impl WpdAdapter {
    pub fn new(path: &Path) -> Result<Self> {
        let uri = WpdUri::parse(&path.to_string_lossy())?;
        let root = uri.to_path();
        Ok(Self {
            label: "Portable device".into(),
            uri,
            root,
        })
    }
}

impl SourceAdapter for WpdAdapter {
    fn kind(&self) -> SourceKind {
        SourceKind::Device
    }
    fn label(&self) -> &str {
        &self.label
    }
    fn root(&self) -> &Path {
        &self.root
    }
    fn enumerate(&self, resolver: &dyn FormatResolver) -> Result<Enumeration> {
        enumerate(&self.uri, resolver)
    }
}

/// List phones and cameras attached as portable devices.
pub fn discover() -> Result<Vec<PortableDeviceInfo>> {
    #[cfg(windows)]
    {
        windows::discover()
    }
    #[cfg(not(windows))]
    {
        Err(windows_only())
    }
}

/// List media on a device (or below one folder of it).
pub fn enumerate(uri: &WpdUri, resolver: &dyn FormatResolver) -> Result<Enumeration> {
    #[cfg(windows)]
    {
        windows::enumerate(uri, resolver)
    }
    #[cfg(not(windows))]
    {
        let _ = (uri, resolver);
        Err(windows_only())
    }
}

/// Size the device reports for one file, if it reports one.
pub fn stat(uri: &WpdUri) -> Result<Option<u64>> {
    #[cfg(windows)]
    {
        windows::stat(uri)
    }
    #[cfg(not(windows))]
    {
        let _ = uri;
        Err(windows_only())
    }
}

#[derive(Clone, Debug, serde::Serialize, PartialEq)]
pub struct CopyOutReport {
    pub source: String,
    pub dest: PathBuf,
    pub bytes: u64,
    pub blake3: String,
    /// False when an identical file was already at `dest` (nothing written).
    pub created: bool,
}

/// Stream one file off the device into `dest`, then verify it. The device is only read.
pub fn copy_out(uri: &WpdUri, dest: &Path) -> Result<CopyOutReport> {
    let (expected, mut reader) = open_reader(uri)?;
    let (blake3, bytes, created) = copy_stream_verified(&mut reader, expected, dest)?;
    Ok(CopyOutReport {
        source: uri.to_string(),
        dest: dest.to_path_buf(),
        bytes,
        blake3,
        created,
    })
}

/// Open one device file for reading: (size the device reports, byte stream).
pub fn open_reader(uri: &WpdUri) -> Result<(Option<u64>, Box<dyn Read>)> {
    #[cfg(windows)]
    {
        windows::open_reader(uri)
    }
    #[cfg(not(windows))]
    {
        let _ = uri;
        Err(windows_only())
    }
}

/// Copy a stream to `dest` through a temp file beside it, then check:
/// the byte count matches what the device reported, and the file on disk hashes
/// (blake3) to what was read. Never overwrites a different existing file.
/// Returns `(blake3 hex, bytes, created)`.
pub fn copy_stream_verified(
    reader: &mut dyn Read,
    expected_size: Option<u64>,
    dest: &Path,
) -> Result<(String, u64, bool)> {
    let mut buf = vec![0u8; 1 << 20];
    if dest.exists() {
        // Already copied? Compare by reading the device side only.
        let mut hasher = blake3::Hasher::new();
        let mut total = 0u64;
        loop {
            let n = reader.read(&mut buf).map_err(|e| error::io_at(dest, e))?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
            total += n as u64;
        }
        let hash = hasher.finalize().to_hex().to_string();
        let on_disk = fs::metadata(dest).map_err(|e| error::io_at(dest, e))?.len();
        if on_disk == total && crate::commit::hash_file(dest)? == hash {
            return Ok((hash, total, false));
        }
        return Err(Error::Conflict(format!("refusing to overwrite {}", dest.display())));
    }
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| error::io_at(parent, e))?;
    }
    let tmp = crate::commit::tmp_beside(dest);
    let result = (|| -> Result<(String, u64)> {
        let mut out: File = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)
            .map_err(|e| error::io_at(&tmp, e))?;
        let mut hasher = blake3::Hasher::new();
        let mut total = 0u64;
        loop {
            let n = reader.read(&mut buf).map_err(|e| error::io_at(dest, e))?;
            if n == 0 {
                break;
            }
            out.write_all(&buf[..n]).map_err(|e| error::io_at(&tmp, e))?;
            hasher.update(&buf[..n]);
            total += n as u64;
        }
        out.flush().map_err(|e| error::io_at(&tmp, e))?;
        out.sync_all().map_err(|e| error::io_at(&tmp, e))?;
        drop(out);
        if let Some(want) = expected_size {
            if want != total {
                return Err(Error::Message(format!(
                    "copy from device was incomplete for {}: device reported {want} bytes, read {total}",
                    dest.display()
                )));
            }
        }
        let on_disk = fs::metadata(&tmp).map_err(|e| error::io_at(&tmp, e))?.len();
        let read_hash = hasher.finalize().to_hex().to_string();
        if on_disk != total || crate::commit::hash_file(&tmp)? != read_hash {
            return Err(Error::Message(format!(
                "copy verification failed for {}",
                dest.display()
            )));
        }
        Ok((read_hash, total))
    })();
    match result {
        Ok((hash, total)) => {
            if dest.exists() {
                let _ = fs::remove_file(&tmp);
                return Err(Error::Conflict(format!("refusing to overwrite {}", dest.display())));
            }
            fs::rename(&tmp, dest).map_err(|e| error::io_at(dest, e))?;
            Ok((hash, total, true))
        }
        Err(e) => {
            let _ = fs::remove_file(&tmp);
            Err(e)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::formats::PassThroughResolver;

    const DEV: &str = r"\\?\usb#vid_04e8&pid_6860&ms_comp_mtp&samsung_android#6&2c1b2e0&0&0000#{6ac27878-a6fa-4155-ba85-f98f491d4f33}";

    fn segs(v: &[&str]) -> Vec<String> {
        v.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn uri_round_trips_device_ids_and_names() {
        let uri = WpdUri::device(DEV).child("Internal shared storage").child("DCIM").child("50%/off.jpg");
        let text = uri.to_string();
        assert!(text.starts_with("wpd://%5C%5C?%5Cusb#vid_04e8"), "{text}");
        assert!(text.contains("/Internal shared storage/DCIM/50%25%2Foff.jpg"), "{text}");
        assert_eq!(WpdUri::parse(&text).unwrap(), uri);
        // A Windows join may add a backslash; it still parses.
        let joined = format!("{}\\IMG_1.jpg", uri.device_root().child("Phone").to_string());
        assert_eq!(WpdUri::parse(&joined).unwrap().segments, segs(&["Phone", "IMG_1.jpg"]));
        assert!(is_wpd_path(Path::new("WPD://x")));
        assert!(!is_wpd_path(Path::new("/tmp/wpd")));
        assert!(WpdUri::parse("wpd://").is_err());
    }

    #[test]
    fn folder_rules_pick_media_folders_only() {
        assert_eq!(folder_rule(&segs(&["DCIM"])), FolderRule::Include);
        assert_eq!(folder_rule(&segs(&["DCIM", "Camera"])), FolderRule::Include);
        assert_eq!(folder_rule(&segs(&["Pictures", "Screenshots"])), FolderRule::Include);
        assert_eq!(folder_rule(&segs(&["Movies"])), FolderRule::Include);
        assert_eq!(folder_rule(&segs(&["WhatsApp"])), FolderRule::Descend);
        assert_eq!(folder_rule(&segs(&["WhatsApp", "Media", "WhatsApp Images"])), FolderRule::Include);
        assert_eq!(folder_rule(&segs(&["WhatsApp", "Databases"])), FolderRule::Skip);
        assert_eq!(folder_rule(&segs(&["Android"])), FolderRule::Descend);
        assert_eq!(folder_rule(&segs(&["Android", "data"])), FolderRule::Skip);
        assert_eq!(
            folder_rule(&segs(&["Android", "media", "com.whatsapp", "WhatsApp", "Media", "WhatsApp Video"])),
            FolderRule::Include
        );
        assert_eq!(folder_rule(&segs(&["Download"])), FolderRule::Skip);
        assert_eq!(folder_rule(&segs(&["DCIM", ".thumbnails"])), FolderRule::Skip);
    }

    #[test]
    fn device_kinds_from_driver_strings() {
        assert_eq!(device_kind_for(Some("Apple Inc."), Some("Apple iPhone"), None), "iphone");
        assert_eq!(device_kind_for(Some("SAMSUNG Electronics Co., Ltd."), Some("SM-S918B"), None), "android");
        assert_eq!(device_kind_for(Some("Google"), Some("Pixel 8"), None), "android");
        assert_eq!(device_kind_for(Some("Canon Inc."), Some("EOS R6"), None), "camera");
        assert_eq!(device_kind_for(Some("Sony"), Some("ILCE-7M4"), None), "camera");
        assert_eq!(device_kind_for(Some("Sony"), Some("Xperia 1 V"), None), "android");
        assert_eq!(device_kind_for(Some("Garmin"), None, Some("Forerunner")), "portable_device");
        assert!(reads_whole_storage("iphone") && !reads_whole_storage("android"));
    }

    #[test]
    fn walked_objects_become_drive_style_records() {
        let root = WpdUri::device("dev1");
        let obj = |p: &[&str], id: &str, size: u64| WalkedObject {
            segments: segs(p),
            object_id: id.into(),
            size: Some(size),
            created_ms: Some(1_700_000_000_000),
            modified_ms: Some(1_700_000_500_000),
        };
        let objs = vec![
            obj(&["Internal Storage", "DCIM", "100APPLE", "IMG_0001.HEIC"], "o1", 10),
            obj(&["Internal Storage", "DCIM", "100APPLE", "IMG_0001.MOV"], "o2", 20),
            obj(&["Internal Storage", "DCIM", "100APPLE", "IMG_0001.AAE"], "o3", 3),
            obj(&["Internal Storage", "DCIM", "100APPLE", "notes.txt"], "o4", 1),
        ];
        let e = build_enumeration(&root, "Marcus's iPhone".into(), "iphone", objs, 0, &PassThroughResolver).unwrap();
        assert_eq!(e.source_kind, SourceKind::Device);
        assert_eq!(e.device_kind.as_deref(), Some("iphone"));
        assert_eq!(e.media_count, 2);
        assert_eq!(e.sidecar_count, 1);
        assert_eq!(e.skipped_other, 1);
        assert_eq!(e.root, PathBuf::from("wpd://dev1"));
        let heic = e.files.iter().find(|f| f.name == "IMG_0001.HEIC").unwrap();
        assert_eq!(heic.path, PathBuf::from("wpd://dev1/Internal Storage/DCIM/100APPLE/IMG_0001.HEIC"));
        assert_eq!(heic.virtual_path.as_deref(), Some("Internal Storage/DCIM/100APPLE/IMG_0001.HEIC"));
        assert_eq!(heic.bytes, 10);
        assert_eq!(heic.mtime_ms, 1_700_000_500_000);
        assert_eq!(heic.layout_hint.as_deref(), Some("wpd_iphone"));
        let info = heic.wpd.as_ref().unwrap();
        assert_eq!((info.object_id.as_str(), info.date_created_ms), ("o1", Some(1_700_000_000_000)));
        assert_eq!(heic.sidecar_paths.len(), 1, "{heic:?}");
        assert!(heic.sidecar_paths[0].to_string_lossy().ends_with("IMG_0001.AAE"));
        // Same ids as any other record keyed by path.
        assert_eq!(heic.id, file_id_for(&heic.path));
    }

    #[test]
    fn copy_stream_verifies_size_and_hash_and_never_overwrites() {
        let dir = std::env::temp_dir().join(format!("mnemosyne-wpd-copy-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let data = b"phone photo bytes".to_vec();
        let dest = dir.join("out/IMG_1.jpg");
        let (hash, n, created) =
            copy_stream_verified(&mut std::io::Cursor::new(data.clone()), Some(data.len() as u64), &dest).unwrap();
        assert!(created);
        assert_eq!(n, data.len() as u64);
        assert_eq!(hash, crate::commit::hash_file(&dest).unwrap());
        assert_eq!(fs::read(&dest).unwrap(), data);
        // Identical file already there: nothing written, still reported.
        let (_, _, created) =
            copy_stream_verified(&mut std::io::Cursor::new(data.clone()), None, &dest).unwrap();
        assert!(!created);
        // Different file there: refused.
        assert!(copy_stream_verified(&mut std::io::Cursor::new(b"other".to_vec()), None, &dest).is_err());
        assert_eq!(fs::read(&dest).unwrap(), data);
        // Short read compared to the size the device reported: refused, no file left.
        let short = dir.join("short.jpg");
        let err = copy_stream_verified(&mut std::io::Cursor::new(data.clone()), Some(999), &short).unwrap_err();
        assert!(err.to_string().contains("incomplete"), "{err}");
        assert!(!short.exists());
        let leftovers: Vec<_> = fs::read_dir(&dir).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().contains("mnemosyne-tmp")).collect();
        assert!(leftovers.is_empty());
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(not(windows))]
    #[test]
    fn non_windows_builds_say_portable_devices_are_windows_only() {
        let msg = discover().unwrap_err().to_string();
        assert!(msg.contains(WINDOWS_ONLY), "{msg}");
        let uri = WpdUri::device("dev1");
        assert!(enumerate(&uri, &PassThroughResolver).unwrap_err().to_string().contains(WINDOWS_ONLY));
        assert!(copy_out(&uri.child("a.jpg"), Path::new("/tmp/never-written.jpg")).unwrap_err().to_string().contains(WINDOWS_ONLY));
        assert!(!Path::new("/tmp/never-written.jpg").exists());
        let err = crate::sources::enumerate_path_default("wpd://dev1/Phone/DCIM").unwrap_err().to_string();
        assert!(err.contains(WINDOWS_ONLY), "{err}");
    }
}
