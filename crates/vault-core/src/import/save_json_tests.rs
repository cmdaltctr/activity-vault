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

/// A night whose date is an epoch number far past year 9999, beside a good night.
const FAR_DATE_NIGHT: &str = r#"{"calendarDate": 300000000000000000, "deepSleepSeconds": 60}"#;
const GOOD_NIGHT: &str = r#"{"calendarDate": "2024-03-02", "deepSleepSeconds": 60}"#;

#[test]
fn an_unstorable_date_skips_that_record_and_never_fails_the_insert() {
    let mut p = test_profile();
    let only_bad = format!("[{FAR_DATE_NIGHT}]").into_bytes();
    let result = save(&mut p, "sleepData.json", &only_bad).unwrap();
    assert_eq!(result, JsonImportResult::NotActivity);
    assert!(!p.archive_dir.exists());

    let mixed = format!("[{FAR_DATE_NIGHT}, {GOOD_NIGHT}]").into_bytes();
    assert_eq!(save(&mut p, "sleepData.json", &mixed).unwrap(), imported());
    let nights = dump(&p.conn, "sleep_nights");
    assert_eq!(nights.len(), 1);
    assert!(nights[0].starts_with("2024-03-02|"), "{nights:?}");
}

#[test]
fn an_orphaned_archive_copy_with_an_unstorable_date_does_not_block_a_rebuild() {
    use crate::import::rebuild::{begin_rebuild, commit_rebuild, insert_rebuilt_json};
    use crate::paths::VaultPaths;

    let home = tempfile::tempdir().unwrap();
    let paths = VaultPaths::new(home.path());
    let id = crate::Uuid::new_v4();
    std::fs::create_dir_all(paths.profile_dir(id)).unwrap();
    // An earlier import archived these files and then failed the insert, so no `files` row
    // names them: the rebuild finds them in the archive folder.
    let only_bad = format!("[{FAR_DATE_NIGHT}]").into_bytes();
    let mixed = format!("[{FAR_DATE_NIGHT}, {GOOD_NIGHT}]").into_bytes();
    for bytes in [&only_bad, &mixed] {
        let sha = sha256_hex(bytes);
        crate::archive::write_archive_kind(&paths.archive_dir(id), &sha, ArchiveKind::Json, bytes)
            .unwrap();
    }
    let mut session = begin_rebuild(&paths, id).unwrap();
    let result = insert_rebuilt_json(&mut session, &sha256_hex(&only_bad)).unwrap();
    assert_eq!(result, JsonImportResult::NotActivity);
    let result = insert_rebuilt_json(&mut session, &sha256_hex(&mixed)).unwrap();
    assert_eq!(result, imported());
    let counts = commit_rebuild(session).unwrap();
    assert_eq!((counts.not_activity, counts.json_stored), (1, 1));
    let rebuilt = crate::db::open_app(&paths.database(id)).unwrap();
    assert_eq!(dump(&rebuilt, "sleep_nights").len(), 1);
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
