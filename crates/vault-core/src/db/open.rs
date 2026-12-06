//! Opening a profile database for the GUI and for MCP (design D3, D11).

use std::path::Path;
use std::time::Duration;

use rusqlite::config::DbConfig;
use rusqlite::{Connection, OpenFlags};

use super::schema;
use crate::{Error, Result};

/// How long a connection waits for a lock before it fails (`PRAGMA busy_timeout`).
pub const BUSY_TIMEOUT: Duration = Duration::from_millis(5000);

/// Opens the profile database for the GUI.
///
/// - Creates the file and the schema when the file is missing or empty. The parent
///   folder must exist (profile creation makes it).
/// - Refuses any other database whose `user_version` is not [`super::SCHEMA_VERSION`],
///   before it changes anything in the file.
/// - Sets WAL journal mode, `foreign_keys = ON` and [`BUSY_TIMEOUT`].
///
/// # Errors
/// [`Error::SchemaMismatch`] on a version mismatch; [`Error::Sqlite`] when SQLite fails.
pub fn open_app(path: &Path) -> Result<Connection> {
    let mut conn = Connection::open(path)?;
    conn.busy_timeout(BUSY_TIMEOUT)?;
    if schema::is_empty(&conn)? {
        schema::create(&mut conn)?;
    } else {
        schema::check_version(&conn)?;
    }
    // WAL lets an MCP process read while the app writes. The mode is stored in the file.
    conn.pragma_update(None, "journal_mode", "wal")?;
    conn.pragma_update(None, "foreign_keys", true)?;
    Ok(conn)
}

/// Opens an existing profile database for one MCP tool call. Never creates a file.
///
/// - `SQLITE_OPEN_READ_WRITE` without `SQLITE_OPEN_CREATE`: a plain read-only open fails
///   on a WAL database whose `-shm` file is missing (sqlite.org/wal.html), for example
///   after the app closed cleanly. No `SQLITE_OPEN_URI`, so the path is never read as a URI.
///   `SQLITE_OPEN_NO_MUTEX`, because each connection is used by one tool call on one thread.
/// - `SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE`: when this connection is the last one to close,
///   SQLite would otherwise checkpoint, write the database file and delete `-wal` and
///   `-shm` by name. After a rebuild swap those names can belong to the GUI's new log.
/// - Then `PRAGMA query_only = ON` and [`BUSY_TIMEOUT`].
/// - Then the version check.
///
/// `query_only` alone does not stop SQL that runs `PRAGMA query_only = OFF`. The
/// allowlist authorizer (task 10.2) closes that gap: it must be installed on this
/// connection before any agent SQL runs.
///
/// # Errors
/// [`Error::NotFound`] when the file does not exist; [`Error::SchemaMismatch`] on a
/// version mismatch; [`Error::Sqlite`] when SQLite fails.
pub fn open_mcp(path: &Path) -> Result<Connection> {
    if !path.is_file() {
        return Err(Error::NotFound(
            "This profile has no database yet. Open Activity Vault and import activities first."
                .into(),
        ));
    }
    let flags = OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let conn = Connection::open_with_flags(path, flags)?;
    conn.set_db_config(DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE, true)?;
    conn.pragma_update(None, "query_only", true)?;
    conn.busy_timeout(BUSY_TIMEOUT)?;
    schema::check_version(&conn)?;
    // Agent queries go through `db::open_agent`, which installs the allowlist authorizer
    // after this version check (the authorizer denies PRAGMA).
    Ok(conn)
}

#[cfg(test)]
#[path = "open_tests.rs"]
mod tests;
