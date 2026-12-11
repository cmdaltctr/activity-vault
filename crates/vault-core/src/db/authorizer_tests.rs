use std::path::{Path, PathBuf};

use rusqlite::{Connection, ErrorCode};
use tempfile::TempDir;

use super::*;
use crate::Error;
use crate::queries::test_support::{Seed, insert, insert_laps, insert_streams, new_db, streams};

/// A profile database with one activity, two laps and streams with positions.
fn seeded() -> (TempDir, PathBuf) {
    let (dir, conn) = new_db();
    let id = insert(&conn, &Seed::new("cycling", 1_600_000_000, 3600));
    insert_laps(&conn, id, 2);
    insert_streams(&conn, id, &streams(10, true));
    drop(conn);
    let path = dir.path().join("activities.db");
    (dir, path)
}

fn agent(path: &Path, rule: StreamsRule) -> (Connection, Refusals) {
    open_agent(path, rule).unwrap()
}

/// True when preparing `sql` fails with SQLite's "not authorized" error. Panics on any
/// other error, so a syntax mistake in a test cannot pass as a refusal.
fn refused(conn: &Connection, sql: &str) -> bool {
    match conn.prepare(sql) {
        Ok(_) => false,
        Err(rusqlite::Error::SqliteFailure(e, _))
            if e.code == ErrorCode::AuthorizationForStatementDenied =>
        {
            true
        }
        Err(other) => panic!("{sql}: unexpected error {other}"),
    }
}

/// Runs `sql` and returns the number of rows.
fn row_count(conn: &Connection, sql: &str) -> usize {
    let mut stmt = conn.prepare(sql).unwrap_or_else(|e| panic!("{sql}: {e}"));
    let mut rows = stmt.query([]).unwrap();
    let mut n = 0;
    while rows.next().unwrap().is_some() {
        n += 1;
    }
    n
}

#[test]
fn allows_reads_of_the_shared_tables_and_plain_functions() {
    let (_dir, path) = seeded();
    let (conn, refusals) = agent(&path, StreamsRule::Deny);
    let allowed = [
        "SELECT count(*), sum(distance) FROM activities",
        "SELECT * FROM laps",
        "SELECT serial, product FROM devices",
        "SELECT * FROM activity_efforts",
        "SELECT * FROM monitoring_days",
        "SELECT * FROM monitoring_hr_samples",
        "SELECT * FROM monitoring_step_buckets",
        "SELECT * FROM sleep_nights",
        "SELECT * FROM abnormal_hr_events",
        "SELECT * FROM vo2_max_records",
        "SELECT * FROM max_met_metrics",
        "SELECT * FROM training_history",
        "SELECT * FROM hydration_logs",
        "SELECT * FROM gear",
        "SELECT * FROM imported_workouts",
        "SELECT * FROM imported_training_plans",
        "SELECT * FROM weekly_training_reports",
        "SELECT round(avg(distance), 1), strftime('%Y', start_time_utc, 'unixepoch') FROM activities",
        "SELECT a.sport, count(l.lap_index) FROM activities a JOIN laps l ON l.activity_id = a.id GROUP BY a.sport",
        "WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < 5) SELECT sum(x) FROM c",
        "SELECT 1",
    ];
    for sql in allowed {
        // Panics when the statement is refused or fails.
        row_count(&conn, sql);
    }
    assert_eq!(row_count(&conn, "SELECT * FROM laps"), 2);
    assert!(!refusals.streams_refused());
}

#[test]
fn refuses_the_files_table_schema_tables_and_pragma_tables() {
    let (_dir, path) = seeded();
    let (conn, refusals) = agent(&path, StreamsRule::Allow);
    for sql in [
        "SELECT source_name FROM files",
        "SELECT count(*) FROM files",
        "SELECT a.id FROM activities a JOIN files f ON f.sha256 = a.file_sha256",
        "SELECT s.calendar_date FROM sleep_nights s JOIN files f ON f.sha256 = s.source_sha256",
        "SELECT sql FROM sqlite_schema",
        "SELECT name FROM sqlite_master",
        "SELECT * FROM pragma_table_info('files')",
    ] {
        assert!(refused(&conn, sql), "{sql} must be refused");
    }
    assert!(!refusals.streams_refused(), "only streams sets the flag");
}

#[test]
fn count_star_over_a_cte_or_subquery_of_shared_tables_works() {
    let (_dir, path) = seeded();
    let (conn, _) = agent(&path, StreamsRule::Deny);
    // SQLite reports `count(*)` over a CTE as a read of a table named after the CTE.
    for sql in [
        "WITH c(x) AS (SELECT 1) SELECT count(*) FROM c",
        "WITH c AS (SELECT distance FROM activities) SELECT count(*) FROM c",
        "WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < 3) \
         SELECT count(*) FROM n",
        "SELECT count(*) FROM (SELECT lap_index FROM laps) AS t",
        // SQLite passes the name as written for `count(*)`; identifiers ignore case.
        "SELECT count(*) FROM ACTIVITIES",
    ] {
        assert_eq!(row_count(&conn, sql), 1, "{sql}");
    }
}

#[test]
fn a_cte_cannot_bypass_the_table_rules() {
    let (_dir, path) = seeded();
    let (conn, refusals) = agent(&path, StreamsRule::Deny);
    for sql in [
        "WITH c AS (SELECT source_name FROM files) SELECT count(*) FROM c",
        "WITH files(x) AS (SELECT 1) SELECT count(*) FROM files",
        "WITH Files(x) AS (SELECT 1) SELECT count(*) FROM Files",
        "SELECT count(*) FROM Files",
        "WITH c AS (SELECT * FROM sqlite_schema) SELECT count(*) FROM c",
    ] {
        assert!(refused(&conn, sql), "{sql} must be refused");
    }
    assert!(!refusals.streams_refused());
    for sql in [
        "WITH c AS (SELECT data FROM streams) SELECT count(*) FROM c",
        "WITH c AS (SELECT * FROM STREAMS) SELECT * FROM c",
        "WITH streams(x) AS (SELECT 1) SELECT count(*) FROM streams",
        "SELECT count(*) FROM STREAMS",
    ] {
        assert!(refused(&conn, sql), "{sql} must be refused");
    }
    assert!(refusals.streams_refused());
}

#[test]
fn schema_tables_are_refused_in_any_case_or_schema() {
    let (_dir, path) = seeded();
    let (conn, _) = agent(&path, StreamsRule::Allow);
    for sql in [
        "SELECT name FROM sqlite_master",
        "SELECT count(*) FROM sqlite_master",
        "SELECT count(*) FROM SQLITE_SCHEMA",
        "SELECT count(*) FROM sqlite_temp_master",
        "SELECT count(*) FROM temp.sqlite_master",
        "SELECT name FROM sqlite_temp_schema",
    ] {
        assert!(refused(&conn, sql), "{sql} must be refused");
    }
}

#[test]
fn table_valued_functions_cannot_be_read_as_cte_names() {
    let (_dir, path) = seeded();
    let (conn, _) = agent(&path, StreamsRule::Allow);
    // These are not in sqlite_schema, so they look like CTE names. Their columns are
    // still refused: `pragma_database_list` would show the database path.
    for sql in [
        "SELECT file FROM pragma_database_list",
        "SELECT count(*) FROM pragma_database_list",
        "SELECT name FROM pragma_table_info('files')",
        "SELECT value FROM json_each('[1,2]')",
        "SELECT name FROM dbstat",
    ] {
        assert!(refused(&conn, sql), "{sql} must be refused");
    }
}

#[test]
fn temp_tables_cannot_add_table_names() {
    let (_dir, path) = seeded();
    let (conn, _) = agent(&path, StreamsRule::Allow);
    for sql in [
        "CREATE TEMP TABLE c (x)",
        "CREATE TEMP VIEW c AS SELECT 1",
        "CREATE VIRTUAL TABLE temp.c USING json_each('[1]')",
    ] {
        assert!(refused(&conn, sql), "{sql} must be refused");
    }
}

#[test]
fn streams_is_refused_and_remembered_when_the_rule_denies_it() {
    let (_dir, path) = seeded();
    let (conn, refusals) = agent(&path, StreamsRule::Deny);
    assert!(!refusals.streams_refused());
    for sql in [
        "SELECT data FROM streams",
        "SELECT min_lat, max_lon FROM streams",
        "SELECT a.id FROM activities a JOIN streams s ON s.activity_id = a.id",
    ] {
        assert!(refused(&conn, sql), "{sql} must be refused");
    }
    assert!(refusals.streams_refused());
}

#[test]
fn streams_is_readable_when_the_rule_allows_it() {
    let (_dir, path) = seeded();
    let (conn, refusals) = agent(&path, StreamsRule::Allow);
    assert_eq!(
        row_count(&conn, "SELECT data, min_lat, max_lon FROM streams"),
        1
    );
    assert!(!refusals.streams_refused());
}

#[test]
fn refuses_pragmas_and_query_only_stays_on() {
    let (_dir, path) = seeded();
    // Without the authorizer, SQL can switch query_only off: the gap the authorizer closes.
    let bare = open_mcp(&path).unwrap();
    bare.execute_batch("PRAGMA query_only = OFF").unwrap();
    drop(bare);

    let (mut conn, _) = agent(&path, StreamsRule::Allow);
    for sql in [
        "PRAGMA query_only = OFF",
        "PRAGMA query_only",
        "PRAGMA user_version",
        "PRAGMA journal_mode = DELETE",
        "PRAGMA table_info(files)",
    ] {
        assert!(refused(&conn, sql), "{sql} must be refused");
    }
    // Remove the authorizer only to read the setting: the refused statement changed nothing.
    conn.authorizer(None::<fn(AuthContext<'_>) -> Authorization>)
        .unwrap();
    let query_only: bool = conn
        .pragma_query_value(None, "query_only", |r| r.get(0))
        .unwrap();
    assert!(query_only);
}

#[test]
fn refuses_attach_and_opens_no_other_file() {
    let (dir, path) = seeded();
    let (conn, _) = agent(&path, StreamsRule::Allow);
    let other = dir.path().join("other.db");
    let sql = format!("ATTACH DATABASE '{}' AS other", other.display());
    assert!(refused(&conn, &sql));
    assert!(refused(&conn, "DETACH DATABASE main"));
    assert!(!other.exists());
}

#[test]
fn refuses_every_write_schema_change_and_transaction() {
    let (_dir, path) = seeded();
    let (conn, _) = agent(&path, StreamsRule::Allow);
    for sql in [
        "INSERT INTO devices (serial, product) VALUES (9, 'x')",
        "REPLACE INTO devices (serial, product) VALUES (3, 'x')",
        "UPDATE activities SET sport = 'x'",
        "DELETE FROM activities",
        "DELETE FROM laps",
        "CREATE TABLE t (x)",
        "CREATE TEMP TABLE t (x)",
        "CREATE TEMP VIEW v AS SELECT 1",
        "CREATE INDEX i ON laps (distance)",
        "DROP TABLE laps",
        "DROP INDEX activities_start_time",
        "ALTER TABLE laps ADD COLUMN x",
        "ANALYZE",
        "REINDEX",
        "BEGIN",
        "SAVEPOINT s",
    ] {
        assert!(refused(&conn, sql), "{sql} must be refused");
    }
    let count: i64 = conn
        .query_row("SELECT count(*) FROM activities", [], |r| r.get(0))
        .unwrap();
    assert_eq!(count, 1);
}

#[test]
fn refuses_load_extension_in_any_case() {
    let (_dir, path) = seeded();
    let (conn, _) = agent(&path, StreamsRule::Allow);
    for sql in ["SELECT load_extension('x')", "SELECT LOAD_EXTENSION('x')"] {
        // SQLite reports a denied function as a plain error, not SQLITE_AUTH.
        let err = conn.prepare(sql).err().map(|e| e.to_string());
        let message = err.unwrap_or_default();
        assert!(
            message.contains("not authorized to use function"),
            "{sql}: {message}"
        );
    }
}

#[test]
fn vacuum_cannot_write_the_database_or_a_copy() {
    let (dir, path) = seeded();
    let (conn, _) = agent(&path, StreamsRule::Allow);
    let copy = dir.path().join("copy.db");
    for sql in [
        "VACUUM".to_owned(),
        format!("VACUUM INTO '{}'", copy.display()),
    ] {
        let outcome = conn.prepare(&sql).and_then(|mut stmt| stmt.raw_execute());
        assert!(outcome.is_err(), "{sql} must fail");
    }
    assert!(!copy.exists());
}

#[test]
fn open_agent_checks_the_version_before_installing_the_authorizer() {
    let (_dir, path) = seeded();
    Connection::open(&path)
        .unwrap()
        .pragma_update(None, "user_version", 99)
        .unwrap();
    // A SchemaMismatch (not an authorizer refusal) proves the version PRAGMA ran first.
    match open_agent(&path, StreamsRule::Allow) {
        Err(Error::SchemaMismatch { found: 99, .. }) => {}
        other => panic!("expected a schema mismatch, got {other:?}"),
    }
}

#[test]
fn open_agent_returns_a_connection_with_the_authorizer_installed() {
    let (_dir, path) = seeded();
    let (conn, _) = agent(&path, StreamsRule::Allow);
    assert!(refused(&conn, "PRAGMA user_version"));
    assert!(refused(&conn, "SELECT * FROM files"));
}
