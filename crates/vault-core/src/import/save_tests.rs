use std::os::unix::fs::PermissionsExt;
use std::path::Path;

use rusqlite::{Connection, OptionalExtension};

use super::*;
use crate::archive::{archive_path, seen_status, sha256_hex};
use crate::import::test_support::{TestProfile, indoor_yoga, outdoor_run, test_profile};

const T0: i64 = 1_700_000_000;

/// Saves `parsed` as if it came from a file holding `bytes`.
fn save(p: &mut TestProfile, bytes: &[u8], parsed: &ParsedActivity) -> Result<SaveOutcome> {
    let sha = sha256_hex(bytes);
    let source = SourceFile {
        sha256: &sha,
        source_name: "A1B2C3.FIT",
        bytes,
    };
    save_activity(
        &mut p.conn,
        &p.archive_dir,
        &source,
        std::slice::from_ref(parsed),
    )
}

pub(super) fn count(conn: &Connection, table: &str) -> i64 {
    conn.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
        .unwrap()
}

/// Rows in `files`, `devices`, `activities`, `laps` and `streams`.
pub(super) fn row_counts(conn: &Connection) -> [i64; 5] {
    ["files", "devices", "activities", "laps", "streams"].map(|t| count(conn, t))
}

pub(super) fn archived(p: &TestProfile, bytes: &[u8]) -> bool {
    archive_path(&p.archive_dir, &sha256_hex(bytes))
        .unwrap()
        .is_file()
}

/// Every file in the archive folder, at any depth.
pub(super) fn archive_files(dir: &Path) -> usize {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return 0;
    };
    entries
        .map(|e| e.unwrap().path())
        .map(|p| if p.is_dir() { archive_files(&p) } else { 1 })
        .sum()
}

#[test]
fn a_new_file_is_archived_with_the_same_checksum_and_stored() {
    let mut p = test_profile();
    let bytes = b"activity file one";
    let outcome = save(&mut p, bytes, &outdoor_run(3_900_000_001, T0)).unwrap();
    assert_eq!(outcome, SaveOutcome::Imported);

    let sha = sha256_hex(bytes);
    let path = archive_path(&p.archive_dir, &sha).unwrap();
    assert_eq!(crate::archive::sha256_file(&path).unwrap(), sha);
    assert_eq!(row_counts(&p.conn), [1, 1, 1, 2, 1]);

    let (name, size, status, seen_at): (String, i64, String, i64) = p
        .conn
        .query_row(
            "SELECT source_name, size, status, seen_at FROM files WHERE sha256 = ?1",
            [&sha],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .unwrap();
    assert_eq!(name, "A1B2C3.FIT");
    assert_eq!(size, 17);
    assert_eq!(status, "imported");
    assert!(seen_at > T0, "seen_at {seen_at} is not the current time");
}

#[test]
fn every_activity_summary_field_is_stored() {
    let mut p = test_profile();
    let parsed = outdoor_run(3_900_000_001, T0);
    save(&mut p, b"summary", &parsed).unwrap();
    let row = p
        .conn
        .query_row(
            "SELECT file_sha256, device_serial, time_created, sport, sub_sport, start_time_utc, \
             utc_offset_s, offset_estimated, distance, elapsed_time, moving_time, ascent, \
             descent, avg_heart_rate, max_heart_rate, calories, avg_speed, max_speed, \
             pool_length, num_lengths FROM activities",
            [],
            |r| {
                Ok((
                    (
                        r.get::<_, String>(0)?,
                        r.get::<_, i64>(1)?,
                        r.get::<_, i64>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, Option<String>>(4)?,
                        r.get::<_, i64>(5)?,
                        r.get::<_, i64>(6)?,
                        r.get::<_, bool>(7)?,
                    ),
                    [8, 9, 10, 11, 12, 16, 17, 18].map(|i| r.get::<_, Option<f64>>(i).unwrap()),
                    [13, 14, 15, 19].map(|i| r.get::<_, Option<i64>>(i).unwrap()),
                ))
            },
        )
        .unwrap();
    let expected_head = (
        sha256_hex(b"summary"),
        3_900_000_001,
        T0,
        "running".to_string(),
        Some("trail".to_string()),
        T0 + 5,
        3600,
        false,
    );
    assert_eq!(row.0, expected_head);
    assert_eq!(
        row.1,
        [
            Some(1234.5),
            Some(600.25),
            Some(580.5),
            Some(12.5),
            Some(11.25),
            Some(2.05),
            Some(3.75),
            None
        ]
    );
    assert_eq!(row.2, [Some(141), Some(172), Some(321), None]);
}

#[test]
fn pool_fields_missing_distance_and_estimated_offset_are_stored() {
    let mut p = test_profile();
    let mut parsed = indoor_yoga(7, T0);
    parsed.pool_length = Some(25.0);
    parsed.num_lengths = Some(40);
    save(&mut p, b"pool", &parsed).unwrap();
    let row: (Option<f64>, Option<f64>, Option<i64>, bool, Option<String>) = p
        .conn
        .query_row(
            "SELECT distance, pool_length, num_lengths, offset_estimated, sub_sport FROM activities",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .unwrap();
    assert_eq!(row, (None, Some(25.0), Some(40), true, None));
}

/// `(lap_index, start_time_utc, real columns, integer columns)` of one stored lap.
type LapRow = (i64, i64, [Option<f64>; 7], [Option<i64>; 3]);

#[test]
fn laps_are_stored_in_file_order_without_coordinates() {
    let mut p = test_profile();
    let parsed = outdoor_run(1, T0);
    save(&mut p, b"laps", &parsed).unwrap();
    let mut stmt = p
        .conn
        .prepare(
            "SELECT lap_index, start_time_utc, elapsed_time, moving_time, distance, avg_speed, \
             max_speed, ascent, descent, avg_heart_rate, max_heart_rate, calories \
             FROM laps ORDER BY lap_index",
        )
        .unwrap();
    let laps: Vec<LapRow> = stmt
        .query_map([], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                [2, 3, 4, 5, 6, 7, 8].map(|i| r.get(i).unwrap()),
                [9, 10, 11].map(|i| r.get(i).unwrap()),
            ))
        })
        .unwrap()
        .map(|l| l.unwrap())
        .collect();
    assert_eq!(laps.len(), 2);
    for (i, (index, start, reals, ints)) in laps.into_iter().enumerate() {
        let lap = &parsed.laps[i];
        assert_eq!(index, i as i64);
        assert_eq!(start, lap.start_time_utc);
        assert_eq!(
            reals,
            [
                lap.elapsed_time,
                lap.moving_time,
                lap.distance,
                lap.avg_speed,
                lap.max_speed,
                lap.ascent,
                lap.descent
            ]
        );
        assert_eq!(ints, [Some(140), Some(170), Some(160)]);
    }
}

#[test]
fn streams_round_trip_and_route_bounds_use_only_full_positions() {
    let mut p = test_profile();
    let parsed = outdoor_run(1, T0);
    save(&mut p, b"streams", &parsed).unwrap();
    let (n, data, bounds): (i64, Vec<u8>, [Option<f64>; 4]) = p
        .conn
        .query_row(
            "SELECT sample_count, data, min_lat, max_lat, min_lon, max_lon FROM streams",
            [],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    [2, 3, 4, 5].map(|i| r.get(i).unwrap()),
                ))
            },
        )
        .unwrap();
    assert_eq!(n, 4);
    assert_eq!(crate::db::decode_streams(&data).unwrap(), parsed.streams);
    // Sample 2 (lat 80.0, no lon) is left out.
    assert_eq!(bounds, [Some(10.125), Some(10.5), Some(-3.75), Some(-3.25)]);
}

#[test]
fn an_activity_without_gps_keeps_its_heart_rate_and_has_no_route() {
    let mut p = test_profile();
    let parsed = indoor_yoga(7, T0);
    assert_eq!(
        save(&mut p, b"indoor", &parsed).unwrap(),
        SaveOutcome::Imported
    );
    let (data, bounds): (Vec<u8>, [Option<f64>; 4]) = p
        .conn
        .query_row(
            "SELECT data, min_lat, max_lat, min_lon, max_lon FROM streams",
            [],
            |r| Ok((r.get(0)?, [1, 2, 3, 4].map(|i| r.get(i).unwrap()))),
        )
        .unwrap();
    let streams = crate::db::decode_streams(&data).unwrap();
    assert_eq!(streams.heart_rate, vec![Some(90.0), Some(91.0)]);
    assert_eq!(bounds, [None; 4]);
    assert_eq!(count(&p.conn, "laps"), 0);
}

#[test]
fn the_same_file_twice_is_a_duplicate_file_and_changes_nothing() {
    let mut p = test_profile();
    let parsed = outdoor_run(1, T0);
    save(&mut p, b"twice", &parsed).unwrap();
    let before = row_counts(&p.conn);
    assert_eq!(
        save(&mut p, b"twice", &parsed).unwrap(),
        SaveOutcome::DuplicateFile
    );
    assert_eq!(row_counts(&p.conn), before);
    assert_eq!(archive_files(&p.archive_dir), 1);
}

#[test]
fn a_file_seen_with_any_other_status_is_a_duplicate_file_with_no_archive_copy() {
    for status in [
        FileStatus::NotActivity,
        FileStatus::Damaged,
        FileStatus::DuplicateActivity,
    ] {
        let mut p = test_profile();
        let bytes = b"seen before";
        record_skipped(&p.conn, &sha256_hex(bytes), "X.FIT", 11, status).unwrap();
        assert_eq!(
            save(&mut p, bytes, &outdoor_run(1, T0)).unwrap(),
            SaveOutcome::DuplicateFile
        );
        assert_eq!(row_counts(&p.conn), [1, 0, 0, 0, 0]);
        assert!(!archived(&p, bytes));
        // The earlier status is kept.
        assert_eq!(
            seen_status(&p.conn, &sha256_hex(bytes)).unwrap(),
            Some(status)
        );
    }
}

#[test]
fn same_serial_and_creation_time_with_other_bytes_is_a_duplicate_activity() {
    let mut p = test_profile();
    save(&mut p, b"from the watch", &outdoor_run(42, T0)).unwrap();
    let export = b"from a Garmin Connect export";
    assert_eq!(
        save(&mut p, export, &outdoor_run(42, T0)).unwrap(),
        SaveOutcome::DuplicateActivity
    );
    assert_eq!(count(&p.conn, "activities"), 1);
    assert_eq!(
        seen_status(&p.conn, &sha256_hex(export)).unwrap(),
        Some(FileStatus::DuplicateActivity)
    );
    assert!(!archived(&p, export));
    assert_eq!(archive_files(&p.archive_dir), 1);
    let (name, size): (String, i64) = p
        .conn
        .query_row(
            "SELECT source_name, size FROM files WHERE sha256 = ?1",
            [sha256_hex(export)],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!((name.as_str(), size), ("A1B2C3.FIT", export.len() as i64));
}

#[test]
fn a_missing_serial_stored_as_zero_still_deduplicates() {
    let mut p = test_profile();
    assert_eq!(
        save(&mut p, b"no serial a", &indoor_yoga(0, T0)).unwrap(),
        SaveOutcome::Imported
    );
    assert_eq!(
        save(&mut p, b"no serial b", &indoor_yoga(0, T0)).unwrap(),
        SaveOutcome::DuplicateActivity
    );
    // Serial 0 at another time is a different activity.
    assert_eq!(
        save(&mut p, b"no serial c", &indoor_yoga(0, T0 + 1)).unwrap(),
        SaveOutcome::Imported
    );
    assert_eq!(count(&p.conn, "activities"), 2);
    assert_eq!(count(&p.conn, "devices"), 1);
}

#[test]
fn same_time_on_another_watch_is_a_different_activity() {
    let mut p = test_profile();
    save(&mut p, b"watch one", &outdoor_run(1, T0)).unwrap();
    assert_eq!(
        save(&mut p, b"watch two", &outdoor_run(2, T0)).unwrap(),
        SaveOutcome::Imported
    );
    assert_eq!(count(&p.conn, "activities"), 2);
    assert_eq!(count(&p.conn, "devices"), 2);
}

#[test]
fn a_known_device_is_kept_with_its_product() {
    let mut p = test_profile();
    save(&mut p, b"first", &outdoor_run(9, T0)).unwrap();
    let mut later = indoor_yoga(9, T0 + 100);
    later.device_product = Some("other".into());
    save(&mut p, b"second", &later).unwrap();
    let product: Option<String> = p
        .conn
        .query_row("SELECT product FROM devices WHERE serial = 9", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(product.as_deref(), Some("fenix3_hr"));
    assert_eq!(count(&p.conn, "devices"), 1);
}

#[test]
fn source_bytes_that_changed_since_the_scan_are_refused() {
    let mut p = test_profile();
    let scanned_sha = sha256_hex(b"bytes at scan time");
    let source = SourceFile {
        sha256: &scanned_sha,
        source_name: "A.FIT",
        bytes: b"bytes changed since",
    };
    let err =
        save_activity(&mut p.conn, &p.archive_dir, &source, &[outdoor_run(1, T0)]).unwrap_err();
    assert_eq!(err.kind(), "invalid_input");
    assert_eq!(row_counts(&p.conn), [0; 5]);
    assert_eq!(archive_files(&p.archive_dir), 0);
}

#[test]
fn a_changed_source_is_refused_even_when_it_would_be_a_duplicate_activity() {
    let mut p = test_profile();
    save(&mut p, b"original", &outdoor_run(1, T0)).unwrap();
    let scanned_sha = sha256_hex(b"bytes at scan time");
    let source = SourceFile {
        sha256: &scanned_sha,
        source_name: "A.FIT",
        bytes: b"bytes changed since",
    };
    let err =
        save_activity(&mut p.conn, &p.archive_dir, &source, &[outdoor_run(1, T0)]).unwrap_err();
    assert_eq!(err.kind(), "invalid_input");
    assert_eq!(seen_status(&p.conn, &scanned_sha).unwrap(), None);
}

#[test]
fn a_bad_hash_is_refused_before_anything_is_written() {
    let mut p = test_profile();
    let source = SourceFile {
        sha256: "../../escape",
        source_name: "A.FIT",
        bytes: b"x",
    };
    let err =
        save_activity(&mut p.conn, &p.archive_dir, &source, &[outdoor_run(1, T0)]).unwrap_err();
    assert_eq!(err.kind(), "invalid_input");
    assert_eq!(row_counts(&p.conn), [0; 5]);
    assert_eq!(archive_files(&p.archive_dir), 0);
}

#[test]
fn inconsistent_streams_are_refused_before_the_archive_copy_is_written() {
    let mut p = test_profile();
    let mut parsed = outdoor_run(1, T0);
    parsed.streams.heart_rate.pop();
    let err = save(&mut p, b"bad streams", &parsed).unwrap_err();
    assert_eq!(err.kind(), "invalid_input");
    assert!(err.to_string().contains("heartRate"), "{err}");
    assert_eq!(row_counts(&p.conn), [0; 5]);
    assert_eq!(archive_files(&p.archive_dir), 0);
}

#[test]
fn when_the_archive_write_fails_nothing_is_stored() {
    let mut p = test_profile();
    std::fs::create_dir_all(&p.archive_dir).unwrap();
    std::fs::set_permissions(&p.archive_dir, std::fs::Permissions::from_mode(0o555)).unwrap();
    let result = save(&mut p, b"cannot archive", &outdoor_run(1, T0));
    std::fs::set_permissions(&p.archive_dir, std::fs::Permissions::from_mode(0o755)).unwrap();
    assert_eq!(result.unwrap_err().kind(), "io");
    // No files row either, so the next import tries this file again.
    assert_eq!(row_counts(&p.conn), [0; 5]);
    assert_eq!(archive_files(&p.archive_dir), 0);
}

#[test]
fn a_failed_insert_keeps_the_valid_archive_copy_and_stores_no_rows() {
    let mut p = test_profile();
    let mut bad = outdoor_run(1, T0);
    bad.sport = String::new(); // the schema CHECK refuses an empty sport
    let bytes = b"archived but not stored";
    let err = save(&mut p, bytes, &bad).unwrap_err();
    assert_eq!(err.kind(), "sqlite");
    assert_eq!(row_counts(&p.conn), [0; 5]);
    assert_eq!(
        crate::archive::read_archived(&p.archive_dir, &sha256_hex(bytes)).unwrap(),
        bytes
    );
    // A later import of the same file (or a rebuild) still works.
    assert_eq!(
        save(&mut p, bytes, &outdoor_run(1, T0)).unwrap(),
        SaveOutcome::Imported
    );
}

#[test]
fn a_failure_after_the_activity_and_laps_rolls_back_every_row() {
    let mut p = test_profile();
    let mut bad = outdoor_run(1, T0);
    bad.streams.heart_rate.pop(); // stream encoding fails after the laps are inserted
    let err = save(&mut p, b"bad streams", &bad).unwrap_err();
    assert_eq!(err.kind(), "invalid_input");
    assert_eq!(row_counts(&p.conn), [0; 5]);
}

#[test]
fn skipped_files_are_recorded_without_an_archive_copy() {
    let p = test_profile();
    for (i, status) in [
        FileStatus::NotActivity,
        FileStatus::Damaged,
        FileStatus::DuplicateActivity,
    ]
    .into_iter()
    .enumerate()
    {
        let sha = sha256_hex(format!("skipped {i}").as_bytes());
        record_skipped(&p.conn, &sha, "S.FIT", 123, status).unwrap();
        assert_eq!(seen_status(&p.conn, &sha).unwrap(), Some(status));
        let (name, size, seen_at): (String, i64, i64) = p
            .conn
            .query_row(
                "SELECT source_name, size, seen_at FROM files WHERE sha256 = ?1",
                [&sha],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!((name.as_str(), size), ("S.FIT", 123));
        assert!(seen_at > T0);
    }
    assert_eq!(archive_files(&p.archive_dir), 0);
}

#[test]
fn record_skipped_refuses_imported_and_bad_hashes() {
    let p = test_profile();
    let sha = sha256_hex(b"x");
    let err = record_skipped(&p.conn, &sha, "S.FIT", 1, FileStatus::Imported).unwrap_err();
    assert_eq!(err.kind(), "invalid_input");
    let err = record_skipped(&p.conn, "BAD", "S.FIT", 1, FileStatus::Damaged).unwrap_err();
    assert_eq!(err.kind(), "invalid_input");
    assert_eq!(count(&p.conn, "files"), 0);
}

#[test]
fn recording_a_seen_hash_again_adds_nothing_and_keeps_the_first_status() {
    let p = test_profile();
    let sha = sha256_hex(b"same bytes in two places");
    record_skipped(&p.conn, &sha, "ONE.FIT", 5, FileStatus::Damaged).unwrap();
    record_skipped(&p.conn, &sha, "TWO.FIT", 5, FileStatus::NotActivity).unwrap();
    assert_eq!(count(&p.conn, "files"), 1);
    assert_eq!(
        seen_status(&p.conn, &sha).unwrap(),
        Some(FileStatus::Damaged)
    );
    let name: Option<String> = p
        .conn
        .query_row("SELECT source_name FROM files", [], |r| r.get(0))
        .optional()
        .unwrap();
    assert_eq!(name.as_deref(), Some("ONE.FIT"));
}

#[test]
fn outcomes_reach_the_ui_as_snake_case_text() {
    let json = |outcome| serde_json::to_value(outcome).unwrap();
    assert_eq!(json(SaveOutcome::Imported), "imported");
    assert_eq!(json(SaveOutcome::DuplicateFile), "duplicate_file");
    assert_eq!(json(SaveOutcome::DuplicateActivity), "duplicate_activity");
}
