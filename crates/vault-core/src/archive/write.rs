//! Writing and reading archived files, always checked against their SHA-256 (design D2, D13).

use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

use super::{ArchiveKind, archive_path_kind, sha256_file, sha256_hex};
use crate::{Error, Result};

/// Copies `bytes` into the archive as `<sha[0..2]>/<sha>.fit` and confirms the copy.
/// [`write_archive_kind`] does the same for a JSON file.
///
/// 1. Creates the bucket folder `<sha[0..2]>` if needed and then fsyncs the archive folder.
///    Writes `<sha>.fit.tmp` in the bucket folder and fsyncs it.
/// 2. Reads the copy back and checks its SHA-256 against `sha`.
/// 3. Renames it to `<sha>.fit` and fsyncs the folder.
///
/// On any failure the `.tmp` file is deleted, so no partial file is left. When
/// `<sha>.fit` already exists with the right checksum, nothing is written: a repeat copy
/// is harmless. An existing file with the wrong checksum is damaged, and the verified
/// copy replaces it.
///
/// # Errors
/// [`Error::InvalidInput`] for a bad hash; [`Error::Io`] when a write fails or the copy
/// does not match `sha` (for example when `bytes` are not the bytes that were hashed).
pub fn write_archive(archive_dir: &Path, sha: &str, bytes: &[u8]) -> Result<PathBuf> {
    write_archive_kind(archive_dir, sha, ArchiveKind::Fit, bytes)
}

/// [`write_archive`] for any kind: the copy is `<sha[0..2]>/<sha>.<ext>` (ADR-017).
///
/// # Errors
/// As [`write_archive`].
pub fn write_archive_kind(
    archive_dir: &Path,
    sha: &str,
    kind: ArchiveKind,
    bytes: &[u8],
) -> Result<PathBuf> {
    write_archive_with(archive_dir, sha, kind, bytes, |file, bytes| {
        file.write_all(bytes)
    })
}

/// [`write_archive_kind`] with the byte copy passed in, so tests can make it fail part way.
pub(crate) fn write_archive_with(
    archive_dir: &Path,
    sha: &str,
    kind: ArchiveKind,
    bytes: &[u8],
    write: impl FnOnce(&mut File, &[u8]) -> std::io::Result<()>,
) -> Result<PathBuf> {
    let final_path = archive_path_kind(archive_dir, sha, kind)?;
    if final_path.is_file() && sha256_file(&final_path)? == sha {
        return Ok(final_path);
    }
    let folder = archive_dir.join(&sha[..2]);
    let is_new_folder = !folder.is_dir();
    std::fs::create_dir_all(&folder)?;
    if is_new_folder {
        // A new bucket's entry lives in the archive folder: sync it, or a crash can lose it.
        File::open(archive_dir)?.sync_all()?;
    }
    let tmp_path = folder.join(format!("{sha}.{}.tmp", kind.extension()));
    let result = write_verified(&tmp_path, sha, bytes, write)
        .and_then(|()| Ok(std::fs::rename(&tmp_path, &final_path)?));
    if let Err(err) = result {
        // Best effort: the error being returned matters more than a failed clean-up.
        let _ = std::fs::remove_file(&tmp_path);
        return Err(err);
    }
    File::open(&folder)?.sync_all()?;
    Ok(final_path)
}

/// Writes and fsyncs `tmp_path`, then checks that it hashes to `sha`.
fn write_verified(
    tmp_path: &Path,
    sha: &str,
    bytes: &[u8],
    write: impl FnOnce(&mut File, &[u8]) -> std::io::Result<()>,
) -> Result<()> {
    let mut file = OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .open(tmp_path)?;
    write(&mut file, bytes)?;
    file.sync_all()?;
    drop(file);
    if sha256_file(tmp_path)? == sha {
        Ok(())
    } else {
        Err(checksum_error(
            "The archive copy does not match the original file's checksum. \
             The file was not stored. Try the import again.",
        ))
    }
}

/// Reads an archived file and checks that it still matches its hash (rebuild, design D13).
///
/// # Errors
/// [`Error::InvalidInput`] for a bad hash; [`Error::Io`] when the file is missing,
/// cannot be read or no longer matches `sha`.
pub fn read_archived(archive_dir: &Path, sha: &str) -> Result<Vec<u8>> {
    read_archived_kind(archive_dir, sha, ArchiveKind::Fit)
}

/// [`read_archived`] for any kind.
///
/// # Errors
/// As [`read_archived`].
pub fn read_archived_kind(archive_dir: &Path, sha: &str, kind: ArchiveKind) -> Result<Vec<u8>> {
    let bytes = std::fs::read(archive_path_kind(archive_dir, sha, kind)?)?;
    if sha256_hex(&bytes) == sha {
        Ok(bytes)
    } else {
        Err(checksum_error(
            "An archived file no longer matches its checksum, so it was not read. \
             Restore the archive folder from a backup.",
        ))
    }
}

fn checksum_error(message: &str) -> Error {
    Error::Io(std::io::Error::new(
        std::io::ErrorKind::InvalidData,
        message,
    ))
}

#[cfg(test)]
#[path = "write_tests.rs"]
mod tests;
