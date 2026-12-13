//! Import sessions: the state between "start import" and "end import" (tasks 5.1, 5.5, design D2).
//!
//! The UI decodes FIT bytes, so an import is a loop the UI drives, one file at a time:
//!
//! 1. The app finds the candidate files: [`super::scan::scan_source`] for a folder or zip, or
//!    [`watch_candidates`] for a watch.
//! 2. [`hash_files`] reads and hashes every candidate. It needs no database, so the app runs
//!    it without holding the profile lock, and reports progress as it goes. Files it cannot
//!    read, and damaged zip entries, go to [`ImportPlan::unreadable_files`].
//! 3. [`ImportSession::plan`] marks each file the profile has seen with any status, or that
//!    repeats an earlier file of this import, as a duplicate file. Duplicate files are never
//!    sent to the UI. [`ImportSession::summary`] lists the files the UI must handle.
//! 4. For each new file the UI calls [`ImportSession::read_file`], decodes the bytes, then
//!    calls [`ImportSession::save`] (an activity) or [`ImportSession::skip`] (damaged, or no
//!    activity). A Garmin Connect JSON file is not decoded in the UI: the UI calls
//!    [`ImportSession::import_json`], which parses and stores it in Rust (ADR-017). Each
//!    file is handled once.
//! 5. [`ImportSession::finish`], or dropping the session, deletes the zip extraction folder.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use super::garmin_json::JsonImportResult;
use super::save::{SaveOutcome, SourceFile, record_skipped, save_activity, save_monitoring};
use super::save_json::save_json;
use super::scan::{Candidate, Scan};
use crate::archive::{ArchiveKind, seen_status, sha256_file, sha256_hex};
use crate::domain::{FileStatus, ParsedActivity, ParsedMonitoring};
use crate::{Error, Result};

/// Where an import reads its files. The UI never sends a path: a folder or zip is chosen
/// in a Rust dialog, and a watch is named by its unit ID.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum ImportSource {
    /// A folder chosen in the dialog.
    Folder,
    /// A `.zip` file chosen in the dialog.
    Zip,
    /// The mounted watch with this unit ID.
    #[serde(rename_all = "camelCase")]
    Watch {
        /// `<Id>` in the watch's `GarminDevice.xml`.
        unit_id: u32,
    },
}

/// Hashing progress while an import starts: `done` of `total` files read.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ImportProgress {
    /// Files hashed so far.
    pub done: u32,
    /// Files to hash.
    pub total: u32,
}

/// A file the UI must read, decode, then save or skip.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ImportFile {
    /// The number to pass back to read, save and skip.
    pub index: u32,
    /// The file name only, never a full path.
    pub name: String,
    /// Size in bytes.
    #[ts(type = "number")]
    pub size: u64,
    /// `fit`: read, decode, then save or skip. `json`: call `import_json_file`.
    pub kind: ArchiveKind,
}

/// What an import found, before any file is decoded.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ImportPlan {
    /// The session to pass to every later import call.
    pub session_id: String,
    /// Every FIT file found, readable or not. 0 means "No activity files were found".
    pub total: u32,
    /// The files the UI must handle, in order.
    pub new_files: Vec<ImportFile>,
    /// Files the profile has already seen (any status), or that repeat an earlier file of
    /// this import. Nothing is done with them.
    pub duplicate_files: u32,
    /// File names (never paths) of files that could not be read: unreadable files, and
    /// zip entries with damaged data. The summary counts them as failed.
    pub unreadable_files: Vec<String>,
    /// Zip entries skipped because they point outside the extraction folder or are symlinks.
    pub skipped_entries: u32,
}

/// The candidates with their SHA-256, and the scan that owns any extracted files.
#[derive(Debug)]
pub struct HashedFiles {
    files: Vec<(Candidate, String)>,
    /// Names of the candidates that could not be read.
    unreadable: Vec<String>,
    scan: Option<Scan>,
}

/// Reads and hashes every candidate, in order, calling `on_progress` before the first file
/// and after each file. A file that cannot be read is listed as unreadable and the others
/// go on (spec activity-import "Damaged files do not stop an import").
///
/// # Errors
/// [`Error::Io`] when the folder of an unreadable file cannot be read either, for example
/// when the watch was unplugged or macOS refuses access: the whole source is gone, so the
/// import stops. A dropped `scan` deletes its extraction folder.
pub fn hash_files(
    candidates: Vec<Candidate>,
    scan: Option<Scan>,
    mut on_progress: impl FnMut(ImportProgress),
) -> Result<HashedFiles> {
    let total = count(candidates.len());
    on_progress(ImportProgress { done: 0, total });
    let mut files = Vec::with_capacity(candidates.len());
    let mut unreadable = Vec::new();
    for (done, candidate) in (1..).zip(candidates) {
        match sha256_file(&candidate.path) {
            Ok(sha) => files.push((candidate, sha)),
            Err(_) => {
                check_folder_readable(&candidate.path)?;
                unreadable.push(candidate.source_name);
            }
        }
        on_progress(ImportProgress { done, total });
    }
    Ok(HashedFiles {
        files,
        unreadable,
        scan,
    })
}

/// Fails when the folder holding `path` cannot be listed: then no file in it can be read.
fn check_folder_readable(path: &Path) -> Result<()> {
    match path.parent() {
        Some(folder) => fs::read_dir(folder).map(drop).map_err(Error::Io),
        None => Ok(()),
    }
}

/// The candidates of a watch import: the `.fit` files in its activity folder and any
/// sibling `MONITOR` or `MONITORING` folder, by name.
///
/// # Errors
/// [`Error::VolumeAccessDenied`] when macOS refuses access; [`Error::Io`] when a folder
/// cannot be read for another reason (for example the watch was unplugged).
pub fn watch_candidates(activity_dir: &Path) -> Result<Vec<Candidate>> {
    crate::watch::watch_fit_files(activity_dir)?
        .into_iter()
        .map(|path| {
            let size = fs::metadata(&path)
                .map_err(crate::watch::access_error)?
                .len();
            let source_name = path
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_default();
            Ok(Candidate {
                path,
                source_name,
                size,
                kind: ArchiveKind::Fit,
            })
        })
        .collect()
}

/// Where a file of the session is in the loop.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum FileState {
    /// Seen before, or repeated in this import. Never sent to the UI.
    Duplicate,
    /// Waiting for the UI to save or skip it.
    Waiting,
    /// Saved or skipped.
    Done,
}

#[derive(Debug)]
struct SessionFile {
    path: PathBuf,
    name: String,
    size: u64,
    sha: String,
    kind: ArchiveKind,
    state: FileState,
}

/// One running import. See the module docs for the loop.
#[derive(Debug)]
pub struct ImportSession {
    id: Uuid,
    files: Vec<SessionFile>,
    /// Damaged zip entries, then files that could not be read.
    unreadable: Vec<String>,
    skipped_entries: u64,
    scan: Option<Scan>,
}

impl ImportSession {
    /// Builds the session: marks seen and repeated files as duplicates.
    ///
    /// # Errors
    /// [`Error::Sqlite`] when the seen-file query fails.
    pub fn plan(hashed: HashedFiles, conn: &Connection) -> Result<Self> {
        let skipped_entries = hashed.scan.as_ref().map_or(0, Scan::skipped_entries);
        let mut unreadable = hashed
            .scan
            .as_ref()
            .map_or_else(Vec::new, |scan| scan.damaged_entries().to_vec());
        unreadable.extend(hashed.unreadable);
        let mut new_hashes = HashSet::new();
        let mut files = Vec::with_capacity(hashed.files.len());
        for (candidate, sha) in hashed.files {
            let seen = seen_status(conn, &sha)?.is_some();
            let state = if !seen && new_hashes.insert(sha.clone()) {
                FileState::Waiting
            } else {
                FileState::Duplicate
            };
            files.push(SessionFile {
                path: candidate.path,
                name: candidate.source_name,
                size: candidate.size,
                sha,
                kind: candidate.kind,
                state,
            });
        }
        Ok(Self {
            id: Uuid::new_v4(),
            files,
            unreadable,
            skipped_entries,
            scan: hashed.scan,
        })
    }

    /// The session ID the UI passes back.
    #[must_use]
    pub fn id(&self) -> Uuid {
        self.id
    }

    /// What the import found.
    #[must_use]
    pub fn summary(&self) -> ImportPlan {
        let new_files: Vec<ImportFile> = (0..)
            .zip(&self.files)
            .filter(|(_, file)| file.state != FileState::Duplicate)
            .map(|(index, file)| ImportFile {
                index,
                name: file.name.clone(),
                size: file.size,
                kind: file.kind,
            })
            .collect();
        ImportPlan {
            session_id: self.id.hyphenated().to_string(),
            total: count(self.files.len() + self.unreadable.len()),
            duplicate_files: count(self.files.len() - new_files.len()),
            new_files,
            skipped_entries: u32::try_from(self.skipped_entries).unwrap_or(u32::MAX),
            unreadable_files: self.unreadable.clone(),
        }
    }

    /// The bytes of a waiting file, checked against the hash found at the start.
    ///
    /// # Errors
    /// [`Error::InvalidInput`] when the file is not a waiting FIT file (a duplicate, a JSON
    /// file, already handled or out of range) or changed since the start; [`Error::Io`]
    /// when it cannot be read.
    pub fn read_file(&self, index: u32) -> Result<Vec<u8>> {
        read_checked(self.waiting_kind(index, ArchiveKind::Fit)?)
    }

    /// Archives a waiting file and stores its legs, one per session ([`save_activity`]),
    /// then marks it handled. A failed save leaves it waiting.
    ///
    /// # Errors
    /// As [`ImportSession::read_file`], and as [`save_activity`].
    pub fn save(
        &mut self,
        conn: &mut Connection,
        archive_dir: &Path,
        index: u32,
        legs: &[ParsedActivity],
    ) -> Result<SaveOutcome> {
        let file = self.waiting_kind(index, ArchiveKind::Fit)?;
        let bytes = fs::read(&file.path)?;
        let source = SourceFile {
            sha256: &file.sha,
            source_name: &file.name,
            bytes: &bytes,
        };
        let outcome = save_activity(conn, archive_dir, &source, legs)?;
        self.mark_done(index);
        Ok(outcome)
    }

    /// Archives a waiting monitoring file and merges its daily and intraday metrics
    /// ([`save_monitoring`]), then marks it handled. A failed save leaves it waiting.
    ///
    /// # Errors
    /// As [`ImportSession::read_file`], and as [`save_monitoring`].
    pub fn save_monitoring(
        &mut self,
        conn: &mut Connection,
        archive_dir: &Path,
        index: u32,
        parsed: &ParsedMonitoring,
    ) -> Result<SaveOutcome> {
        let file = self.waiting_kind(index, ArchiveKind::Fit)?;
        let bytes = fs::read(&file.path)?;
        let source = SourceFile {
            sha256: &file.sha,
            source_name: &file.name,
            bytes: &bytes,
        };
        let outcome = save_monitoring(conn, archive_dir, &source, parsed)?;
        self.mark_done(index);
        Ok(outcome)
    }

    /// Parses a waiting Garmin Connect JSON file, archives it and stores its rows
    /// ([`save_json`]), then marks it handled. Malformed and unsupported files are recorded
    /// as `damaged` and `not_activity` and also marked handled. A failed save leaves it
    /// waiting.
    ///
    /// # Errors
    /// [`Error::InvalidInput`] when the file is not a waiting JSON file; as [`save_json`].
    pub fn import_json(
        &mut self,
        conn: &mut Connection,
        archive_dir: &Path,
        index: u32,
    ) -> Result<JsonImportResult> {
        let file = self.waiting_kind(index, ArchiveKind::Json)?;
        let bytes = fs::read(&file.path)?;
        let source = SourceFile {
            sha256: &file.sha,
            source_name: &file.name,
            bytes: &bytes,
        };
        let result = save_json(conn, archive_dir, &source)?;
        self.mark_done(index);
        Ok(result)
    }

    /// Records a waiting file the UI could not decode (`damaged`) or that holds no activity
    /// (`not_activity`), then marks it handled.
    ///
    /// # Errors
    /// [`Error::InvalidInput`] for any other status or a file that is not waiting;
    /// [`Error::Sqlite`] when the row cannot be written.
    pub fn skip(&mut self, conn: &Connection, index: u32, status: FileStatus) -> Result<()> {
        if !matches!(status, FileStatus::Damaged | FileStatus::NotActivity) {
            return Err(Error::InvalidInput(
                "A file can only be skipped as damaged or not an activity.".into(),
            ));
        }
        let file = self.waiting(index)?;
        record_skipped(conn, &file.sha, &file.name, file.size, status)?;
        self.mark_done(index);
        Ok(())
    }

    /// Ends the session and deletes the zip extraction folder, if any.
    ///
    /// # Errors
    /// [`Error::Io`] when the folder cannot be deleted. It is deleted at the next launch.
    pub fn finish(self) -> Result<()> {
        self.scan.map_or(Ok(()), Scan::finish)
    }

    /// The file at `index` when it waits for the UI.
    fn waiting(&self, index: u32) -> Result<&SessionFile> {
        usize::try_from(index)
            .ok()
            .and_then(|i| self.files.get(i))
            .filter(|file| file.state == FileState::Waiting)
            .ok_or_else(|| {
                Error::InvalidInput(
                    "This file is not waiting in the current import. Start the import again."
                        .into(),
                )
            })
    }

    /// The file at `index` when it waits for the UI and is of `kind`.
    fn waiting_kind(&self, index: u32, kind: ArchiveKind) -> Result<&SessionFile> {
        self.waiting(index).and_then(|file| {
            if file.kind == kind {
                Ok(file)
            } else {
                Err(Error::InvalidInput(
                    "This file is of another kind than the import step asked for. Start the \
                     import again."
                        .into(),
                ))
            }
        })
    }

    fn mark_done(&mut self, index: u32) {
        if let Some(file) = usize::try_from(index)
            .ok()
            .and_then(|i| self.files.get_mut(i))
        {
            file.state = FileState::Done;
        }
    }
}

/// The file's bytes, refused when they no longer hash to the hash found at the start.
fn read_checked(file: &SessionFile) -> Result<Vec<u8>> {
    let bytes = fs::read(&file.path)?;
    if sha256_hex(&bytes) != file.sha {
        return Err(Error::InvalidInput(
            "This file changed after it was scanned, so it was not imported. \
             Start the import again."
                .into(),
        ));
    }
    Ok(bytes)
}

/// A file count for the UI. An import never holds anywhere near `u32::MAX` files.
fn count(n: usize) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
}

#[cfg(test)]
#[path = "session_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "session_json_tests.rs"]
mod json_tests;
