//! Schema creation and the version check.

use rusqlite::Connection;

use crate::{Error, Result};

/// The schema version this app writes and reads, stored in `PRAGMA user_version`.
/// Raise it on any change to `schema.sql` or to the stored stream format.
///
/// Version 4 (ADR-028) adds `activities.session_index` and `activities.multisport`, with one
/// row per session of a multisport file.
pub const SCHEMA_VERSION: i32 = 4;

const SCHEMA_SQL: &str = include_str!("schema.sql");

/// True when the database has no tables, indexes or views yet (a new or empty file).
pub(super) fn is_empty(conn: &Connection) -> Result<bool> {
    let count: i64 = conn.query_row("SELECT count(*) FROM sqlite_master", [], |row| row.get(0))?;
    Ok(count == 0)
}

/// Creates every table and sets `user_version`, in one transaction.
pub(super) fn create(conn: &mut Connection) -> Result<()> {
    let tx = conn.transaction()?;
    tx.execute_batch(SCHEMA_SQL)?;
    tx.pragma_update(None, "user_version", SCHEMA_VERSION)?;
    tx.commit()?;
    Ok(())
}

/// Refuses a database whose `user_version` is not [`SCHEMA_VERSION`].
pub(super) fn check_version(conn: &Connection) -> Result<()> {
    let found: i32 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
    if found == SCHEMA_VERSION {
        Ok(())
    } else {
        Err(Error::SchemaMismatch {
            found,
            expected: SCHEMA_VERSION,
        })
    }
}
