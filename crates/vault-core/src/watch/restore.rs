//! Same-model snapshot restore and experimental activity restore (tasks 4.1, 4.3, design D2).
//!
//! All watch writes go through [`crate::watch::write::write_to_newfiles`]. This module never
//! writes, renames, or deletes directly on a watch volume.

use std::collections::HashSet;
use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::snapshot::{SnapshotStatus, verify_snapshot};
use super::write::{WriteBatch, WriteFile, WriteKind, write_to_newfiles_with_progress};
use super::{
    WatchProgress, WatchProgressPhase, access_error, activity_files, find_child, read_mounted_watch,
};
use crate::archive::{read_archived, sha256_file};
use crate::{Error, Result};

/// Allowed restore groups (ADR-011, design D2).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum RestoreGroup {
    Settings,
    Sports,
    Locations,
    Records,
    Totals,
}

/// Preview of files that will be copied into `GARMIN/NEWFILES`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RestorePlan {
    pub snapshot_id: String,
    pub model: String,
    pub groups: Vec<RestoreGroup>,
    pub file_names: Vec<String>,
    #[ts(type = "number")]
    pub total_bytes: u64,
}

/// Summary after restoring system groups to `GARMIN/NEWFILES`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RestoreOutcome {
    pub snapshot_id: String,
    pub written_files: Vec<String>,
}

/// Summary after copying archived activities back to `GARMIN/NEWFILES`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ActivityRestoreOutcome {
    pub written_files: Vec<String>,
    pub skipped_already_on_watch: u32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SnapshotModelInfo {
    id: String,
    model: String,
}

/// Validates model match, snapshot checksums, and selected restore groups.
///
/// # Errors
/// Refuses empty groups, cross-model restores, damaged snapshots, or snapshots with no
/// matching `.fit` files in the chosen groups.
pub fn plan_restore(
    volume: &Path,
    snapshot_dir: &Path,
    groups: &[RestoreGroup],
) -> Result<RestorePlan> {
    let (plan, _) = build_restore_plan(volume, snapshot_dir, groups)?;
    Ok(plan)
}

/// Plans and copies verified snapshot files into `GARMIN/NEWFILES`.
///
/// # Errors
/// As [`plan_restore`] and [`write_to_newfiles_with_progress`].
pub fn execute_restore(
    volume: &Path,
    snapshot_dir: &Path,
    groups: &[RestoreGroup],
) -> Result<RestoreOutcome> {
    execute_restore_with_progress(volume, snapshot_dir, groups, |_| {})
}

/// Plans, verifies and copies snapshot files into `GARMIN/NEWFILES`, reporting progress.
///
/// # Errors
/// As [`execute_restore`].
pub fn execute_restore_with_progress<P: FnMut(WatchProgress)>(
    volume: &Path,
    snapshot_dir: &Path,
    groups: &[RestoreGroup],
    mut on_progress: P,
) -> Result<RestoreOutcome> {
    on_progress(WatchProgress {
        phase: WatchProgressPhase::Verifying,
        done: 0,
        total: 0,
    });
    let (plan, files) = build_restore_plan(volume, snapshot_dir, groups)?;
    let outcome = write_to_newfiles_with_progress(
        volume,
        &WriteBatch {
            kind: WriteKind::SystemRestore,
            files,
        },
        on_progress,
    )?;
    Ok(RestoreOutcome {
        snapshot_id: plan.snapshot_id,
        written_files: outcome.written.into_iter().map(|w| w.watch_name).collect(),
    })
}

/// Copies archived `.fit` files into `GARMIN/NEWFILES`, skipping hashes already in
/// `GARMIN/ACTIVITY` or already waiting in `GARMIN/NEWFILES` (counted as skipped). A hash
/// given more than once (several legs of one multisport file) is handled once, at its
/// first place; the outcome counts files.
///
/// # Errors
/// Refuses non-watch volumes, corrupt archives, or watch write errors.
pub fn restore_activities_to_watch(
    volume: &Path,
    archive_dir: &Path,
    archived_hashes: &[String],
) -> Result<ActivityRestoreOutcome> {
    restore_activities_to_watch_with_progress(volume, archive_dir, archived_hashes, |_| {})
}

/// Copies archived `.fit` files into `GARMIN/NEWFILES`, reporting progress.
///
/// # Errors
/// As [`restore_activities_to_watch`].
pub fn restore_activities_to_watch_with_progress<P: FnMut(WatchProgress)>(
    volume: &Path,
    archive_dir: &Path,
    archived_hashes: &[String],
    mut on_progress: P,
) -> Result<ActivityRestoreOutcome> {
    on_progress(WatchProgress {
        phase: WatchProgressPhase::Scanning,
        done: 0,
        total: 0,
    });
    let watch = read_mounted_watch(volume)?
        .ok_or_else(|| Error::NotFound("Plug in your watch first.".into()))?;
    let on_watch_hashes = hashes_on_watch(&watch.activity_dir)?;

    // Legs of one multisport file share its hash: each file is handled once, first wins.
    let mut seen = HashSet::with_capacity(archived_hashes.len());
    let mut skipped = 0_u32;
    let mut to_write = Vec::new();
    for sha in archived_hashes {
        if !seen.insert(sha.as_str()) {
            continue;
        }
        if on_watch_hashes.contains(sha) {
            skipped += 1;
            continue;
        }
        let bytes = read_archived(archive_dir, sha)?;
        to_write.push(WriteFile {
            name: format!("{}.fit", &sha[..sha.len().min(8)]),
            bytes,
        });
    }

    if to_write.is_empty() {
        return Ok(ActivityRestoreOutcome {
            written_files: Vec::new(),
            skipped_already_on_watch: skipped,
        });
    }
    let outcome = write_to_newfiles_with_progress(
        volume,
        &WriteBatch {
            kind: WriteKind::ActivityRestore,
            files: to_write,
        },
        on_progress,
    )?;
    Ok(ActivityRestoreOutcome {
        written_files: outcome.written.into_iter().map(|w| w.watch_name).collect(),
        skipped_already_on_watch: skipped,
    })
}

/// SHA-256 of every `.fit` file already on the watch: in `GARMIN/ACTIVITY` and waiting in
/// `GARMIN/NEWFILES` from an earlier restore that has not been ejected yet. Read-only. A
/// symbolic-link `NEWFILES` is not read; `write_to_newfiles` refuses it anyway.
fn hashes_on_watch(activity_dir: &Path) -> Result<HashSet<String>> {
    let mut files = activity_files(activity_dir)?;
    if let Some(garmin) = activity_dir.parent()
        && let Some(newfiles) = find_child(garmin, "NEWFILES").map_err(access_error)?
        && fs::symlink_metadata(&newfiles)
            .map_err(access_error)?
            .is_dir()
    {
        files.extend(activity_files(&newfiles)?);
    }
    let mut hashes = HashSet::with_capacity(files.len());
    for path in files {
        hashes.insert(sha256_file(&path).map_err(super::watch_error)?);
    }
    Ok(hashes)
}

fn build_restore_plan(
    volume: &Path,
    snapshot_dir: &Path,
    groups: &[RestoreGroup],
) -> Result<(RestorePlan, Vec<WriteFile>)> {
    if groups.is_empty() {
        return Err(Error::InvalidInput(
            "Select at least one restore group.".into(),
        ));
    }
    let watch = read_mounted_watch(volume)?
        .ok_or_else(|| Error::NotFound("Plug in a watch to restore to.".into()))?;
    let meta_path = snapshot_dir.join("snapshot.json");
    if !meta_path.is_file() {
        return Err(Error::NotFound("Snapshot metadata is missing.".into()));
    }
    let meta: SnapshotModelInfo = serde_json::from_slice(&fs::read(&meta_path)?)?;
    if !meta.model.eq_ignore_ascii_case(&watch.model) {
        return Err(Error::InvalidInput(format!(
            "Cannot restore a {} snapshot to a {}: settings cannot move between models.",
            meta.model, watch.model
        )));
    }
    let verification = verify_snapshot(snapshot_dir)?;
    if verification.status != SnapshotStatus::Verified {
        return Err(Error::InvalidInput(
            "This snapshot failed verification (Damaged). Choose a verified snapshot.".into(),
        ));
    }

    let garmin_dir = find_child(snapshot_dir, "GARMIN")?
        .ok_or_else(|| Error::InvalidInput("Snapshot has no GARMIN folder.".into()))?;
    let files = collect_group_files(&garmin_dir, groups)?;
    if files.is_empty() {
        return Err(Error::InvalidInput(
            "The selected restore groups have no files in this snapshot.".into(),
        ));
    }
    let file_names = files.iter().map(|f| f.name.clone()).collect();
    let total_bytes = files.iter().map(|f| f.bytes.len() as u64).sum();
    Ok((
        RestorePlan {
            snapshot_id: meta.id,
            model: meta.model,
            groups: groups.to_vec(),
            file_names,
            total_bytes,
        },
        files,
    ))
}

fn group_folders(group: RestoreGroup) -> &'static [&'static str] {
    match group {
        RestoreGroup::Settings => &["SETTINGS"],
        RestoreGroup::Sports => &["SPORTS"],
        RestoreGroup::Locations => &["LOCATION", "LOCATIONS"],
        RestoreGroup::Records => &["RECORDS"],
        RestoreGroup::Totals => &["TOTALS"],
    }
}

fn collect_group_files(garmin_dir: &Path, groups: &[RestoreGroup]) -> Result<Vec<WriteFile>> {
    let mut seen = HashSet::new();
    let mut files = Vec::new();
    for &group in groups {
        for folder in group_folders(group) {
            if let Some(dir) = find_child(garmin_dir, folder)?
                && dir.is_dir()
            {
                collect_fit_files_flat(&dir, &mut seen, &mut files)?;
            }
        }
    }
    Ok(files)
}

fn collect_fit_files_flat(
    dir: &Path,
    seen: &mut HashSet<String>,
    files: &mut Vec<WriteFile>,
) -> Result<()> {
    let mut entries = fs::read_dir(dir)?.collect::<std::io::Result<Vec<_>>>()?;
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
        let path = entry.path();
        if path.is_dir() {
            collect_fit_files_flat(&path, seen, files)?;
            continue;
        }
        let is_fit = path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("fit"));
        if !is_fit {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if !seen.insert(name.to_ascii_lowercase()) {
            return Err(Error::InvalidInput(format!(
                "Duplicate restore filename {name} in snapshot."
            )));
        }
        files.push(WriteFile {
            name,
            bytes: fs::read(&path)?,
        });
    }
    Ok(())
}

#[cfg(test)]
#[path = "restore_tests.rs"]
mod tests;
