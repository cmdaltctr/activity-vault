use std::path::{Path, PathBuf};

use rusqlite::{Connection, ErrorCode, params};
use tempfile::TempDir;

use super::*;
use crate::db::SCHEMA_VERSION;
use crate::domain::FileStatus;

const HASH_A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const HASH_B: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

fn temp_db() -> (TempDir, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("activities.db");
    (dir, path)
}

fn sqlite_code(err: &Error) -> Option<ErrorCode> {
    match err {
        Error::Sqlite(e) => e.sqlite_error_code(),
        _ => None,
    }
}

fn insert_file(conn: &Connection, sha: &str, status: &str) -> rusqlite::Result<usize> {
    conn.execute(
        "INSERT INTO files (sha256, source_name, size, status, seen_at) VALUES (?1, 'a.fit', 10, ?2, 0)",
        params![sha, status],
    )
}

/// Inserts a device, an imported file and an activity. Returns the activity id.
fn insert_activity(conn: &Connection, sha: &str, serial: i64, created: i64) -> i64 {
    conn.execute(
        "INSERT OR IGNORE INTO devices (serial) VALUES (?1)",
        [serial],
    )
    .unwrap();
    insert_file(conn, sha, "imported").unwrap();
    conn.execute(
        "INSERT INTO activities (file_sha256, session_index, device_serial, time_created, \
         sport, start_time_utc, utc_offset_s, offset_estimated) \
         VALUES (?1, 0, ?2, ?3, 'cycling', ?3, 0, 0)",
        params![sha, serial, created],
    )
    .unwrap();
    conn.last_insert_rowid()
}

fn count(conn: &Connection, table: &str) -> i64 {
    conn.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
        .unwrap()
}

fn set_user_version(path: &Path, version: i32) {
    let raw = Connection::open(path).unwrap();
    raw.pragma_update(None, "user_version", version).unwrap();
}

#[test]
fn open_app_creates_every_table_with_version_wal_and_foreign_keys() {
    let (_dir, path) = temp_db();
    let conn = open_app(&path).unwrap();
    for table in [
        "devices",
        "files",
        "activities",
        "laps",
        "streams",
        "activity_efforts",
        "monitoring_days",
        "monitoring_hr_samples",
        "monitoring_step_buckets",
        "sleep_nights",
        "abnormal_hr_events",
        "vo2_max_records",
        "max_met_metrics",
        "training_history",
        "hydration_logs",
        "gear",
        "imported_workouts",
        "imported_training_plans",
        "weekly_training_reports",
    ] {
        let found: i64 = conn
            .query_row(
                "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = ?1",
                [table],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(found, 1, "table {table} is missing");
    }
    let version: i32 = conn
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .unwrap();
    let mode: String = conn
        .pragma_query_value(None, "journal_mode", |r| r.get(0))
        .unwrap();
    let fks: i64 = conn
        .pragma_query_value(None, "foreign_keys", |r| r.get(0))
        .unwrap();
    let busy: i64 = conn
        .pragma_query_value(None, "busy_timeout", |r| r.get(0))
        .unwrap();
    assert_eq!(version, SCHEMA_VERSION);
    assert_eq!(mode, "wal");
    assert_eq!(fks, 1);
    assert_eq!(busy, 5000);
}

#[test]
fn open_app_reopens_an_existing_database_and_keeps_its_rows() {
    let (_dir, path) = temp_db();
    let conn = open_app(&path).unwrap();
    insert_activity(&conn, HASH_A, 1, 100);
    drop(conn);
    let conn = open_app(&path).unwrap();
    assert_eq!(count(&conn, "activities"), 1);
}

#[test]
fn open_app_refuses_a_version_mismatch_without_changing_the_file() {
    let (_dir, path) = temp_db();
    drop(open_app(&path).unwrap());
    set_user_version(&path, 99);
    let err = open_app(&path).unwrap_err();
    assert!(matches!(
        err,
        Error::SchemaMismatch {
            found: 99,
            expected: SCHEMA_VERSION
        }
    ));
}

#[test]
fn schema_v4_refuses_a_schema_v3_database_so_the_user_rebuilds() {
    assert_eq!(SCHEMA_VERSION, 4);
    let (_dir, path) = temp_db();
    drop(open_app(&path).unwrap());
    set_user_version(&path, 3);
    for err in [open_app(&path).unwrap_err(), open_mcp(&path).unwrap_err()] {
        assert_eq!(err.kind(), "schema_mismatch");
        assert!(matches!(
            err,
            Error::SchemaMismatch {
                found: 3,
                expected: 4
            }
        ));
    }
    // The file is left as it was.
    let raw = Connection::open(&path).unwrap();
    let version: i32 = raw
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .unwrap();
    assert_eq!(version, 3);
}

/// Inserts a leg of the file `sha` with serial 1 and `time_created` 100.
fn insert_leg(conn: &Connection, sha: &str, session_index: i64) -> rusqlite::Result<usize> {
    conn.execute(
        "INSERT INTO activities (file_sha256, session_index, device_serial, time_created, \
         sport, start_time_utc, utc_offset_s, offset_estimated, multisport) \
         VALUES (?1, ?2, 1, 100, 'running', ?2, 0, 0, 'triathlon')",
        params![sha, session_index],
    )
}

#[test]
fn the_legs_of_one_file_share_its_hash_and_duplicate_key_but_not_their_index() {
    let (_dir, path) = temp_db();
    let conn = open_app(&path).unwrap();
    conn.execute("INSERT INTO devices (serial) VALUES (1)", [])
        .unwrap();
    insert_file(&conn, HASH_A, "imported").unwrap();
    for index in 0..5 {
        insert_leg(&conn, HASH_A, index).unwrap();
    }
    // The same index again: refused by both (file_sha256, session_index) and
    // (device_serial, time_created, session_index).
    let dup = insert_leg(&conn, HASH_A, 2).unwrap_err();
    assert!(dup.to_string().contains("UNIQUE"), "{dup}");
    // Another file with the same serial and creation time cannot reuse an index either.
    insert_file(&conn, HASH_B, "imported").unwrap();
    let dup = insert_leg(&conn, HASH_B, 0).unwrap_err();
    assert!(
        dup.to_string()
            .contains("activities.device_serial, activities.time_created"),
        "{dup}"
    );
    assert_eq!(count(&conn, "activities"), 5);
}

#[test]
fn session_index_is_required_and_never_negative() {
    let (_dir, path) = temp_db();
    let conn = open_app(&path).unwrap();
    conn.execute("INSERT INTO devices (serial) VALUES (1)", [])
        .unwrap();
    insert_file(&conn, HASH_A, "imported").unwrap();
    let err = insert_leg(&conn, HASH_A, -1).unwrap_err();
    assert!(err.to_string().contains("CHECK"), "{err}");
    let err = conn
        .execute(
            "INSERT INTO activities (file_sha256, device_serial, time_created, sport, \
             start_time_utc, utc_offset_s, offset_estimated) \
             VALUES (?1, 1, 100, 'running', 0, 0, 0)",
            [HASH_A],
        )
        .unwrap_err();
    assert!(err.to_string().contains("NOT NULL"), "{err}");
}

#[test]
fn multisport_accepts_only_the_three_kinds_or_null() {
    let (_dir, path) = temp_db();
    let conn = open_app(&path).unwrap();
    let id = insert_activity(&conn, HASH_A, 1, 100);
    let set = |kind: Option<&str>| {
        conn.execute(
            "UPDATE activities SET multisport = ?1 WHERE id = ?2",
            params![kind, id],
        )
    };
    for kind in [
        Some("triathlon"),
        Some("duathlon"),
        Some("multisport"),
        None,
    ] {
        set(kind).unwrap();
    }
    for kind in ["relay", "Triathlon", ""] {
        let err = set(Some(kind)).unwrap_err();
        assert!(err.to_string().contains("CHECK"), "{kind}: {err}");
    }
}

#[test]
fn json_rows_need_their_source_file() {
    let (_dir, path) = temp_db();
    let conn = open_app(&path).unwrap();
    let err = conn
        .execute(
            "INSERT INTO sleep_nights (calendar_date, retro, source_sha256) \
             VALUES ('2024-03-02', 0, ?1)",
            [HASH_A],
        )
        .unwrap_err();
    assert_eq!(
        err.sqlite_error_code(),
        Some(ErrorCode::ConstraintViolation)
    );
    insert_file(&conn, HASH_A, "imported").unwrap();
    conn.execute(
        "INSERT INTO sleep_nights (calendar_date, retro, source_sha256) \
         VALUES ('2024-03-02', 0, ?1)",
        [HASH_A],
    )
    .unwrap();
}

#[test]
fn open_app_refuses_a_foreign_database_with_version_zero() {
    let (_dir, path) = temp_db();
    Connection::open(&path)
        .unwrap()
        .execute_batch("CREATE TABLE other (x)")
        .unwrap();
    let err = open_app(&path).unwrap_err();
    assert!(matches!(err, Error::SchemaMismatch { found: 0, .. }));
    // Nothing was added to the foreign file.
    let raw = Connection::open(&path).unwrap();
    assert_eq!(count(&raw, "sqlite_master"), 1);
}

#[test]
fn mcp_connection_refuses_a_write_and_keeps_the_rows() {
    let (_dir, path) = temp_db();
    let app = open_app(&path).unwrap();
    insert_activity(&app, HASH_A, 1, 100);
    let mcp = open_mcp(&path).unwrap();
    let err = mcp.execute("DELETE FROM activities", []).unwrap_err();
    assert_eq!(err.sqlite_error_code(), Some(ErrorCode::ReadOnly));
    assert_eq!(count(&mcp, "activities"), 1);
    let query_only: i64 = mcp
        .pragma_query_value(None, "query_only", |r| r.get(0))
        .unwrap();
    let busy: i64 = mcp
        .pragma_query_value(None, "busy_timeout", |r| r.get(0))
        .unwrap();
    assert_eq!(query_only, 1);
    assert_eq!(busy, 5000);
}

#[test]
fn mcp_open_reads_a_cleanly_closed_wal_database_without_shm() {
    let (_dir, path) = temp_db();
    let app = open_app(&path).unwrap();
    insert_activity(&app, HASH_A, 1, 100);
    app.close().map_err(|(_, e)| e).unwrap();
    for suffix in ["-wal", "-shm"] {
        let side = PathBuf::from(format!("{}{suffix}", path.display()));
        if side.exists() {
            std::fs::remove_file(&side).unwrap();
        }
    }
    let mcp = open_mcp(&path).unwrap();
    assert_eq!(count(&mcp, "activities"), 1);
}

#[test]
fn mcp_open_of_a_missing_file_fails_and_creates_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("activities.db");
    let err = open_mcp(&path).unwrap_err();
    assert_eq!(err.kind(), "not_found");
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
}

#[test]
fn mcp_open_refuses_a_version_mismatch() {
    let (_dir, path) = temp_db();
    drop(open_app(&path).unwrap());
    set_user_version(&path, SCHEMA_VERSION + 1);
    let err = open_mcp(&path).unwrap_err();
    assert!(matches!(
        err,
        Error::SchemaMismatch { found, expected: SCHEMA_VERSION } if found == SCHEMA_VERSION + 1
    ));
}

#[test]
fn duplicate_key_is_not_null_and_unique() {
    let (_dir, path) = temp_db();
    let conn = open_app(&path).unwrap();
    insert_activity(&conn, HASH_A, 0, 100);
    insert_file(&conn, HASH_B, "imported").unwrap();
    let insert = |serial: Option<i64>, created: Option<i64>| {
        conn.execute(
            "INSERT INTO activities (file_sha256, session_index, device_serial, time_created, \
             sport, start_time_utc, utc_offset_s, offset_estimated) \
             VALUES (?1, 0, ?2, ?3, 'run', 0, 0, 0)",
            params![HASH_B, serial, created],
        )
        .map_err(Error::from)
    };
    let not_null = Some(ErrorCode::ConstraintViolation);
    assert_eq!(sqlite_code(&insert(None, Some(1)).unwrap_err()), not_null);
    assert_eq!(sqlite_code(&insert(Some(0), None).unwrap_err()), not_null);
    // Same serial (0 = missing) and same time_created: the UNIQUE key refuses it.
    let dup = insert(Some(0), Some(100)).unwrap_err();
    assert!(dup.to_string().contains("UNIQUE"), "{dup}");
    // Same serial, other time: allowed.
    insert(Some(0), Some(101)).unwrap();
}

#[test]
fn files_status_accepts_only_the_four_statuses() {
    let (_dir, path) = temp_db();
    let conn = open_app(&path).unwrap();
    let hashes = ["1", "2", "3", "4"].map(|c| c.repeat(64));
    for (status, sha) in FileStatus::ALL.iter().zip(&hashes) {
        insert_file(&conn, sha, status.as_str()).unwrap();
    }
    let err = insert_file(&conn, HASH_A, "skipped").unwrap_err();
    assert!(err.to_string().contains("CHECK"), "{err}");
}

#[test]
fn files_sha256_must_be_64_lower_case_hex() {
    let (_dir, path) = temp_db();
    let conn = open_app(&path).unwrap();
    for bad in ["abc", &"A".repeat(64), &"g".repeat(64)] {
        assert!(insert_file(&conn, bad, "imported").is_err(), "{bad}");
    }
}

#[test]
fn zero_distance_is_refused_so_it_is_stored_as_null() {
    let (_dir, path) = temp_db();
    let conn = open_app(&path).unwrap();
    let id = insert_activity(&conn, HASH_A, 1, 100);
    let zero = conn.execute("UPDATE activities SET distance = 0 WHERE id = ?1", [id]);
    assert!(zero.is_err());
    conn.execute("UPDATE activities SET distance = 630 WHERE id = ?1", [id])
        .unwrap();
}

#[test]
fn deleting_an_activity_removes_its_laps_and_streams() {
    let (_dir, path) = temp_db();
    let conn = open_app(&path).unwrap();
    let id = insert_activity(&conn, HASH_A, 1, 100);
    conn.execute(
        "INSERT INTO laps (activity_id, lap_index, start_time_utc) VALUES (?1, 0, 100)",
        [id],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO streams (activity_id, sample_count, data) VALUES (?1, 0, x'00')",
        [id],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO activity_efforts (activity_id, sport_group, category, value) VALUES (?1, 'running', '5k', 1200.0)",
        [id],
    )
    .unwrap();
    conn.execute("DELETE FROM activities WHERE id = ?1", [id])
        .unwrap();
    assert_eq!(count(&conn, "laps"), 0);
    assert_eq!(count(&conn, "streams"), 0);
    assert_eq!(count(&conn, "activity_efforts"), 0);
}

#[test]
fn activities_need_a_known_device_and_file() {
    let (_dir, path) = temp_db();
    let conn = open_app(&path).unwrap();
    let orphan = conn.execute(
        "INSERT INTO activities (file_sha256, session_index, device_serial, time_created, \
         sport, start_time_utc, utc_offset_s, offset_estimated) \
         VALUES (?1, 0, 5, 1, 'run', 0, 0, 0)",
        [HASH_A],
    );
    assert!(orphan.unwrap_err().to_string().contains("FOREIGN KEY"));
}

#[test]
fn only_streams_has_position_columns() {
    let (_dir, path) = temp_db();
    let conn = open_app(&path).unwrap();
    for table in [
        "devices",
        "files",
        "activities",
        "laps",
        "activity_efforts",
        "monitoring_days",
        "monitoring_hr_samples",
        "monitoring_step_buckets",
        "sleep_nights",
        "abnormal_hr_events",
        "vo2_max_records",
        "max_met_metrics",
        "training_history",
        "hydration_logs",
        "gear",
        "imported_workouts",
        "imported_training_plans",
        "weekly_training_reports",
    ] {
        let mut stmt = conn
            .prepare("SELECT name FROM pragma_table_info(?1)")
            .unwrap();
        let names: Vec<String> = stmt
            .query_map([table], |r| r.get(0))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        assert!(!names.is_empty(), "{table} has no columns");
        for name in names {
            let lower = name.to_lowercase();
            assert!(
                !["lat", "lon", "position", "place", "location"]
                    .iter()
                    .any(|word| lower.contains(word)),
                "{table}.{name} looks like a position column"
            );
        }
    }
}

fn side_file(path: &Path, suffix: &str) -> PathBuf {
    PathBuf::from(format!("{}{suffix}", path.display()))
}

#[test]
fn closing_the_last_mcp_connection_does_not_checkpoint_or_delete_the_wal() {
    let (_dir, path) = temp_db();
    let app = open_app(&path).unwrap();
    // The writer also skips its checkpoint on close, so its frames stay in `-wal`.
    app.set_db_config(
        rusqlite::config::DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE,
        true,
    )
    .unwrap();
    insert_activity(&app, HASH_A, 1, 100);
    app.close().map_err(|(_, e)| e).unwrap();
    let wal = side_file(&path, "-wal");
    assert!(wal.is_file(), "the writer left no -wal to test with");
    let size_before = std::fs::metadata(&path).unwrap().len();

    let mcp = open_mcp(&path).unwrap();
    assert_eq!(count(&mcp, "activities"), 1);
    drop(mcp);

    // A checkpoint on close would copy the frames into the file and delete `-wal` by name,
    // which after a rebuild swap can be the GUI's new log.
    assert!(wal.is_file(), "closing the MCP connection deleted -wal");
    assert_eq!(std::fs::metadata(&path).unwrap().len(), size_before);
}
