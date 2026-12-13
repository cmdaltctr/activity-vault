//! Rebuilding multisport files (task 3.5, design D5): legs, counts and the duplicate rule.

use super::tests::{count, files, no_db_files, staging, stored, vault};
use super::*;
use crate::archive::{seen_status, sha256_hex, write_archive};
use crate::import::test_support::{outdoor_run, triathlon};

const T0: i64 = 1_700_000_000;

/// The sum of the rows that count files; with the leg count, what the result screen shows.
fn file_rows(c: &RebuildCounts) -> u32 {
    c.activity_files_stored
        + c.monitoring_stored
        + c.json_stored
        + c.duplicates_skipped
        + c.damaged
        + c.not_activity
}

#[test]
fn a_triathlon_rebuilds_to_five_activities_from_one_activity_file() {
    let v = vault();
    let (live, parsed_by_sha) = v.import(&[
        (b"tri".as_slice(), triathlon(7, T0)),
        (b"run".as_slice(), vec![outdoor_run(8, T0)]),
    ]);
    let before = stored(&live);
    drop(live);
    for bytes in [b"broken".as_slice(), b"settings"] {
        write_archive(&v.archive_dir(), &sha256_hex(bytes), bytes).unwrap();
    }

    let mut session = begin_rebuild(&v.paths, v.id).unwrap();
    for sha in session.hashes().to_vec() {
        if let Some(legs) = parsed_by_sha.get(&sha) {
            assert_eq!(
                insert_rebuilt(&mut session, &sha, legs).unwrap(),
                SaveOutcome::Imported
            );
        } else if sha == sha256_hex(b"broken") {
            record_rebuilt_skipped(&mut session, &sha, FileStatus::Damaged).unwrap();
        } else {
            record_rebuilt_skipped(&mut session, &sha, FileStatus::NotActivity).unwrap();
        }
    }
    let counts = commit_rebuild(session).unwrap();

    assert_eq!(
        counts,
        RebuildCounts {
            files_read: 4,
            activity_files_stored: 2,
            activities_stored: 6,
            damaged: 1,
            not_activity: 1,
            ..RebuildCounts::default()
        }
    );
    assert_eq!(file_rows(&counts), counts.files_read);
    let after = v.open_live();
    assert_eq!(stored(&after), before);
    assert_eq!(count(&after, "activities"), 6);
}

#[test]
fn a_duplicate_multisport_file_is_skipped_whole() {
    let v = vault();
    write_archive(&v.archive_dir(), &sha256_hex(b"first"), b"first").unwrap();
    write_archive(&v.archive_dir(), &sha256_hex(b"second"), b"second").unwrap();
    let mut session = begin_rebuild(&v.paths, v.id).unwrap();
    let [a, b] = [session.hashes()[0].clone(), session.hashes()[1].clone()];

    // The second copy decodes to fewer legs: it is still the same recording.
    let mut fewer = triathlon(7, T0);
    fewer.truncate(2);
    assert_eq!(
        insert_rebuilt(&mut session, &a, &triathlon(7, T0)).unwrap(),
        SaveOutcome::Imported
    );
    assert_eq!(
        insert_rebuilt(&mut session, &b, &fewer).unwrap(),
        SaveOutcome::DuplicateActivity
    );
    assert_eq!(
        seen_status(&session.conn, &b).unwrap(),
        Some(FileStatus::DuplicateActivity)
    );
    let counts = commit_rebuild(session).unwrap();
    assert_eq!(
        counts,
        RebuildCounts {
            files_read: 2,
            activity_files_stored: 1,
            activities_stored: 5,
            duplicates_skipped: 1,
            ..RebuildCounts::default()
        }
    );
    assert_eq!(file_rows(&counts), counts.files_read);
    assert_eq!(count(&v.open_live(), "activities"), 5);
}

#[test]
fn a_failed_leg_stores_no_leg_and_abort_keeps_the_old_database() {
    let v = vault();
    let (live, parsed_by_sha) = v.import(&[(b"tri".as_slice(), triathlon(7, T0))]);
    drop(live);
    let old_bytes = std::fs::read(v.live()).unwrap();

    let mut session = begin_rebuild(&v.paths, v.id).unwrap();
    let sha = sha256_hex(b"tri");
    let mut bad = parsed_by_sha[&sha].clone();
    bad[2].sport = String::new(); // breaks CHECK (sport <> '')
    let err = insert_rebuilt(&mut session, &sha, &bad).unwrap_err();
    assert!(matches!(err, Error::Sqlite(_)), "{err:?}");

    for table in ["files", "devices", "activities", "laps", "streams"] {
        assert_eq!(count(&session.conn, table), 0, "{table}");
    }
    assert_eq!(session.counts(), RebuildCounts::default());
    abort_rebuild(session).unwrap();

    assert!(no_db_files(&staging(&v)));
    assert_eq!(std::fs::read(v.live()).unwrap(), old_bytes);
    assert_eq!(count(&v.open_live(), "activities"), 5);
}

#[test]
fn legs_that_do_not_belong_together_are_refused_and_the_file_stays_waiting() {
    let v = vault();
    write_archive(&v.archive_dir(), &sha256_hex(b"tri"), b"tri").unwrap();
    let mut session = begin_rebuild(&v.paths, v.id).unwrap();
    let sha = sha256_hex(b"tri");
    let mut bad = triathlon(7, T0);
    bad[3].session_index = 1;
    for legs in [Vec::new(), bad] {
        let err = insert_rebuilt(&mut session, &sha, &legs).unwrap_err();
        assert!(matches!(err, Error::InvalidInput(_)), "{err:?}");
    }
    assert!(files(&session.conn).is_empty());
    assert_eq!(session.counts(), RebuildCounts::default());
    // The file is still waiting, so a correct decode can store it.
    insert_rebuilt(&mut session, &sha, &triathlon(7, T0)).unwrap();
    let counts = commit_rebuild(session).unwrap();
    assert_eq!(
        (counts.activity_files_stored, counts.activities_stored),
        (1, 5)
    );
}
