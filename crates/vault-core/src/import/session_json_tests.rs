//! JSON files in an import session (ADR-017).

use std::fs;

use super::*;
use crate::archive::{ArchiveKind, archive_path_kind};
use crate::import::garmin_json::JsonImportResult;
use crate::import::garmin_json::test_support::{dump, fixture};
use crate::import::test_support::{outdoor_run, test_profile};

const SLEEP: &str = "DI-Connect-Wellness/2024-02-01_2024-03-02_1000001_sleepData.json";

/// A folder with one FIT-named file and one JSON file, planned as a session.
fn mixed_session(conn: &Connection) -> (tempfile::TempDir, ImportSession) {
    let dir = tempfile::tempdir().unwrap();
    let fit = dir.path().join("A.FIT");
    let json = dir.path().join("sleepData.json");
    fs::write(&fit, b"fit bytes").unwrap();
    fs::write(&json, fixture(SLEEP)).unwrap();
    let candidates = vec![
        Candidate {
            size: fs::metadata(&fit).unwrap().len(),
            path: fit,
            source_name: "A.FIT".into(),
            kind: ArchiveKind::Fit,
        },
        Candidate {
            size: fs::metadata(&json).unwrap().len(),
            path: json,
            source_name: "sleepData.json".into(),
            kind: ArchiveKind::Json,
        },
    ];
    let hashed = hash_files(candidates, None, |_| {}).unwrap();
    (dir, ImportSession::plan(hashed, conn).unwrap())
}

#[test]
fn the_plan_tells_the_ui_each_file_kind() {
    let p = test_profile();
    let (_dir, session) = mixed_session(&p.conn);
    let kinds: Vec<_> = session.summary().new_files.iter().map(|f| f.kind).collect();
    assert_eq!(kinds, [ArchiveKind::Fit, ArchiveKind::Json]);
}

#[test]
fn import_json_archives_and_stores_the_file_then_marks_it_done() {
    let mut p = test_profile();
    let (_dir, mut session) = mixed_session(&p.conn);
    let result = session.import_json(&mut p.conn, &p.archive_dir, 1).unwrap();
    assert_eq!(
        result,
        JsonImportResult::Saved {
            outcome: SaveOutcome::Imported
        }
    );
    let sha = sha256_hex(&fixture(SLEEP));
    assert!(
        archive_path_kind(&p.archive_dir, &sha, ArchiveKind::Json)
            .unwrap()
            .exists()
    );
    assert_eq!(dump(&p.conn, "sleep_nights").len(), 2);
    let again = session.import_json(&mut p.conn, &p.archive_dir, 1);
    assert_eq!(again.unwrap_err().kind(), "invalid_input");
}

#[test]
fn a_json_file_is_never_saved_as_fit_and_a_fit_file_never_as_json() {
    let mut p = test_profile();
    let (_dir, mut session) = mixed_session(&p.conn);
    let fit_as_json = session.import_json(&mut p.conn, &p.archive_dir, 0);
    assert_eq!(fit_as_json.unwrap_err().kind(), "invalid_input");
    let parsed = outdoor_run(3_000_000_001, 1_700_000_000);
    let json_as_fit = session.save(&mut p.conn, &p.archive_dir, 1, &[parsed]);
    assert_eq!(json_as_fit.unwrap_err().kind(), "invalid_input");
    assert!(dump(&p.conn, "files").is_empty());
    // Both files still wait for the right call.
    session.import_json(&mut p.conn, &p.archive_dir, 1).unwrap();
}

#[test]
fn a_json_file_changed_after_the_scan_is_refused_and_stays_waiting() {
    let mut p = test_profile();
    let (dir, mut session) = mixed_session(&p.conn);
    fs::write(dir.path().join("sleepData.json"), b"[]").unwrap();
    let err = session
        .import_json(&mut p.conn, &p.archive_dir, 1)
        .unwrap_err();
    assert_eq!(err.kind(), "invalid_input");
    assert!(dump(&p.conn, "files").is_empty());
    fs::write(dir.path().join("sleepData.json"), fixture(SLEEP)).unwrap();
    session.import_json(&mut p.conn, &p.archive_dir, 1).unwrap();
}
