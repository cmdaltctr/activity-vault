//! Garmin Connect JSON files in a rebuild (ADR-017).

use super::*;
use crate::archive::{
    ArchiveKind, archive_path_kind, sha256_hex, write_archive, write_archive_kind,
};
use crate::import::garmin_json::JsonImportResult;
use crate::import::garmin_json::test_support::{dump, fixture};
use crate::import::save::SourceFile;
use crate::import::save_json::save_json;
use crate::import::test_support::outdoor_run;

const FILES: [&str; 12] = [
    "DI-Connect-Wellness/2024-02-01_2024-03-02_1000001_sleepData.json",
    "DI-Connect-Wellness/2024-03-02_2024-04-01_1000001_sleepData.json",
    "DI-Connect-Wellness/1000001_AbnormalHrEvents.json",
    "DI-Connect-Metrics/ActivityVo2Max_2024-01-01_2024-04-01.json",
    "DI-Connect-Metrics/MetricsMaxMetData_2024-01-01_2024-04-01.json",
    "DI-Connect-Metrics/TrainingHistory_2024-01-01_2024-04-01.json",
    "DI-Connect-Aggregator/HydrationLogFile_2024-03-01_2024-03-05.json",
    "DI-Connect-Aggregator/HydrationLogFile_2024-03-03_2024-03-07.json",
    "DI-Connect-Fitness/1000001_gear.json",
    "DI-Connect-Fitness/1000001_workout.json",
    "DI-Connect-Fitness/1000001_trainingPlan.json",
    "DI-Connect-Fitness/1000001_weekly_training_report.json",
];
const TABLES: [&str; 10] = [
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
];

struct Vault {
    _home: tempfile::TempDir,
    paths: VaultPaths,
    id: Uuid,
}

fn vault() -> Vault {
    let home = tempfile::tempdir().unwrap();
    let paths = VaultPaths::new(home.path());
    let id = Uuid::new_v4();
    std::fs::create_dir_all(paths.profile_dir(id)).unwrap();
    Vault {
        _home: home,
        paths,
        id,
    }
}

/// Imports the JSON fixtures into the live database, the way an import does.
fn import_all(v: &Vault) -> Connection {
    let mut conn = db::open_app(&v.paths.database(v.id)).unwrap();
    for file in FILES {
        let bytes = fixture(file);
        let sha = sha256_hex(&bytes);
        let source = SourceFile {
            sha256: &sha,
            source_name: "x.json",
            bytes: &bytes,
        };
        save_json(&mut conn, &v.paths.archive_dir(v.id), &source).unwrap();
    }
    conn
}

fn table_dumps(conn: &Connection) -> Vec<Vec<String>> {
    TABLES.iter().map(|t| dump(conn, t)).collect()
}

#[test]
fn a_rebuild_lists_json_files_with_their_kind() {
    let v = vault();
    drop(import_all(&v));
    let bytes = b"fit bytes";
    let fit_sha = sha256_hex(bytes);
    write_archive(&v.paths.archive_dir(v.id), &fit_sha, bytes).unwrap();
    let session = begin_rebuild(&v.paths, v.id).unwrap();
    assert_eq!(session.hashes().len(), 13);
    let json = session
        .kinds()
        .iter()
        .filter(|k| **k == ArchiveKind::Json)
        .count();
    assert_eq!(json, 12);
    let fit_at = session.hashes().iter().position(|h| *h == fit_sha).unwrap();
    assert_eq!(session.kinds()[fit_at], ArchiveKind::Fit);
    abort_rebuild(session).unwrap();
}

#[test]
fn a_rebuild_stores_the_same_json_rows_as_the_import() {
    let v = vault();
    let live = import_all(&v);
    let before = table_dumps(&live);
    drop(live);
    let mut session = begin_rebuild(&v.paths, v.id).unwrap();
    for sha in session.hashes().to_vec() {
        let result = insert_rebuilt_json(&mut session, &sha).unwrap();
        assert_eq!(
            result,
            JsonImportResult::Saved {
                outcome: SaveOutcome::Imported
            }
        );
    }
    let counts = commit_rebuild(session).unwrap();
    assert_eq!(counts.json_stored, 12);
    assert_eq!(counts.files_read, 12);
    let rebuilt = db::open_app(&v.paths.database(v.id)).unwrap();
    assert_eq!(table_dumps(&rebuilt), before);
    let names: Vec<String> = dump(&rebuilt, "files")
        .iter()
        .map(|row| row.split('|').nth(1).unwrap().to_owned())
        .collect();
    assert!(names.iter().all(|n| n.ends_with(".json")), "{names:?}");
}

#[test]
fn json_and_fit_files_only_go_through_their_own_insert() {
    let v = vault();
    drop(import_all(&v));
    let bytes = b"fit bytes";
    let fit_sha = sha256_hex(bytes);
    write_archive(&v.paths.archive_dir(v.id), &fit_sha, bytes).unwrap();
    let mut session = begin_rebuild(&v.paths, v.id).unwrap();
    let json_sha = sha256_hex(&fixture(FILES[0]));
    let parsed = outdoor_run(3_000_000_001, 1_700_000_000);
    let err = insert_rebuilt(&mut session, &json_sha, std::slice::from_ref(&parsed)).unwrap_err();
    assert_eq!(err.kind(), "invalid_input");
    let err = insert_rebuilt_json(&mut session, &fit_sha).unwrap_err();
    assert_eq!(err.kind(), "invalid_input");
    let err = session.read_file(&json_sha).unwrap_err();
    assert_eq!(err.kind(), "invalid_input");
    assert_eq!(session.counts().files_read, 0);
    abort_rebuild(session).unwrap();
}

#[test]
fn a_damaged_json_copy_is_reported_then_recorded_as_damaged() {
    let v = vault();
    drop(import_all(&v));
    let sha = sha256_hex(&fixture(FILES[0]));
    let path = archive_path_kind(&v.paths.archive_dir(v.id), &sha, ArchiveKind::Json).unwrap();
    std::fs::write(&path, b"[]").unwrap();
    let mut session = begin_rebuild(&v.paths, v.id).unwrap();
    let err = insert_rebuilt_json(&mut session, &sha).unwrap_err();
    assert_eq!(err.kind(), "archive_damaged");
    record_rebuilt_skipped(&mut session, &sha, FileStatus::Damaged).unwrap();
    for other in session.hashes().to_vec().into_iter().filter(|h| *h != sha) {
        insert_rebuilt_json(&mut session, &other).unwrap();
    }
    let counts = commit_rebuild(session).unwrap();
    assert_eq!((counts.damaged, counts.json_stored), (1, 11));
    // The damaged copy is never changed.
    assert_eq!(std::fs::read(path).unwrap(), b"[]");
}

#[test]
fn an_archived_json_file_with_nothing_supported_is_counted_not_activity() {
    let v = vault();
    let bytes = b"{\"unknown\": []}";
    let sha = sha256_hex(bytes);
    write_archive_kind(&v.paths.archive_dir(v.id), &sha, ArchiveKind::Json, bytes).unwrap();
    let mut session = begin_rebuild(&v.paths, v.id).unwrap();
    let result = insert_rebuilt_json(&mut session, &sha).unwrap();
    assert_eq!(result, JsonImportResult::NotActivity);
    let counts = commit_rebuild(session).unwrap();
    assert_eq!((counts.not_activity, counts.json_stored), (1, 0));
    let rebuilt = db::open_app(&v.paths.database(v.id)).unwrap();
    assert!(dump(&rebuilt, "files")[0].contains("not_activity"));
}

#[test]
fn an_intact_archived_json_file_that_does_not_parse_is_counted_damaged() {
    let v = vault();
    let bytes = b"{\"sleepStartTimestampGMT\": ";
    let sha = sha256_hex(bytes);
    write_archive_kind(&v.paths.archive_dir(v.id), &sha, ArchiveKind::Json, bytes).unwrap();
    let mut session = begin_rebuild(&v.paths, v.id).unwrap();
    let result = insert_rebuilt_json(&mut session, &sha).unwrap();
    assert_eq!(
        result,
        JsonImportResult::Damaged {
            reason: MALFORMED_REASON.into()
        }
    );
    let counts = commit_rebuild(session).unwrap();
    assert_eq!((counts.damaged, counts.json_stored), (1, 0));
    let rebuilt = db::open_app(&v.paths.database(v.id)).unwrap();
    assert!(dump(&rebuilt, "files")[0].contains("damaged"));
}
