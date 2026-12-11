//! Saves one Garmin Connect JSON file (ADR-017, design D3).
//!
//! The same steps as a FIT file ([`super::save::save_activity`]), with the JSON parsed in
//! Rust:
//!
//! 1. a hash the profile has seen with any status is a duplicate file;
//! 2. source bytes that no longer match the scan hash are refused;
//! 3. malformed JSON is recorded as `damaged`, and a file with no supported records as
//!    `not_activity`. Neither is archived;
//! 4. a supported file is written to `archive/<sha[0..2]>/<sha>.json` and verified;
//! 5. its `files` row and parsed rows are stored in one transaction.

use std::path::Path;

use rusqlite::Connection;

use super::garmin_json::{
    JsonImportResult, JsonParse, MALFORMED_REASON, Parsed, classify_and_parse,
};
use super::save::{INSERT_FILE, SaveOutcome, SourceFile, insert_file, record_skipped, to_size};
use crate::archive::{ArchiveKind, seen_status, sha256_hex, write_archive_kind};
use crate::domain::FileStatus;
use crate::{Error, Result};

/// Archives a supported JSON file and stores its rows. See the module docs for the steps.
///
/// # Errors
/// - [`Error::InvalidInput`] when the hash is not valid or the source bytes changed since
///   the scan.
/// - [`Error::Io`] when the archive copy cannot be written or verified. Nothing is stored.
/// - [`Error::Sqlite`] when the database refuses a row. The transaction is rolled back and
///   the verified archive copy stays; a later import or a rebuild picks it up.
pub fn save_json(
    conn: &mut Connection,
    archive_dir: &Path,
    source: &SourceFile<'_>,
) -> Result<JsonImportResult> {
    let sha = source.sha256;
    if seen_status(conn, sha)?.is_some() {
        return Ok(JsonImportResult::Saved {
            outcome: SaveOutcome::DuplicateFile,
        });
    }
    if sha256_hex(source.bytes) != sha {
        return Err(Error::InvalidInput(
            "A file changed after it was scanned, so it was not imported. \
             Start the import again."
                .into(),
        ));
    }
    let size = to_size(source.bytes.len())?;
    // `size` came from a length, so it is never negative.
    let skip = |conn: &Connection, status| {
        record_skipped(conn, sha, source.source_name, size.unsigned_abs(), status)
    };
    let parsed = match classify_and_parse(source.bytes) {
        JsonParse::Parsed(parsed) => parsed,
        JsonParse::Malformed => {
            skip(conn, FileStatus::Damaged)?;
            return Ok(JsonImportResult::Damaged {
                reason: MALFORMED_REASON.into(),
            });
        }
        JsonParse::NotSupported => {
            skip(conn, FileStatus::NotActivity)?;
            return Ok(JsonImportResult::NotActivity);
        }
    };
    write_archive_kind(archive_dir, sha, ArchiveKind::Json, source.bytes)?;
    insert_parsed_json(conn, sha, source.source_name, size, &parsed)?;
    Ok(JsonImportResult::Saved {
        outcome: SaveOutcome::Imported,
    })
}

/// Writes the `files` row (`imported`) and every parsed row in one transaction. Import
/// and rebuild both use it, so both store the same rows.
pub(crate) fn insert_parsed_json(
    conn: &mut Connection,
    sha: &str,
    source_name: &str,
    size: i64,
    parsed: &Parsed,
) -> Result<()> {
    let tx = conn.transaction()?;
    insert_file(
        &tx,
        INSERT_FILE,
        sha,
        source_name,
        size,
        FileStatus::Imported,
    )?;
    parsed.store(&tx, sha)?;
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
#[path = "save_json_tests.rs"]
mod tests;
