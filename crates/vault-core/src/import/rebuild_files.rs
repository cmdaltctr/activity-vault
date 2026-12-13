//! Files of the staged rebuild (task 5.7, design D13): listing the archive, and finishing,
//! swapping in or deleting the new database and its SQLite side files.

use std::fs::File;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use rusqlite::Connection;

use crate::archive::{ArchiveKind, is_sha256_hex, split_archive_name};
use crate::{Error, Result};

/// File name of the new database while a rebuild runs, in the profile folder.
pub(super) const STAGING_NAME: &str = "activities.rebuild.db";

/// SQLite side files of a database, by suffix.
const SIDE_SUFFIXES: [&str; 3] = ["-wal", "-shm", "-journal"];

/// The SHA-256 and kind of every file stored as `<sha[0..2]>/<sha>.fit` or `.json` in the
/// archive, sorted by hash, one entry per hash. Other files (for example a half-written
/// `.fit.tmp`) are left out. A missing archive folder means no files.
pub(super) fn list_archived(archive_dir: &Path) -> Result<Vec<(String, ArchiveKind)>> {
    let mut files = Vec::new();
    for prefix in read_dir_or_empty(archive_dir)? {
        let prefix = prefix?;
        let prefix_name = prefix.file_name();
        for entry in read_dir_or_empty(&prefix.path())? {
            let name = entry?.file_name();
            let file = name.to_str().and_then(split_archive_name);
            if let Some((sha, kind)) =
                file.filter(|(s, _)| is_sha256_hex(s) && prefix_name.to_str() == Some(&s[..2]))
            {
                files.push((sha.to_owned(), kind));
            }
        }
    }
    files.sort();
    // One hash has one content, so it can only be one kind; keep the first if both exist.
    files.dedup_by(|a, b| a.0 == b.0);
    Ok(files)
}

/// The entries of a folder; none when the path is missing or is not a folder.
fn read_dir_or_empty(dir: &Path) -> Result<Vec<std::io::Result<std::fs::DirEntry>>> {
    match std::fs::read_dir(dir) {
        Ok(entries) => Ok(entries.collect()),
        Err(err) if matches!(err.kind(), ErrorKind::NotFound | ErrorKind::NotADirectory) => {
            Ok(Vec::new())
        }
        Err(err) => Err(err.into()),
    }
}

/// Makes the new database one self-contained file: checkpoint, leave WAL mode, close, fsync.
pub(super) fn finish_database(conn: Connection, staging: &Path) -> Result<()> {
    let mode: String = conn.query_row("PRAGMA journal_mode = DELETE", [], |r| r.get(0))?;
    if !mode.eq_ignore_ascii_case("delete") {
        return Err(Error::InvalidInput(
            "The rebuilt database could not be finished. Close other apps that use it and \
             try again."
                .into(),
        ));
    }
    conn.close().map_err(|(_, err)| err)?;
    File::open(staging)?.sync_all()?;
    Ok(())
}

/// Deletes the live database's side files, renames the new database over it and fsyncs
/// the folder.
pub(super) fn swap_in(staging: &Path, live: &Path) -> Result<()> {
    for suffix in ["-wal", "-shm"] {
        remove_if_present(&side_file(live, suffix))?;
    }
    std::fs::rename(staging, live)?;
    if let Some(folder) = live.parent() {
        File::open(folder)?.sync_all()?;
    }
    Ok(())
}

/// Deletes a database file and its side files, if present.
pub(super) fn remove_database_files(db: &Path) -> Result<()> {
    remove_if_present(db)?;
    for suffix in SIDE_SUFFIXES {
        remove_if_present(&side_file(db, suffix))?;
    }
    Ok(())
}

fn remove_if_present(path: &Path) -> Result<()> {
    match std::fs::remove_file(path) {
        Err(err) if err.kind() != ErrorKind::NotFound => Err(err.into()),
        _ => Ok(()),
    }
}

/// `<db>-wal`, `<db>-shm` or `<db>-journal`.
fn side_file(db: &Path, suffix: &str) -> PathBuf {
    let mut name = db.as_os_str().to_owned();
    name.push(suffix);
    PathBuf::from(name)
}
