//! Helpers for the Garmin Connect JSON tests. Fixtures are synthetic (`fixtures/json/`).

use std::path::Path;

use rusqlite::Connection;
use rusqlite::types::ValueRef;

use super::{JsonParse, Parsed, classify_and_parse};
use crate::archive::sha256_hex;

/// The bytes of `fixtures/json/<relative>`.
pub(crate) fn fixture(relative: &str) -> Vec<u8> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../fixtures/json")
        .join(relative);
    std::fs::read(&path).unwrap_or_else(|e| panic!("{relative}: {e}"))
}

/// A new, empty profile database. Keep the folder guard alive while the connection is used.
pub(crate) fn test_db() -> (tempfile::TempDir, Connection) {
    let dir = tempfile::tempdir().unwrap();
    let conn = crate::db::open_app(&dir.path().join("test.db")).unwrap();
    (dir, conn)
}

/// The parsed records of a file that must parse.
pub(crate) fn parsed(bytes: &[u8]) -> Parsed {
    match classify_and_parse(bytes) {
        JsonParse::Parsed(parsed) => parsed,
        other => panic!("expected parsed records, got {other:?}"),
    }
}

/// Records the file as imported and stores its rows in one transaction, as import does.
pub(crate) fn store(conn: &mut Connection, bytes: &[u8]) -> String {
    let sha = sha256_hex(bytes);
    let tx = conn.transaction().unwrap();
    tx.execute(
        "INSERT INTO files (sha256, source_name, size, status, seen_at) \
         VALUES (?1, 'x.json', 1, 'imported', 0)",
        [&sha],
    )
    .unwrap();
    parsed(bytes).store(&tx, &sha).unwrap();
    tx.commit().unwrap();
    sha
}

/// Every row of `table` as text, sorted, for comparing two databases.
pub(crate) fn dump(conn: &Connection, table: &str) -> Vec<String> {
    let mut stmt = conn.prepare(&format!("SELECT * FROM {table}")).unwrap();
    let columns = stmt.column_count();
    let mut rows: Vec<String> = stmt
        .query_map([], |row| {
            let cells: Vec<String> = (0..columns)
                .map(|i| match row.get_ref(i).unwrap() {
                    ValueRef::Null => "NULL".to_owned(),
                    ValueRef::Integer(n) => n.to_string(),
                    ValueRef::Real(f) => f.to_string(),
                    ValueRef::Text(t) => String::from_utf8_lossy(t).into_owned(),
                    ValueRef::Blob(b) => format!("blob:{}", b.len()),
                })
                .collect();
            Ok(cells.join("|"))
        })
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap();
    rows.sort();
    rows
}

/// Stores `files` in the given order into a new database and dumps `tables`.
pub(crate) fn store_in_order(files: &[&[u8]], tables: &[&str]) -> Vec<Vec<String>> {
    let (_dir, mut conn) = test_db();
    for bytes in files {
        store(&mut conn, bytes);
    }
    tables.iter().map(|t| dump(&conn, t)).collect()
}

/// True when no text cell of any row in `table` contains `needle`.
pub(crate) fn table_lacks(conn: &Connection, table: &str, needle: &str) -> bool {
    dump(conn, table).iter().all(|row| !row.contains(needle))
}
