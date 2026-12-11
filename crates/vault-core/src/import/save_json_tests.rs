use super::*;
use crate::archive::{ArchiveKind, archive_path_kind, seen_status, sha256_hex};
use crate::import::garmin_json::test_support::{dump, fixture};
use crate::import::test_support::test_profile;

const SLEEP: &str = "DI-Connect-Wellness/2024-02-01_2024-03-02_1000001_sleepData.json";

fn save(
    profile: &mut crate::import::test_support::TestProfile,
    name: &str,
    bytes: &[u8],
) -> Result<JsonImportResult> {
    let sha = sha256_hex(bytes);
    let source = SourceFile {
        sha256: &sha,
        source_name: name,
        bytes,
    };
    save_json(&mut profile.conn, &profile.archive_dir, &source)
}

fn imported() -> JsonImportResult {
    JsonImportResult::Saved {
        outcome: SaveOutcome::Imported,
    }
}

#[test]
fn a_supported_file_is_archived_as_json_then_stored_once() {
    let mut p = test_profile();
    let bytes = fixture(SLEEP);
    let sha = sha256_hex(&bytes);
    assert_eq!(save(&mut p, "sleepData.json", &bytes).unwrap(), imported());
    let archived = archive_path_kind(&p.archive_dir, &sha, ArchiveKind::Json).unwrap();
    assert_eq!(std::fs::read(archived).unwrap(), bytes);
    assert!(
        !archive_path_kind(&p.archive_dir, &sha, ArchiveKind::Fit)
            .unwrap()
            .exists()
    );
    assert_eq!(
        seen_status(&p.conn, &sha).unwrap(),
        Some(FileStatus::Imported)
    );
    let name: String = p
        .conn
        .query_row("SELECT source_name FROM files", [], |r| r.get(0))
        .unwrap();
    assert_eq!(name, "sleepData.json");
    assert_eq!(dump(&p.conn, "sleep_nights").len(), 2);
    let again = save(&mut p, "sleepData.json", &bytes).unwrap();
    assert_eq!(
        again,
        JsonImportResult::Saved {
            outcome: SaveOutcome::DuplicateFile
        }
    );
    assert_eq!(dump(&p.conn, "sleep_nights").len(), 2);
}

#[test]
fn malformed_json_is_recorded_damaged_and_never_archived() {
    let mut p = test_profile();
    let bytes = b"[{\"calendarDate\": ".to_vec();
    let result = save(&mut p, "sleepData.json", &bytes).unwrap();
    assert!(
        matches!(result, JsonImportResult::Damaged { .. }),
        "{result:?}"
    );
    let sha = sha256_hex(&bytes);
    assert_eq!(
        seen_status(&p.conn, &sha).unwrap(),
        Some(FileStatus::Damaged)
    );
    assert!(!p.archive_dir.exists());
}

#[test]
fn an_empty_or_unknown_file_is_recorded_not_activity_and_never_archived() {
    let mut p = test_profile();
    for bytes in [b"[]".to_vec(), b"{\"something\": 1}".to_vec()] {
        let result = save(&mut p, "gear.json", &bytes).unwrap();
        assert_eq!(result, JsonImportResult::NotActivity);
        let sha = sha256_hex(&bytes);
        assert_eq!(
            seen_status(&p.conn, &sha).unwrap(),
            Some(FileStatus::NotActivity)
        );
    }
    assert!(!p.archive_dir.exists());
}

#[test]
fn changed_bytes_are_refused_and_nothing_is_written() {
    let mut p = test_profile();
    let bytes = fixture(SLEEP);
    let source = SourceFile {
        sha256: &sha256_hex(b"other"),
        source_name: "sleepData.json",
        bytes: &bytes,
    };
    let err = save_json(&mut p.conn, &p.archive_dir, &source).unwrap_err();
    assert_eq!(err.kind(), "invalid_input");
    assert!(!p.archive_dir.exists());
    assert!(dump(&p.conn, "files").is_empty());
}

#[test]
fn a_failed_store_rolls_back_but_keeps_the_verified_archive_copy() {
    let mut p = test_profile();
    p.conn
        .execute_batch("CREATE TRIGGER no_sleep BEFORE INSERT ON sleep_nights BEGIN SELECT RAISE(ABORT, 'no'); END;")
        .unwrap();
    let bytes = fixture(SLEEP);
    let err = save(&mut p, "sleepData.json", &bytes).unwrap_err();
    assert_eq!(err.kind(), "sqlite");
    assert!(dump(&p.conn, "files").is_empty());
    let archived =
        archive_path_kind(&p.archive_dir, &sha256_hex(&bytes), ArchiveKind::Json).unwrap();
    assert!(archived.exists());
}
