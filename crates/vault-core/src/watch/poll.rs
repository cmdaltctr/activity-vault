//! Cheap repeat counting for the 3-second watch poll (task 5.6, design D5).
//!
//! Hashing every activity file on every poll would read the whole folder (2 MB to 50 MB)
//! every 3 seconds. [`HashCache`] keeps each file's hash with its size and modified time,
//! and reads a file again only when one of those changes. [`count_unseen`] then counts the
//! hashes the profile has not seen, with any status: one indexed query per file.
//!
//! Read only, like the rest of this module: files are only listed, stat-ed and read.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use rusqlite::Connection;
use serde::Serialize;
use ts_rs::TS;

use super::access_error;
use crate::Result;
use crate::archive::{seen_status, sha256_file};

/// One mounted watch as the banner shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct WatchStatus {
    /// `<Id>` in `GARMIN/GarminDevice.xml`. Pass it to `start_import` to import the watch.
    pub unit_id: u32,
    /// `<Model><Description>`, for example `fenix 3 HR`.
    pub model: String,
    /// The ID of the profile that owns the watch, or `null` when no profile owns it.
    pub owner_id: Option<String>,
    /// Files in the activity and monitoring folders that the open profile has not seen with
    /// any status. 0 means "Up to date".
    pub new_files: u32,
    /// How many of `new_files` are in the monitoring folder (daily steps and heart rate),
    /// so the banner does not call them activities.
    pub new_monitoring_files: u32,
}

/// What the cache knows about one file.
#[derive(Debug, Clone)]
struct Entry {
    len: u64,
    modified: Option<SystemTime>,
    sha: String,
}

/// File hashes kept between polls, keyed by path.
#[derive(Debug, Default)]
pub struct HashCache {
    entries: HashMap<PathBuf, Entry>,
}

impl HashCache {
    /// An empty cache.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// The SHA-256 of each file, in order. A file is read only when it is new to the cache
    /// or its size or modified time changed.
    ///
    /// # Errors
    /// [`Error::VolumeAccessDenied`] when macOS refuses access; [`Error::Io`] when a file
    /// cannot be read for another reason (for example the watch was unplugged).
    pub fn hashes(&mut self, files: &[PathBuf]) -> Result<Vec<String>> {
        files.iter().map(|file| self.hash(file)).collect()
    }

    /// Forgets every file not in `files`, so the cache never outgrows the watches mounted now.
    pub fn keep_only(&mut self, files: &[PathBuf]) {
        self.entries.retain(|path, _| files.contains(path));
    }

    fn hash(&mut self, file: &Path) -> Result<String> {
        let meta = fs::metadata(file).map_err(access_error)?;
        let (len, modified) = (meta.len(), meta.modified().ok());
        if let Some(entry) = self.entries.get(file)
            && entry.len == len
            && entry.modified == modified
        {
            return Ok(entry.sha.clone());
        }
        let sha = sha256_file(file).map_err(super::watch_error)?;
        let entry = Entry {
            len,
            modified,
            sha: sha.clone(),
        };
        self.entries.insert(file.to_path_buf(), entry);
        Ok(sha)
    }
}

/// How many of `hashes` the profile has not seen, with any status.
///
/// # Errors
/// [`Error::Sqlite`] when the query fails.
pub fn count_unseen(conn: &Connection, hashes: &[String]) -> Result<u32> {
    let mut unseen = 0;
    for sha in hashes {
        if seen_status(conn, sha)?.is_none() {
            unseen += 1;
        }
    }
    Ok(unseen)
}

#[cfg(test)]
#[path = "poll_tests.rs"]
mod tests;
