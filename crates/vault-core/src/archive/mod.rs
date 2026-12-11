//! Hash-named archive of original files: SHA-256, atomic write, seen-file check (task 5.2).
//!
//! Each original file is stored once per profile as `archive/<sha[0..2]>/<sha>.<ext>`
//! (design D3), where the extension comes from its [`ArchiveKind`]: `.fit`, or `.json` for
//! a Garmin Connect JSON file (ADR-017). The path depends only on the SHA-256 of the bytes, so a repeat copy is
//! harmless and a rebuild needs nothing but this folder (design D2, D13).
//!
//! - [`sha256_hex`] and [`sha256_file`] give the lower-case hex SHA-256.
//! - [`archive_path`] and [`archive_path_kind`] build the path, and refuse anything that is
//!   not such a hash. [`split_archive_name`] reads a hash and kind back from a file name.
//! - [`seen_status`] tells whether the profile has seen a hash before, with any status.
//! - [`write_archive`] and [`write_archive_kind`] copy and verify a file; [`read_archived`]
//!   and [`read_archived_kind`] read and verify it.

mod write;

use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use ts_rs::TS;

pub use write::{read_archived, read_archived_kind, write_archive, write_archive_kind};

use crate::domain::FileStatus;
use crate::{Error, Result};

/// Lower-case hex SHA-256 of the bytes.
#[must_use]
pub fn sha256_hex(bytes: &[u8]) -> String {
    to_hex(&Sha256::digest(bytes))
}

/// Lower-case hex SHA-256 of a file, read in blocks so a large file is never held in memory.
///
/// # Errors
/// [`Error::Io`] when the file cannot be opened or read.
pub fn sha256_file(path: &Path) -> Result<String> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0_u8; 64 * 1024];
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            return Ok(to_hex(&hasher.finalize()));
        }
        hasher.update(&buffer[..read]);
    }
}

fn to_hex(digest: &[u8]) -> String {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut hex = String::with_capacity(digest.len() * 2);
    for byte in digest {
        hex.push(char::from(DIGITS[usize::from(byte >> 4)]));
        hex.push(char::from(DIGITS[usize::from(byte & 0x0f)]));
    }
    hex
}

/// True when the text is a SHA-256 in the form this app stores: 64 lower-case hex digits.
#[must_use]
pub fn is_sha256_hex(text: &str) -> bool {
    text.len() == 64 && text.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// Checks a hash before it is used in a path or a query.
pub(crate) fn check_sha256(sha: &str) -> Result<()> {
    if is_sha256_hex(sha) {
        Ok(())
    } else {
        Err(Error::InvalidInput(
            "A file checksum is not valid. It must be 64 lower-case hex digits.".into(),
        ))
    }
}

/// What an archived original file is. It sets the file extension in the archive.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum ArchiveKind {
    /// A `.FIT` file: an activity or monitoring file, decoded by the UI.
    Fit,
    /// An allowlisted Garmin Connect JSON export file, parsed in Rust (ADR-017).
    Json,
}

impl ArchiveKind {
    /// Both kinds, in archive listing order.
    pub const ALL: [Self; 2] = [Self::Fit, Self::Json];

    /// The file extension in the archive, without the dot.
    #[must_use]
    pub const fn extension(self) -> &'static str {
        match self {
            Self::Fit => "fit",
            Self::Json => "json",
        }
    }

    /// The kind stored with this exact archive extension (lower case, no dot).
    #[must_use]
    pub fn from_extension(extension: &str) -> Option<Self> {
        Self::ALL
            .into_iter()
            .find(|kind| kind.extension() == extension)
    }
}

/// `archive_dir/<sha[0..2]>/<sha>.fit`.
///
/// # Errors
/// [`Error::InvalidInput`] when `sha` is not 64 lower-case hex digits, so a path is never
/// built from bad input.
pub fn archive_path(archive_dir: &Path, sha: &str) -> Result<PathBuf> {
    archive_path_kind(archive_dir, sha, ArchiveKind::Fit)
}

/// `archive_dir/<sha[0..2]>/<sha>.<ext>` for the kind's extension.
///
/// # Errors
/// [`Error::InvalidInput`] when `sha` is not 64 lower-case hex digits.
pub fn archive_path_kind(archive_dir: &Path, sha: &str, kind: ArchiveKind) -> Result<PathBuf> {
    check_sha256(sha)?;
    Ok(archive_dir
        .join(&sha[..2])
        .join(format!("{sha}.{}", kind.extension())))
}

/// The hash and kind of an archive file name such as `<sha>.json`. `None` for anything else,
/// for example a half-written `<sha>.json.tmp`.
#[must_use]
pub fn split_archive_name(name: &str) -> Option<(&str, ArchiveKind)> {
    let (sha, extension) = name.split_once('.')?;
    let kind = ArchiveKind::from_extension(extension)?;
    is_sha256_hex(sha).then_some((sha, kind))
}

/// The status of a hash the profile has seen, or `None` for a new file.
///
/// Any status counts as seen (spec "Skip duplicate files"): a file skipped as a duplicate
/// activity, not an activity or damaged is not offered as new again.
///
/// # Errors
/// [`Error::InvalidInput`] for a bad hash; [`Error::Sqlite`] when the query fails or the
/// stored status is unknown.
pub fn seen_status(conn: &Connection, sha: &str) -> Result<Option<FileStatus>> {
    check_sha256(sha)?;
    let text: Option<String> = conn
        .query_row("SELECT status FROM files WHERE sha256 = ?1", [sha], |row| {
            row.get(0)
        })
        .optional()?;
    let Some(text) = text else {
        return Ok(None);
    };
    FileStatus::ALL
        .into_iter()
        .find(|status| status.as_str() == text)
        .map(Some)
        .ok_or_else(|| {
            Error::Sqlite(rusqlite::Error::InvalidColumnType(
                0,
                "status".into(),
                rusqlite::types::Type::Text,
            ))
        })
}

#[cfg(test)]
#[path = "mod_tests.rs"]
mod tests;
