//! The one write path to a mounted watch: `GARMIN/NEWFILES` only (ADR-011, ADR-018, tasks 2.1, 2.4).
//!
//! Every watch write (restore, experimental activity restore, course, workout, schedule) enters here.
//! This module never overwrites, deletes, or renames anything on the watch volume.

use std::collections::HashSet;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use rustix::fs::statvfs;
use serde::Serialize;
use ts_rs::TS;

use super::{WatchProgress, WatchProgressPhase, access_error, find_child};
use crate::{Error, Result};

/// Minimum spare space that must remain on the watch after writing a batch (2 MB).
pub const FREE_SPACE_BUFFER_BYTES: u64 = 2 * 1024 * 1024;

static UNIQUE_SEQ: AtomicU64 = AtomicU64::new(0);

/// What kind of files are being written into `GARMIN/NEWFILES`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum WriteKind {
    /// Restored settings, sport profiles, locations, records or totals from a snapshot.
    SystemRestore,
    /// Archived activity `.fit` files restored back to watch history (experimental).
    ActivityRestore,
    /// A course `.fit` file exported from an activity.
    Course,
    /// A structured workout `.fit` file built in the UI, optionally with its linked route's
    /// course `.fit` file in the same batch (ADR-025).
    Workout,
    /// A `FIT_TYPE_7` training schedule `.fit` file and its paired workout `.fit` files.
    Schedule,
}

/// One file in a watch write batch.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WriteFile {
    /// For system restore, the on-watch file name: a plain filename (no folders, no
    /// separators). For every other kind, a label only, recorded as
    /// `WrittenFile::original_name`; the file is written under a generated name.
    pub name: String,
    /// Complete `.fit` file bytes.
    pub bytes: Vec<u8>,
}

/// A batch of files to copy into `GARMIN/NEWFILES`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WriteBatch {
    pub kind: WriteKind,
    pub files: Vec<WriteFile>,
}

/// Summary of one file written to `GARMIN/NEWFILES`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct WrittenFile {
    pub original_name: String,
    pub watch_name: String,
    pub bytes: usize,
}

/// Result of writing a batch to `GARMIN/NEWFILES`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct WriteOutcome {
    pub written: Vec<WrittenFile>,
}

/// Copies `batch` into flat `GARMIN/NEWFILES` on `volume`, creating `NEWFILES` if missing.
///
/// # Errors
/// Refuses empty batches, path traversal, symlinks, insufficient free space (batch + 2 MB),
/// pending system restore files in `NEWFILES`, or `VolumeAccessDenied` / `Io`.
pub fn write_to_newfiles(volume: &Path, batch: &WriteBatch) -> Result<WriteOutcome> {
    write_to_newfiles_with_progress(volume, batch, |_| {})
}

/// Copies `batch` into flat `GARMIN/NEWFILES`, streaming per-file progress via `on_progress`.
///
/// # Errors
/// As [`write_to_newfiles`].
pub fn write_to_newfiles_with_progress<P: FnMut(WatchProgress)>(
    volume: &Path,
    batch: &WriteBatch,
    on_progress: P,
) -> Result<WriteOutcome> {
    let available = free_bytes_for(volume)?;
    write_to_newfiles_inner(volume, batch, available, on_progress)
}

#[cfg(test)]
pub(crate) fn write_to_newfiles_with_free_space(
    volume: &Path,
    batch: &WriteBatch,
    available_free_bytes: u64,
) -> Result<WriteOutcome> {
    write_to_newfiles_inner(volume, batch, available_free_bytes, |_| {})
}

fn write_to_newfiles_inner<P: FnMut(WatchProgress)>(
    volume: &Path,
    batch: &WriteBatch,
    available_free_bytes: u64,
    mut on_progress: P,
) -> Result<WriteOutcome> {
    if batch.files.is_empty() {
        return Err(Error::InvalidInput("Nothing to write to the watch.".into()));
    }
    validate_file_names(batch.kind, &batch.files)?;
    check_free_space(&batch.files, available_free_bytes)?;

    let garmin = resolve_garmin_dir(volume)?;
    let newfiles = ensure_newfiles_dir(&garmin)?;
    let existing = existing_names(&newfiles)?;
    let targets = plan_targets(batch, &existing)?;

    let total = u32::try_from(batch.files.len()).unwrap_or(u32::MAX);
    on_progress(WatchProgress {
        phase: WatchProgressPhase::Writing,
        done: 0,
        total,
    });
    let mut written = Vec::with_capacity(batch.files.len());
    for (idx, (file, watch_name)) in batch.files.iter().zip(targets).enumerate() {
        let dest = newfiles.join(&watch_name);
        let mut out = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&dest)
            .map_err(access_error)?;
        out.write_all(&file.bytes).map_err(access_error)?;
        out.sync_all().map_err(access_error)?;
        written.push(WrittenFile {
            original_name: file.name.clone(),
            watch_name,
            bytes: file.bytes.len(),
        });
        on_progress(WatchProgress {
            phase: WatchProgressPhase::Writing,
            done: u32::try_from(idx + 1).unwrap_or(total),
            total,
        });
    }
    Ok(WriteOutcome { written })
}

fn free_bytes_for(volume: &Path) -> Result<u64> {
    ensure_real_dir(volume, "watch volume")?;
    let stat = statvfs(volume).map_err(|e| access_error(std::io::Error::from(e)))?;
    let block_size = if stat.f_frsize > 0 {
        stat.f_frsize
    } else {
        stat.f_bsize
    };
    Ok(stat.f_bavail.saturating_mul(block_size))
}

/// Only system restore keeps `file.name` as the on-watch file name, so only it needs the
/// single-filename check. Every other kind gets a generated `[A-Z0-9]{8}.FIT` name and keeps
/// `file.name` only as a label (`WrittenFile::original_name`), which may hold `/` or `\`
/// (for example a workout called `5x1km @ 4:30/km`).
fn validate_file_names(kind: WriteKind, files: &[WriteFile]) -> Result<()> {
    for file in files {
        let name = &file.name;
        if name.is_empty() || name.contains('\0') {
            return Err(Error::InvalidInput(
                "Each file sent to the watch needs a valid name.".into(),
            ));
        }
        let path_shaped = name == "." || name == ".." || name.contains('/') || name.contains('\\');
        if kind == WriteKind::SystemRestore && path_shaped {
            return Err(Error::InvalidInput(
                "Watch file names must be a single filename without folders.".into(),
            ));
        }
    }
    Ok(())
}

fn check_free_space(files: &[WriteFile], available: u64) -> Result<()> {
    let batch_bytes: u64 = files
        .iter()
        .try_fold(0_u64, |acc, f| acc.checked_add(f.bytes.len() as u64))
        .ok_or_else(|| Error::InvalidInput("Batch is too large for the watch.".into()))?;
    let needed = batch_bytes
        .checked_add(FREE_SPACE_BUFFER_BYTES)
        .ok_or_else(|| Error::InvalidInput("Batch is too large for the watch.".into()))?;
    if available < needed {
        let mb = (needed as f64) / (1024.0 * 1024.0);
        return Err(Error::InvalidInput(format!(
            "Not enough free space on the watch. Free at least {mb:.1} MB (including 2 MB spare)."
        )));
    }
    Ok(())
}

fn ensure_real_dir(path: &Path, label: &str) -> Result<()> {
    let meta = fs::symlink_metadata(path).map_err(access_error)?;
    if meta.file_type().is_symlink() {
        return Err(Error::InvalidInput(format!(
            "Refusing to write because the {label} is a symbolic link."
        )));
    }
    if !meta.is_dir() {
        return Err(Error::InvalidInput(format!(
            "Expected a folder for {label}."
        )));
    }
    Ok(())
}

fn resolve_garmin_dir(volume: &Path) -> Result<PathBuf> {
    ensure_real_dir(volume, "watch volume")?;
    let garmin = find_child(volume, "GARMIN")
        .map_err(access_error)?
        .ok_or_else(|| Error::NotFound("The watch volume has no GARMIN folder.".into()))?;
    ensure_real_dir(&garmin, "GARMIN folder")?;
    Ok(garmin)
}

fn ensure_newfiles_dir(garmin: &Path) -> Result<PathBuf> {
    if let Some(existing) = find_child(garmin, "NEWFILES").map_err(access_error)? {
        ensure_real_dir(&existing, "GARMIN/NEWFILES")?;
        return Ok(existing);
    }
    let created = garmin.join("NEWFILES");
    fs::create_dir(&created).map_err(access_error)?;
    ensure_real_dir(&created, "GARMIN/NEWFILES")?;
    Ok(created)
}

fn existing_names(dir: &Path) -> Result<HashSet<String>> {
    let mut names = HashSet::new();
    for entry in fs::read_dir(dir).map_err(access_error)? {
        let entry = entry.map_err(access_error)?;
        names.insert(entry.file_name().to_string_lossy().to_ascii_lowercase());
    }
    Ok(names)
}

fn plan_targets(batch: &WriteBatch, existing: &HashSet<String>) -> Result<Vec<String>> {
    let mut taken = existing.clone();
    let mut names = Vec::with_capacity(batch.files.len());
    for file in &batch.files {
        match batch.kind {
            WriteKind::SystemRestore => {
                let lower = file.name.to_ascii_lowercase();
                if existing.contains(&lower) {
                    return Err(Error::InvalidInput(
                        "Eject the watch to load the earlier restore first.".into(),
                    ));
                }
                if !taken.insert(lower) {
                    return Err(Error::InvalidInput(
                        "Duplicate file name in restore batch.".into(),
                    ));
                }
                names.push(file.name.clone());
            }
            WriteKind::ActivityRestore
            | WriteKind::Course
            | WriteKind::Workout
            | WriteKind::Schedule => {
                let name = next_watch_safe_name(&taken);
                taken.insert(name.to_ascii_lowercase());
                names.push(name);
            }
        }
    }
    Ok(names)
}

fn next_watch_safe_name(taken: &HashSet<String>) -> String {
    const ALPHABET: &[u8; 36] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    loop {
        let seq = UNIQUE_SEQ.fetch_add(1, Ordering::Relaxed);
        let mut seed = secs.wrapping_mul(1_000_003).wrapping_add(seq);
        let mut stem = [b'0'; 8];
        for slot in stem.iter_mut().rev() {
            *slot = ALPHABET[(seed % 36) as usize];
            seed /= 36;
        }
        let stem_str = String::from_utf8_lossy(&stem);
        let candidate = format!("{stem_str}.FIT");
        if !taken.contains(&candidate.to_ascii_lowercase()) {
            return candidate;
        }
    }
}

#[cfg(test)]
#[path = "write_tests.rs"]
mod tests;
