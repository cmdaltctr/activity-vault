//! Listing saved watch snapshots and the once-a-day auto-backup check (tasks 3.2, 3.3).
//!
//! [`has_snapshot_for_date`] runs on every watch poll, so it reads only each `snapshot.json`
//! and never hashes snapshot files. [`list_snapshots`] (the Settings list) verifies every
//! snapshot against its `SHA256SUMS` manifest.

use std::fs;
use std::path::{Path, PathBuf};

use super::snapshot::{SnapshotMetadata, SnapshotStatus, SnapshotSummary};
use super::snapshot_verify::verify_snapshot;
use crate::Result;

/// Lists all completed snapshots under `unit_backups_dir`, newest first.
///
/// A snapshot whose `snapshot.json` cannot be read or parsed is still listed, as `Damaged`
/// under its folder name and after every readable snapshot, so one bad file never hides the
/// others and the owner can still delete it.
///
/// # Errors
/// [`crate::Error::Io`] when the snapshot folders cannot be listed.
pub fn list_snapshots(unit_backups_dir: &Path) -> Result<Vec<SnapshotSummary>> {
    let mut list = Vec::new();
    for snap_dir in snapshot_dirs(unit_backups_dir)? {
        let summary = match read_metadata(&snap_dir) {
            Some(meta) => {
                let status =
                    verify_snapshot(&snap_dir).map_or(SnapshotStatus::Damaged, |v| v.status);
                meta.into_summary(status)
            }
            None => unreadable_summary(unit_backups_dir, &snap_dir),
        };
        list.push(summary);
    }
    list.sort_by(|a, b| {
        b.created_at_utc
            .cmp(&a.created_at_utc)
            .then_with(|| b.id.cmp(&a.id))
    });
    Ok(list)
}

/// True if `unit_backups_dir` already holds a snapshot on `utc_date` (`YYYY-MM-DD`).
///
/// Reads only `snapshot.json` files, stopping at the first match. A snapshot whose metadata
/// cannot be read does not count, so the next auto-backup replaces it with a good one.
///
/// # Errors
/// [`crate::Error::Io`] when the snapshot folders cannot be listed.
pub fn has_snapshot_for_date(unit_backups_dir: &Path, utc_date: &str) -> Result<bool> {
    for snap_dir in snapshot_dirs(unit_backups_dir)? {
        if read_metadata(&snap_dir).is_some_and(|meta| meta.created_at.starts_with(utc_date)) {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Completed snapshot folders: not `.tmp-` staging folders, and holding a `snapshot.json`.
fn snapshot_dirs(unit_backups_dir: &Path) -> Result<Vec<PathBuf>> {
    if !unit_backups_dir.exists() {
        return Ok(Vec::new());
    }
    let mut dirs = Vec::new();
    for entry in fs::read_dir(unit_backups_dir)? {
        let entry = entry?;
        let name = entry.file_name();
        if name.to_string_lossy().starts_with(".tmp-") || !entry.file_type()?.is_dir() {
            continue;
        }
        let snap_dir = entry.path();
        if snap_dir.join("snapshot.json").is_file() {
            dirs.push(snap_dir);
        }
    }
    Ok(dirs)
}

/// The parsed `snapshot.json`, or `None` when it cannot be read or parsed.
fn read_metadata(snap_dir: &Path) -> Option<SnapshotMetadata> {
    let bytes = fs::read(snap_dir.join("snapshot.json")).ok()?;
    serde_json::from_slice(&bytes).ok()
}

/// A `Damaged` entry for a snapshot whose metadata is unreadable. Its folder name is the id
/// and the creation stamp; it sorts last (`created_at_utc` 0) with no file counts.
fn unreadable_summary(unit_backups_dir: &Path, snap_dir: &Path) -> SnapshotSummary {
    let id = snap_dir
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let unit_id = unit_backups_dir
        .file_name()
        .and_then(|n| n.to_str())
        .and_then(|n| n.parse::<u32>().ok())
        .unwrap_or(0);
    SnapshotSummary {
        id: id.clone(),
        unit_id,
        model: String::new(),
        firmware: None,
        created_at: id,
        created_at_utc: 0,
        file_count: 0,
        total_bytes: 0,
        changed_during_backup: Vec::new(),
        status: SnapshotStatus::Damaged,
    }
}
