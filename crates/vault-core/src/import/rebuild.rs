//! Staged rebuild of a profile database from its archive (task 5.7, design D13).
//!
//! Rust cannot decode FIT files, so the UI drives the rebuild:
//!
//! 1. [`begin_rebuild`] creates a new, empty database next to the live one
//!    (`activities.rebuild.db`) and lists the archived files by hash.
//! 2. For each FIT hash, the UI reads the bytes with [`RebuildSession::read_file`], decodes
//!    and normalises them, then calls [`insert_rebuilt`] (the file's activities, one per
//!    session) or
//!    [`record_rebuilt_skipped`] (a damaged file or one with no activity). For each Garmin
//!    Connect JSON hash it calls [`insert_rebuilt_json`], which parses the file in Rust
//!    exactly as an import does (ADR-017).
//! 3. [`commit_rebuild`] swaps the new database in, or [`abort_rebuild`] deletes it.
//!
//! The live database is never written until the swap, so a failed or cancelled rebuild
//! leaves it as it was (spec "Rebuild fails"). A session dropped without commit or abort
//! (a crash) leaves the new database behind; the next [`begin_rebuild`] deletes it.
//!
//! Only archived files come back. Hashes recorded as `not_activity`, `duplicate_activity`
//! or `damaged` with no archive copy are lost, and are recorded again on the next scan.

use std::collections::HashSet;
use std::path::PathBuf;

use rusqlite::Connection;
use serde::Serialize;
use ts_rs::TS;

use super::garmin_json::{JsonImportResult, JsonParse, MALFORMED_REASON, classify_and_parse};
use super::rebuild_files::{
    STAGING_NAME, finish_database, list_archived, remove_database_files, swap_in,
};
use super::save::{
    INSERT_FILE, SaveOutcome, activity_exists, check_legs, insert_file, insert_legs, record_skipped,
};
use super::save_json::insert_parsed_json;
use super::save_monitoring::{insert_monitoring, validate_monitoring};
use crate::archive::{ArchiveKind, archive_path_kind, sha256_hex};
use crate::domain::{FileStatus, ParsedActivity, ParsedMonitoring};
use crate::paths::VaultPaths;
use crate::{Error, Result, Uuid, db};

/// A started rebuild, for the UI's loop: read, decode, then insert or skip each file by
/// index, `0..total`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RebuildStart {
    /// The session to pass to every later rebuild call.
    pub session_id: String,
    /// Archived files to handle.
    pub total: u32,
    /// The kind of each file, by index: `fit` files are read and decoded in the UI,
    /// `json` files are stored with `insert_rebuilt_json`.
    pub file_kinds: Vec<ArchiveKind>,
}

/// What a rebuild did, for the result screen.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RebuildCounts {
    /// Archived files handled: the sum of every other count but `activities_stored`.
    pub files_read: u32,
    /// Activity files stored in the new database, one per file whatever its leg count.
    pub activity_files_stored: u32,
    /// Activities stored: one per session (leg), so a triathlon file adds five.
    pub activities_stored: u32,
    /// Monitoring files merged into the new database.
    pub monitoring_stored: u32,
    /// Garmin Connect JSON files stored in the new database.
    pub json_stored: u32,
    /// Files skipped because their activity was already stored from another file.
    pub duplicates_skipped: u32,
    /// Files the UI could not read or decode.
    pub damaged: u32,
    /// Valid FIT files that hold no activity.
    pub not_activity: u32,
}

/// A rebuild in progress: the open new database and the archived files still to handle.
pub struct RebuildSession {
    conn: Connection,
    live: PathBuf,
    staging: PathBuf,
    archive_dir: PathBuf,
    hashes: Vec<String>,
    kinds: Vec<ArchiveKind>,
    remaining: HashSet<String>,
    counts: RebuildCounts,
}

/// Starts a rebuild of the profile's database.
///
/// Deletes a new database left by an earlier rebuild that did not finish, creates a new
/// one with the current schema, and lists the archived files. The live database is not
/// opened or changed.
///
/// # Errors
/// [`Error::NotFound`] when the profile folder does not exist; [`Error::Io`] when the
/// archive folder cannot be read or an old new database cannot be deleted;
/// [`Error::Sqlite`] when the new database cannot be created.
pub fn begin_rebuild(paths: &VaultPaths, profile: Uuid) -> Result<RebuildSession> {
    let folder = paths.profile_dir(profile);
    if !folder.is_dir() {
        return Err(Error::NotFound(
            "This profile does not exist, so its database cannot be rebuilt.".into(),
        ));
    }
    let staging = folder.join(STAGING_NAME);
    remove_database_files(&staging)?;
    let archive_dir = paths.archive_dir(profile);
    let (hashes, kinds): (Vec<String>, _) = list_archived(&archive_dir)?.into_iter().unzip();
    let conn = db::open_app(&staging)?;
    Ok(RebuildSession {
        conn,
        live: paths.database(profile),
        staging,
        archive_dir,
        remaining: hashes.iter().cloned().collect(),
        hashes,
        kinds,
        counts: RebuildCounts::default(),
    })
}

/// Stores the legs of one decoded archived file in the new database, with the same rows,
/// checks ([`check_legs`]) and duplicate rule as an import (design D2, D3, D5).
///
/// - A file whose `(device_serial, time_created)` is already in the new database is
///   recorded as `duplicate_activity`, adds none of its legs and returns
///   [`SaveOutcome::DuplicateActivity`].
/// - Otherwise the `files` row (`imported`) and every leg's rows are written in one
///   transaction, and it returns [`SaveOutcome::Imported`].
///
/// # Errors
/// - [`Error::InvalidInput`] when the legs fail [`check_legs`] (nothing is written and the
///   file stays waiting), or the hash is not one of this rebuild's files or was handled.
/// - [`Error::Io`] when the archived file is gone.
/// - [`Error::Sqlite`] when the database refuses a row. The transaction is rolled back, no
///   leg is stored, nothing is counted, and the caller should abort the rebuild.
pub fn insert_rebuilt(
    session: &mut RebuildSession,
    sha: &str,
    legs: &[ParsedActivity],
) -> Result<SaveOutcome> {
    let first = check_legs(legs)?;
    let leg_count = u32::try_from(legs.len()).map_err(|_| too_large())?;
    let (name, size) = session.pending_file(sha, Some(ArchiveKind::Fit))?;
    if activity_exists(&session.conn, first.device_serial, first.time_created)? {
        let status = FileStatus::DuplicateActivity;
        record_skipped(&session.conn, sha, &name, size, status)?;
        session.handled(sha);
        session.counts.duplicates_skipped += 1;
        return Ok(SaveOutcome::DuplicateActivity);
    }
    let size = i64::try_from(size).map_err(|_| too_large())?;
    let tx = session.conn.transaction()?;
    insert_file(&tx, INSERT_FILE, sha, &name, size, FileStatus::Imported)?;
    insert_legs(&tx, sha, legs)?;
    tx.commit()?;
    session.handled(sha);
    session.counts.activity_files_stored += 1;
    session.counts.activities_stored += leg_count;
    Ok(SaveOutcome::Imported)
}

/// Stores one decoded archived monitoring file in the new database using the same merge
/// rules as [`super::save::save_monitoring`].
///
/// # Errors
/// - [`Error::InvalidInput`] when the hash is not waiting in this rebuild or any monitoring
///   field fails validation.
/// - [`Error::Io`] when the archived file is gone.
/// - [`Error::Sqlite`] when the database refuses a row.
pub fn insert_rebuilt_monitoring(
    session: &mut RebuildSession,
    sha: &str,
    parsed: &ParsedMonitoring,
) -> Result<SaveOutcome> {
    validate_monitoring(parsed)?;
    let (name, size) = session.pending_file(sha, Some(ArchiveKind::Fit))?;
    let size = i64::try_from(size).map_err(|_| too_large())?;
    let tx = session.conn.transaction()?;
    insert_file(&tx, INSERT_FILE, sha, &name, size, FileStatus::Imported)?;
    insert_monitoring(&tx, sha, parsed)?;
    tx.commit()?;
    session.handled(sha);
    session.counts.monitoring_stored += 1;
    Ok(SaveOutcome::Imported)
}

/// Parses one archived Garmin Connect JSON file and stores its rows in the new database,
/// with the same [`classify_and_parse`] and transaction as an import, so a rebuild gives
/// the same rows (ADR-017).
///
/// A file that no longer holds supported records is recorded as `not_activity`, and one
/// that is not valid JSON as `damaged`.
///
/// # Errors
/// - [`Error::InvalidInput`] when the hash is not a JSON file waiting in this rebuild.
/// - [`Error::ArchiveDamaged`] when the archived copy no longer matches its hash. Nothing
///   is written: the UI records it with [`record_rebuilt_skipped`] and goes on.
/// - [`Error::Io`] when the archived file cannot be read.
/// - [`Error::Sqlite`] when the database refuses a row. The transaction is rolled back.
pub fn insert_rebuilt_json(session: &mut RebuildSession, sha: &str) -> Result<JsonImportResult> {
    let (name, size) = session.pending_file(sha, Some(ArchiveKind::Json))?;
    let bytes = session.read_verified(sha, ArchiveKind::Json)?;
    let result = match classify_and_parse(&bytes) {
        JsonParse::Parsed(parsed) => {
            let size = i64::try_from(size).map_err(|_| too_large())?;
            insert_parsed_json(&mut session.conn, sha, &name, size, &parsed)?;
            session.counts.json_stored += 1;
            JsonImportResult::Saved {
                outcome: SaveOutcome::Imported,
            }
        }
        JsonParse::NotSupported => {
            record_skipped(&session.conn, sha, &name, size, FileStatus::NotActivity)?;
            session.counts.not_activity += 1;
            JsonImportResult::NotActivity
        }
        JsonParse::Malformed => {
            record_skipped(&session.conn, sha, &name, size, FileStatus::Damaged)?;
            session.counts.damaged += 1;
            JsonImportResult::Damaged {
                reason: MALFORMED_REASON.into(),
            }
        }
    };
    session.handled(sha);
    Ok(result)
}

/// Records an archived file that the UI could not decode (`damaged`) or that holds no
/// activity (`not_activity`), the same way an import records it.
///
/// # Errors
/// [`Error::InvalidInput`] for any other status, or a hash that is not one of this
/// rebuild's files or was already handled; [`Error::Io`] when the archived file is gone;
/// [`Error::Sqlite`] when the insert fails.
pub fn record_rebuilt_skipped(
    session: &mut RebuildSession,
    sha: &str,
    status: FileStatus,
) -> Result<()> {
    if !matches!(status, FileStatus::Damaged | FileStatus::NotActivity) {
        return Err(Error::InvalidInput(
            "A rebuild can only record a file as damaged or as not an activity.".into(),
        ));
    }
    let (name, size) = session.pending_file(sha, None)?;
    record_skipped(&session.conn, sha, &name, size, status)?;
    session.handled(sha);
    match status {
        FileStatus::Damaged => session.counts.damaged += 1,
        _ => session.counts.not_activity += 1,
    }
    Ok(())
}

/// Swaps the new database in and returns the counts for the result screen.
///
/// The caller MUST close every connection to the live database first (the Tauri layer
/// closes the GUI connection, then reopens it after this returns). Steps:
///
/// 1. Checkpoint the new database, switch it out of WAL mode and close it, so it is one
///    self-contained file with no `-wal` or `-shm`; then fsync it.
/// 2. Delete the live database's `-wal` and `-shm`, so SQLite never pairs the new
///    database with an old write-ahead log.
/// 3. Rename the new database over the live one (atomic), then fsync the folder.
///
/// It refuses to swap while any archived file is not yet handled, so a rebuild never
/// silently drops activities. On any failure the new database is deleted and the live one
/// is left in place.
///
/// # Errors
/// [`Error::InvalidInput`] when a file of this rebuild was not handled;
/// [`Error::Sqlite`] or [`Error::Io`] when a step fails.
pub fn commit_rebuild(session: RebuildSession) -> Result<RebuildCounts> {
    let RebuildSession {
        conn,
        live,
        staging,
        remaining,
        counts,
        ..
    } = session;
    let result = if remaining.is_empty() {
        finish_database(conn, &staging).and_then(|()| swap_in(&staging, &live))
    } else {
        drop(conn);
        Err(Error::InvalidInput(
            "The rebuild did not read every file, so the old database was kept. Start the \
             rebuild again."
                .into(),
        ))
    };
    if let Err(err) = result {
        // Best effort: the error above is the one the user needs to see.
        let _ = remove_database_files(&staging);
        return Err(err);
    }
    Ok(counts)
}

/// Deletes the new database and its side files. The live database is not touched.
///
/// # Errors
/// [`Error::Io`] when a file cannot be deleted. The next [`begin_rebuild`] tries again.
pub fn abort_rebuild(session: RebuildSession) -> Result<()> {
    let RebuildSession { conn, staging, .. } = session;
    drop(conn);
    remove_database_files(&staging)
}

impl RebuildSession {
    /// The archived files to handle, by SHA-256, sorted.
    #[must_use]
    pub fn hashes(&self) -> &[String] {
        &self.hashes
    }

    /// The kind of each file in [`RebuildSession::hashes`], by index.
    #[must_use]
    pub fn kinds(&self) -> &[ArchiveKind] {
        &self.kinds
    }

    /// The counts so far.
    #[must_use]
    pub fn counts(&self) -> RebuildCounts {
        self.counts
    }

    /// Reads one archived FIT file of this rebuild and checks its SHA-256. The file is
    /// never changed, also when it no longer matches.
    ///
    /// # Errors
    /// [`Error::InvalidInput`] when the hash is not one of this rebuild's FIT files;
    /// [`Error::ArchiveDamaged`] when the file no longer matches its hash (the UI records
    /// it as damaged and goes on); [`Error::Io`] when the file cannot be read.
    pub fn read_file(&self, sha: &str) -> Result<Vec<u8>> {
        if self.kind_of(sha) != Some(ArchiveKind::Fit) {
            return Err(not_in_rebuild());
        }
        self.read_verified(sha, ArchiveKind::Fit)
    }

    /// The kind of one of this rebuild's files.
    fn kind_of(&self, sha: &str) -> Option<ArchiveKind> {
        let index = self.hashes.binary_search_by(|h| h.as_str().cmp(sha)).ok()?;
        self.kinds.get(index).copied()
    }

    /// The archived bytes, refused when they no longer match their hash.
    fn read_verified(&self, sha: &str, kind: ArchiveKind) -> Result<Vec<u8>> {
        let bytes = std::fs::read(archive_path_kind(&self.archive_dir, sha, kind)?)?;
        if sha256_hex(&bytes) != sha {
            return Err(Error::ArchiveDamaged {
                sha: sha.to_owned(),
            });
        }
        Ok(bytes)
    }

    /// The archive file name and size of a file not yet handled in this rebuild, refused
    /// when it is not of `expected` (any kind when `None`).
    fn pending_file(&self, sha: &str, expected: Option<ArchiveKind>) -> Result<(String, u64)> {
        let kind = self
            .kind_of(sha)
            .filter(|kind| self.remaining.contains(sha) && expected.is_none_or(|e| e == *kind))
            .ok_or_else(not_in_rebuild)?;
        let path = archive_path_kind(&self.archive_dir, sha, kind)?;
        let size = std::fs::metadata(&path)?.len();
        Ok((format!("{sha}.{}", kind.extension()), size))
    }

    fn handled(&mut self, sha: &str) {
        self.remaining.remove(sha);
        self.counts.files_read += 1;
    }
}

fn too_large() -> Error {
    Error::InvalidInput("A file is too large to store.".into())
}

fn not_in_rebuild() -> Error {
    Error::InvalidInput(
        "This file is not waiting in the current rebuild. Start the rebuild again.".into(),
    )
}

#[cfg(test)]
#[path = "rebuild_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "rebuild_json_tests.rs"]
mod json_tests;

#[cfg(test)]
#[path = "rebuild_legs_tests.rs"]
mod legs_tests;
