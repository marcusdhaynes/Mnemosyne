//! Locate and unpack social / Takeout exports, then enumerate media and sidecar files.
//! Sidecar *contents* are not parsed here — Spin's [`crate::formats::FormatResolver`] owns that.

use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};

use walkdir::WalkDir;
use zip::ZipArchive;

use crate::classify;
use crate::error::{self, Result};
use crate::file::{source_id_for, Enumeration, ExportKind, SourceKind};
use crate::formats::FormatResolver;
use crate::sources::{walk_enumeration, SourceAdapter};

pub struct ExportAdapter {
    /// Folder that will be walked (the unpacked tree, or a user-extracted folder).
    root: PathBuf,
    /// Original archive, if this adapter unpacked a zip.
    archive: Option<PathBuf>,
    kind: ExportKind,
    label: String,
    /// Temporary unpack directory to clean up later (optional).
    _staging: Option<PathBuf>,
}

impl ExportAdapter {
    pub fn from_folder(path: impl AsRef<Path>, kind: ExportKind) -> Self {
        let root = path.as_ref().to_path_buf();
        let label = format!("{} export", kind_label(kind));
        Self {
            root,
            archive: None,
            kind,
            label,
            _staging: None,
        }
    }

    pub fn from_archive(archive: impl AsRef<Path>) -> Result<Self> {
        let archive = archive.as_ref().to_path_buf();
        let staging = default_staging_dir(&archive)?;
        let report = unpack_export(&archive, &staging)?;
        let kind = report.export_kind;
        Ok(Self {
            root: report.root,
            archive: Some(archive),
            kind,
            label: format!("{} export", kind_label(kind)),
            _staging: Some(staging),
        })
    }

    pub fn export_kind(&self) -> ExportKind {
        self.kind
    }
}

impl SourceAdapter for ExportAdapter {
    fn kind(&self) -> SourceKind {
        SourceKind::Export
    }
    fn label(&self) -> &str {
        &self.label
    }
    fn root(&self) -> &Path {
        &self.root
    }
    fn enumerate(&self, resolver: &dyn FormatResolver) -> Result<Enumeration> {
        let root = std::fs::canonicalize(&self.root).unwrap_or_else(|_| self.root.clone());
        walk_enumeration(
            &root,
            source_id_for(SourceKind::Export, self.archive.as_deref().unwrap_or(&root)),
            SourceKind::Export,
            Some(self.kind),
            self.label.clone(),
            None,
            Some(self.kind.as_str().to_string()),
            &[],
            resolver,
        )
    }
}

fn kind_label(kind: ExportKind) -> &'static str {
    match kind {
        ExportKind::Takeout => "Google Takeout",
        ExportKind::Instagram => "Instagram",
        ExportKind::Facebook => "Facebook",
        ExportKind::Snapchat => "Snapchat",
        ExportKind::Tiktok => "TikTok",
        ExportKind::Unknown => "Social",
    }
}

fn default_staging_dir(archive: &Path) -> Result<PathBuf> {
    let parent = archive.parent().unwrap_or_else(|| Path::new("."));
    let stem = archive
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "export".into());
    let dir = parent.join(format!(".{stem}.mnemosyne-unpacked"));
    fs::create_dir_all(&dir).map_err(|e| error::io_at(&dir, e))?;
    Ok(dir)
}

#[derive(Clone, Debug, serde::Serialize)]
pub struct UnpackReport {
    pub archive: PathBuf,
    pub root: PathBuf,
    pub export_kind: ExportKind,
    pub extracted: usize,
    pub skipped: usize,
}

/// Unpack a zip export, keeping media and sidecar entries only. Rejects zip-slip paths.
pub fn unpack_export(archive: &Path, dest: &Path) -> Result<UnpackReport> {
    fs::create_dir_all(dest).map_err(|e| error::io_at(dest, e))?;
    let file = File::open(archive).map_err(|e| error::io_at(archive, e))?;
    let mut zip = ZipArchive::new(file)?;
    let mut extracted = 0usize;
    let mut skipped = 0usize;
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i)?;
        let Some(rel) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
            skipped += 1;
            continue;
        };
        if entry.is_dir() {
            let dir = dest.join(&rel);
            fs::create_dir_all(&dir).map_err(|e| error::io_at(&dir, e))?;
            continue;
        }
        let name = rel
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_string();
        let keep = classify::role_of(&rel) != classify::Role::Other
            || classify::is_sidecar_name(&name)
            || is_export_manifest(&rel);
        if !keep {
            skipped += 1;
            continue;
        }
        let out_path = dest.join(&rel);
        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent).map_err(|e| error::io_at(parent, e))?;
        }
        let mut out = File::create(&out_path).map_err(|e| error::io_at(&out_path, e))?;
        io::copy(&mut entry, &mut out).map_err(|e| error::io_at(&out_path, e))?;
        extracted += 1;
    }
    let export_kind = detect_export_kind(dest).unwrap_or(ExportKind::Unknown);
    Ok(UnpackReport {
        archive: archive.to_path_buf(),
        root: dest.to_path_buf(),
        export_kind,
        extracted,
        skipped,
    })
}

fn is_export_manifest(path: &Path) -> bool {
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    matches!(
        name.as_str(),
        "archive_browser.html"
            | "index.html"
            | "memories_history.html"
            | "memories_history.json"
            | "user_data.json"
            | "posts_1.json"
            | "media.json"
            | "your_posts.json"
            | "metadata.json"
    ) || name.contains("memories_history")
}

/// One part of a folder tree that is a specific export, for example the `Takeout`
/// subfolder of a folder that also holds ordinary camera folders.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct ExportRegion {
    /// Relative to the scanned root; empty when the root itself is the export.
    pub rel: PathBuf,
    pub kind: ExportKind,
}

const REGION_DEPTH: usize = 6;
const GOOGLE_PHOTOS_NAMES: &[&str] = &["google photos", "google fotos", "google foto"];

/// Takeout's per-file sidecar, including the truncated forms Takeout writes when
/// the name is long (`.supplemental-metadata.json`, `.supplemental-metada.json`, `.suppl.json`).
pub fn is_supplemental_metadata_name(lower_name: &str) -> bool {
    lower_name.ends_with(".json") && lower_name.contains(".suppl")
}

/// Older Takeout sidecars are `<media name>.json`, for example `IMG_0001.jpg.json`.
fn is_media_json_name(lower_name: &str) -> bool {
    let Some(stem) = lower_name.strip_suffix(".json") else {
        return false;
    };
    classify::role_of(Path::new(stem)) == classify::Role::Media
}

#[derive(Default)]
struct Candidate {
    kind: Option<ExportKind>,
    confirmed: bool,
}

/// Find every export inside `root`, each anchored at the folder where it starts.
/// Looks at names and locations only; does not parse JSON bodies.
///
/// A Takeout needs real Takeout signals: a `Takeout` folder only counts when it
/// holds `Google Photos` (or its localized name), `archive_browser.html`, or
/// Takeout JSON sidecars; a `Google Photos` folder only counts with sidecars or
/// album `metadata.json`; loose supplemental-metadata JSON marks its own folder.
/// Outer regions win over regions nested inside them.
pub fn detect_export_regions(root: &Path) -> Vec<ExportRegion> {
    let entries = shallow_entries(root);
    regions_from_entries(&entries)
}

/// (lower-cased components relative to root, is_dir)
fn shallow_entries(root: &Path) -> Vec<(Vec<String>, bool)> {
    let mut out = Vec::new();
    for entry in WalkDir::new(root)
        .follow_links(false)
        .min_depth(1)
        .max_depth(REGION_DEPTH)
        .into_iter()
        .flatten()
    {
        let Ok(rel) = entry.path().strip_prefix(root) else {
            continue;
        };
        let comps: Vec<String> = rel
            .components()
            .map(|c| c.as_os_str().to_string_lossy().to_lowercase())
            .collect();
        out.push((comps, entry.file_type().is_dir()));
    }
    out
}

fn regions_from_entries(entries: &[(Vec<String>, bool)]) -> Vec<ExportRegion> {
    use std::collections::BTreeMap;
    // anchor (lower-cased components) -> candidate
    let mut cands: BTreeMap<Vec<String>, Candidate> = BTreeMap::new();
    let mut mark = |anchor: &[String], kind: ExportKind, strong: bool| {
        let c = cands.entry(anchor.to_vec()).or_default();
        match c.kind {
            None => c.kind = Some(kind),
            Some(k) if k != kind => {
                // Two kinds anchored at the same folder: keep the confirmed one.
                if c.confirmed || !strong {
                    return;
                }
                c.kind = Some(kind);
            }
            _ => {}
        }
        c.confirmed |= strong;
    };

    for (comps, is_dir) in entries {
        let n = comps.len();
        let name = comps[n - 1].as_str();
        let dir_upto = if *is_dir { n } else { n - 1 };

        // --- Google Takeout ---
        for i in 0..dir_upto {
            let c = comps[i].as_str();
            if c == "takeout" {
                let next = comps.get(i + 1).map(String::as_str);
                let signal = matches!(next, Some(x) if GOOGLE_PHOTOS_NAMES.contains(&x))
                    || (!is_dir && i + 2 == n && name == "archive_browser.html")
                    || (!is_dir && (is_supplemental_metadata_name(name) || is_media_json_name(name)));
                mark(&comps[..=i], ExportKind::Takeout, signal);
            } else if GOOGLE_PHOTOS_NAMES.contains(&c) && (i == 0 || comps[i - 1] != "takeout") {
                let signal = !is_dir
                    && (is_supplemental_metadata_name(name) || is_media_json_name(name) || name == "metadata.json");
                mark(&comps[..=i], ExportKind::Takeout, signal);
            }
        }
        if !is_dir && is_supplemental_metadata_name(name) {
            // Loose Takeout sidecars (a user who extracted only the photo folders).
            mark(&comps[..n - 1], ExportKind::Takeout, true);
        }

        // --- Instagram ---
        for i in 0..dir_upto {
            let c = comps[i].as_str();
            if c == "your_instagram_activity" {
                mark(&comps[..i], ExportKind::Instagram, true);
            } else if c.contains("instagram") {
                mark(&comps[..=i], ExportKind::Instagram, true);
            } else if c == "posts" && i > 0 && comps[i - 1] == "media" {
                mark(&comps[..i - 1], ExportKind::Instagram, false);
            }
        }
        if !is_dir && (name == "posts_1.json" || name == "media.json") && n >= 2 {
            let parent = comps[n - 2].as_str();
            if parent == "media" || parent == "content" {
                mark(&comps[..n - 2], ExportKind::Instagram, true);
            }
        }

        // --- Facebook ---
        for i in 0..dir_upto {
            let c = comps[i].as_str();
            if c == "your_facebook_activity" || c == "photos_and_videos" {
                mark(&comps[..i], ExportKind::Facebook, true);
            } else if c.contains("facebook") {
                mark(&comps[..=i], ExportKind::Facebook, true);
            }
        }
        if !is_dir && name == "your_posts.json" {
            let anchor = if n >= 2 && comps[n - 2] == "posts" { n - 2 } else { n - 1 };
            mark(&comps[..anchor], ExportKind::Facebook, true);
        }

        // --- Snapchat ---
        for i in 0..dir_upto {
            let c = comps[i].as_str();
            if c.contains("snapchat") {
                mark(&comps[..=i], ExportKind::Snapchat, true);
            } else if c == "memories" {
                // Weak on its own: plenty of people have a "Memories" folder.
                mark(&comps[..i], ExportKind::Snapchat, false);
            }
        }
        if !is_dir && name.starts_with("memories_history") {
            let anchor = if n >= 2 && (comps[n - 2] == "json" || comps[n - 2] == "html") { n - 2 } else { n - 1 };
            mark(&comps[..anchor], ExportKind::Snapchat, true);
        }

        // --- TikTok ---
        for i in 0..dir_upto {
            if comps[i].contains("tiktok") {
                mark(&comps[..=i], ExportKind::Tiktok, true);
            }
        }
        if !is_dir && name.starts_with("user_data") && name.ends_with(".json") {
            mark(&comps[..n - 1], ExportKind::Tiktok, true);
        }
    }

    // Confirmed anchors, outermost first; drop anything nested inside a kept region.
    let mut confirmed: Vec<(Vec<String>, ExportKind)> = cands
        .into_iter()
        .filter_map(|(a, c)| if c.confirmed { c.kind.map(|k| (a, k)) } else { None })
        .collect();
    confirmed.sort_by_key(|(a, _)| a.len());
    let mut kept: Vec<(Vec<String>, ExportKind)> = Vec::new();
    for (anchor, kind) in confirmed {
        if kept.iter().any(|(k, _)| anchor.starts_with(k)) {
            continue;
        }
        kept.push((anchor, kind));
    }
    // Map lower-cased anchors back to the on-disk spelling.
    kept.into_iter()
        .map(|(anchor, kind)| ExportRegion {
            rel: anchor.iter().collect(),
            kind,
        })
        .collect()
}

/// The single export kind for the whole folder, if there is one: either the
/// folder itself is an export, or every media/sidecar file in it sits inside
/// exports of the same kind (for example an unpacked zip whose only top folder
/// is `Takeout/`). Mixed folders return `None`; use [`detect_export_regions`]
/// to label their parts.
pub fn detect_export_kind(root: &Path) -> Option<ExportKind> {
    let entries = shallow_entries(root);
    let regions = regions_from_entries(&entries);
    whole_kind(&entries, &regions)
}

fn whole_kind(entries: &[(Vec<String>, bool)], regions: &[ExportRegion]) -> Option<ExportKind> {
    let first = regions.first()?;
    if let Some(r) = regions.iter().find(|r| r.rel.as_os_str().is_empty()) {
        return Some(r.kind);
    }
    if regions.iter().any(|r| r.kind != first.kind) {
        return None;
    }
    let anchors: Vec<Vec<String>> = regions
        .iter()
        .map(|r| r.rel.components().map(|c| c.as_os_str().to_string_lossy().to_lowercase()).collect())
        .collect();
    let outside = entries.iter().any(|(comps, is_dir)| {
        !is_dir
            && classify::role_of(Path::new(comps.last().unwrap())) != classify::Role::Other
            && !anchors.iter().any(|a| comps.starts_with(a))
    });
    if outside {
        None
    } else {
        Some(first.kind)
    }
}

/// Fix the on-disk spelling of region paths (detection lower-cases names).
pub(crate) fn resolve_region_paths(root: &Path, regions: Vec<ExportRegion>) -> Vec<ExportRegion> {
    regions
        .into_iter()
        .map(|r| {
            let mut actual = PathBuf::new();
            for comp in r.rel.components() {
                let want = comp.as_os_str().to_string_lossy().to_lowercase();
                let dir = root.join(&actual);
                let found = fs::read_dir(&dir).ok().and_then(|rd| {
                    rd.flatten()
                        .map(|e| e.file_name())
                        .find(|n| n.to_string_lossy().to_lowercase() == want)
                });
                actual.push(found.unwrap_or_else(|| comp.as_os_str().to_os_string()));
            }
            ExportRegion { rel: actual, kind: r.kind }
        })
        .collect()
}

/// Regions with on-disk spelling, plus the whole-folder kind if there is one.
pub fn analyze_exports(root: &Path) -> (Option<ExportKind>, Vec<ExportRegion>) {
    let entries = shallow_entries(root);
    let regions = regions_from_entries(&entries);
    let whole = whole_kind(&entries, &regions);
    (whole, resolve_region_paths(root, regions))
}
