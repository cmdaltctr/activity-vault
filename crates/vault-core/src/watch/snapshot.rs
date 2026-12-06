//! Full watch backup snapshots (tasks 3.1, 3.2, 3.3, design D1).
//!
//! Snapshots write into the profile folder (`watch-backups/<unit_id>/<stamp>/`), never on
//! the watch volume. A staging folder (`.tmp-<uuid>`) is moved into place only once the
//! full `GARMIN/` copy, change-check, `SHA256SUMS` manifest and `snapshot.json` succeed.

use std::collections::{BTreeMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use super::{MountedWatch, access_error, find_child, read_mounted_watch};
use crate::archive::sha256_file;
use crate::{Error, Result};

/// Default delay after mount before copying, letting the watch finish internal writes.
pub const DEFAULT_MOUNT_DELAY: Duration = Duration::from_secs(10);

/// Verification outcome of one snapshot.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum SnapshotStatus {
    Verified,
    Damaged,
}

/// Summary stored in `snapshot.json` and listed in Settings.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SnapshotSummary {
    pub id: String,
    pub unit_id: u32,
    pub model: String,
    pub firmware: Option<String>,
    pub created_at: String,
    #[ts(type = "number")]
    pub created_at_utc: i64,
    pub file_count: u32,
    #[ts(type = "number")]
    pub total_bytes: u64,
    pub changed_during_backup: Vec<String>,
    pub status: SnapshotStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SnapshotMetadata {
    id: String,
    unit_id: u32,
    model: String,
    firmware: Option<String>,
    created_at: String,
    created_at_utc: i64,
    file_count: u32,
    total_bytes: u64,
    changed_during_backup: Vec<String>,
}

/// Detailed verification report for one snapshot.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SnapshotVerification {
    pub snapshot_id: String,
    pub status: SnapshotStatus,
    pub verified_files: u32,
    pub missing_files: Vec<String>,
    pub changed_files: Vec<String>,
    pub extra_files: Vec<String>,
}

struct CopiedFile {
    rel_garmin: String,
    source: PathBuf,
    dest: PathBuf,
    bytes: u64,
    sha: String,
}

/// Captures a full snapshot of `volume`'s `GARMIN/` folder into `unit_backups_dir`.
///
/// # Errors
/// [`Error::NotFound`] when `volume` is not a watch; [`Error::VolumeAccessDenied`] when macOS
/// refuses watch reads; [`Error::Io`] on copy failures.
pub fn take_snapshot(
    volume: &Path,
    unit_backups_dir: &Path,
    mount_delay: Duration,
) -> Result<SnapshotSummary> {
    take_snapshot_with_hook(volume, unit_backups_dir, mount_delay, || {})
}

pub(crate) fn take_snapshot_with_hook<F: FnMut()>(
    volume: &Path,
    unit_backups_dir: &Path,
    mount_delay: Duration,
    mut on_copy_pass: F,
) -> Result<SnapshotSummary> {
    if !mount_delay.is_zero() {
        std::thread::sleep(mount_delay);
    }
    let watch = read_mounted_watch(volume)?
        .ok_or_else(|| Error::NotFound("The mounted volume is not a Garmin watch.".into()))?;
    let garmin_src = find_child(volume, "GARMIN")
        .map_err(access_error)?
        .ok_or_else(|| Error::NotFound("The watch has no GARMIN folder.".into()))?;

    fs::create_dir_all(unit_backups_dir)?;
    let staging = unit_backups_dir.join(format!(".tmp-{}", Uuid::new_v4().simple()));
    let outcome = build_staging_snapshot(&watch, &garmin_src, &staging, &mut on_copy_pass)
        .and_then(|meta| finalize_snapshot(unit_backups_dir, &staging, meta));
    if outcome.is_err() {
        let _ = fs::remove_dir_all(&staging);
    }
    outcome
}

/// Lists all completed snapshots under `unit_backups_dir`, newest first.
///
/// # Errors
/// [`Error::Io`] when listing folders fails; [`Error::Json`] if `snapshot.json` is corrupt.
pub fn list_snapshots(unit_backups_dir: &Path) -> Result<Vec<SnapshotSummary>> {
    if !unit_backups_dir.exists() {
        return Ok(Vec::new());
    }
    let mut list = Vec::new();
    for entry in fs::read_dir(unit_backups_dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with(".tmp-") || !entry.file_type()?.is_dir() {
            continue;
        }
        let snap_dir = entry.path();
        let meta_path = snap_dir.join("snapshot.json");
        if !meta_path.is_file() {
            continue;
        }
        let meta: SnapshotMetadata = serde_json::from_slice(&fs::read(&meta_path)?)?;
        let status = verify_snapshot(&snap_dir).map_or(SnapshotStatus::Damaged, |v| v.status);
        list.push(SnapshotSummary {
            id: meta.id,
            unit_id: meta.unit_id,
            model: meta.model,
            firmware: meta.firmware,
            created_at: meta.created_at,
            created_at_utc: meta.created_at_utc,
            file_count: meta.file_count,
            total_bytes: meta.total_bytes,
            changed_during_backup: meta.changed_during_backup,
            status,
        });
    }
    list.sort_by(|a, b| {
        b.created_at_utc
            .cmp(&a.created_at_utc)
            .then_with(|| b.id.cmp(&a.id))
    });
    Ok(list)
}

/// Re-checks every file in `snapshot_dir` against its `SHA256SUMS` manifest.
///
/// # Errors
/// [`Error::NotFound`] when `SHA256SUMS` is missing; [`Error::Io`] / [`Error::InvalidInput`]
/// when the manifest cannot be read.
pub fn verify_snapshot(snapshot_dir: &Path) -> Result<SnapshotVerification> {
    let manifest_path = snapshot_dir.join("SHA256SUMS");
    if !manifest_path.is_file() {
        return Err(Error::NotFound(
            "Snapshot has no SHA256SUMS manifest.".into(),
        ));
    }
    let manifest = parse_manifest(&fs::read_to_string(&manifest_path)?)?;
    let snapshot_id = snapshot_dir
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default()
        .to_owned();

    let mut verified_files = 0_u32;
    let mut missing_files = Vec::new();
    let mut changed_files = Vec::new();
    for (rel, expected_sha) in &manifest {
        let path = snapshot_dir.join(rel);
        if !path.is_file() {
            missing_files.push(rel.clone());
        } else if sha256_file(&path)? == *expected_sha {
            verified_files += 1;
        } else {
            changed_files.push(rel.clone());
        }
    }

    let expected_keys: HashSet<&str> = manifest.keys().map(String::as_str).collect();
    let mut extra_files = Vec::new();
    let garmin_dir = snapshot_dir.join("GARMIN");
    if garmin_dir.is_dir() {
        collect_extras(&garmin_dir, "GARMIN", &expected_keys, &mut extra_files)?;
    }
    let ok = missing_files.is_empty() && changed_files.is_empty() && extra_files.is_empty();
    Ok(SnapshotVerification {
        snapshot_id,
        status: if ok {
            SnapshotStatus::Verified
        } else {
            SnapshotStatus::Damaged
        },
        verified_files,
        missing_files,
        changed_files,
        extra_files,
    })
}

/// True if `unit_backups_dir` already holds a snapshot on `utc_date` (`YYYY-MM-DD`).
///
/// # Errors
/// As [`list_snapshots`].
pub fn has_snapshot_for_date(unit_backups_dir: &Path, utc_date: &str) -> Result<bool> {
    Ok(list_snapshots(unit_backups_dir)?
        .iter()
        .any(|s| s.created_at.starts_with(utc_date)))
}

/// Current UTC date (`YYYY-MM-DD`) and compact stamp (`YYYY-MM-DDTHHMMSS`).
#[must_use]
pub fn utc_date_today() -> String {
    let now = now_unix_secs();
    format_utc_stamp(now)[..10].to_owned()
}

fn build_staging_snapshot<F: FnMut()>(
    watch: &MountedWatch,
    garmin_src: &Path,
    staging: &Path,
    on_copy_pass: &mut F,
) -> Result<SnapshotMetadata> {
    let garmin_dest = staging.join("GARMIN");
    fs::create_dir_all(&garmin_dest)?;

    let mut copied = Vec::new();
    copy_tree(garmin_src, &garmin_dest, "", &mut copied)?;

    on_copy_pass();

    let mut changed_during_backup = Vec::new();
    for item in &mut copied {
        let src_sha = sha256_file(&item.source).map_err(super::watch_error)?;
        if src_sha != item.sha {
            let (new_bytes, new_sha) = copy_file_verified(&item.source, &item.dest)?;
            item.bytes = new_bytes;
            item.sha = new_sha;
            on_copy_pass();
            let recheck = sha256_file(&item.source).map_err(super::watch_error)?;
            if recheck != item.sha {
                changed_during_backup.push(item.rel_garmin.clone());
            }
        }
    }
    changed_during_backup.sort();

    copied.sort_by(|a, b| a.rel_garmin.cmp(&b.rel_garmin));
    let mut manifest = String::new();
    let mut total_bytes = 0_u64;
    for item in &copied {
        total_bytes = total_bytes.saturating_add(item.bytes);
        manifest.push_str(&format!("{}  GARMIN/{}\n", item.sha, item.rel_garmin));
    }
    write_atomic_file(&staging.join("SHA256SUMS"), manifest.as_bytes())?;

    let now = now_unix_secs();
    let stamp = format_utc_stamp(now);
    Ok(SnapshotMetadata {
        id: stamp.clone(),
        unit_id: watch.unit_id,
        model: watch.model.clone(),
        firmware: watch.firmware.clone(),
        created_at: stamp,
        created_at_utc: now,
        file_count: u32::try_from(copied.len()).unwrap_or(u32::MAX),
        total_bytes,
        changed_during_backup,
        // `id` may be disambiguated during finalize if two snapshots share the same second.
    })
}

fn finalize_snapshot(
    unit_backups_dir: &Path,
    staging: &Path,
    mut meta: SnapshotMetadata,
) -> Result<SnapshotSummary> {
    let mut id = meta.id.clone();
    let mut n = 2_u32;
    while unit_backups_dir.join(&id).exists() {
        id = format!("{}-{n}", meta.id);
        n += 1;
    }
    meta.id = id.clone();
    let json = serde_json::to_vec_pretty(&meta)?;
    write_atomic_file(&staging.join("snapshot.json"), &json)?;

    let final_dir = unit_backups_dir.join(&id);
    fs::rename(staging, final_dir)?;
    File::open(unit_backups_dir)?.sync_all()?;

    Ok(SnapshotSummary {
        id: meta.id,
        unit_id: meta.unit_id,
        model: meta.model,
        firmware: meta.firmware,
        created_at: meta.created_at,
        created_at_utc: meta.created_at_utc,
        file_count: meta.file_count,
        total_bytes: meta.total_bytes,
        changed_during_backup: meta.changed_during_backup,
        status: SnapshotStatus::Verified,
    })
}

fn copy_tree(
    src_dir: &Path,
    dst_dir: &Path,
    prefix: &str,
    copied: &mut Vec<CopiedFile>,
) -> Result<()> {
    let mut entries = fs::read_dir(src_dir)
        .map_err(access_error)?
        .collect::<std::io::Result<Vec<_>>>()
        .map_err(access_error)?;
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with("._") {
            continue;
        }
        let src_path = entry.path();
        let meta = fs::symlink_metadata(&src_path).map_err(access_error)?;
        if meta.file_type().is_symlink() {
            continue;
        }
        let rel = if prefix.is_empty() {
            name.clone()
        } else {
            format!("{prefix}/{name}")
        };
        let dst_path = dst_dir.join(&name);
        if meta.is_dir() {
            fs::create_dir_all(&dst_path)?;
            copy_tree(&src_path, &dst_path, &rel, copied)?;
        } else if meta.is_file() {
            let (bytes, sha) = copy_file_verified(&src_path, &dst_path)?;
            copied.push(CopiedFile {
                rel_garmin: rel,
                source: src_path,
                dest: dst_path,
                bytes,
                sha,
            });
        }
    }
    Ok(())
}

fn copy_file_verified(source: &Path, dest: &Path) -> Result<(u64, String)> {
    let bytes = fs::read(source).map_err(access_error)?;
    let expected = crate::archive::sha256_hex(&bytes);
    write_atomic_file(dest, &bytes)?;
    if sha256_file(dest)? != expected {
        return Err(Error::Io(std::io::Error::other(
            "Snapshot copy failed checksum verification.",
        )));
    }
    Ok((bytes.len() as u64, expected))
}

fn write_atomic_file(path: &Path, bytes: &[u8]) -> Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| Error::Io(std::io::Error::other("Snapshot path has no parent.")))?;
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| Error::Io(std::io::Error::other("Invalid snapshot filename.")))?;
    let tmp = parent.join(format!("{name}.tmp"));
    let mut out = OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .open(&tmp)?;
    out.write_all(bytes)?;
    out.sync_all()?;
    drop(out);
    fs::rename(&tmp, path)?;
    Ok(())
}

fn parse_manifest(text: &str) -> Result<BTreeMap<String, String>> {
    let mut out = BTreeMap::new();
    for line in text.lines() {
        if line.trim().is_empty() {
            continue;
        }
        let Some((sha, rel)) = line.split_once("  ") else {
            return Err(Error::InvalidInput("Damaged SHA256SUMS manifest.".into()));
        };
        if sha.len() != 64 || !sha.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(Error::InvalidInput("Damaged SHA256SUMS manifest.".into()));
        }
        out.insert(rel.to_owned(), sha.to_owned());
    }
    Ok(out)
}

fn collect_extras(
    dir: &Path,
    prefix: &str,
    expected: &HashSet<&str>,
    extras: &mut Vec<String>,
) -> Result<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let rel = format!("{prefix}/{name}");
        let path = entry.path();
        if entry.file_type()?.is_dir() {
            collect_extras(&path, &rel, expected, extras)?;
        } else if !expected.contains(rel.as_str()) {
            extras.push(rel);
        }
    }
    Ok(())
}

fn now_unix_secs() -> i64 {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    i64::try_from(secs).unwrap_or(i64::MAX)
}

/// Formats Unix UTC seconds as `YYYY-MM-DDTHHMMSS` using Howard Hinnant's civil calendar maths.
fn format_utc_stamp(unix_secs: i64) -> String {
    let days = unix_secs.div_euclid(86_400);
    let rem = unix_secs.rem_euclid(86_400);
    let hour = rem / 3600;
    let minute = (rem % 3600) / 60;
    let second = rem % 60;

    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = mp + if mp < 10 { 3 } else { -9 };
    let year = y + i64::from(m <= 2);
    format!("{year:04}-{m:02}-{d:02}T{hour:02}{minute:02}{second:02}")
}

#[cfg(test)]
#[path = "snapshot_tests.rs"]
mod tests;
