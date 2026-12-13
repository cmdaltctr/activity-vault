//! Saving the legs of a multisport file (task 3.3, design D3, D5).

use rusqlite::Connection;

use super::tests::{archive_files, archived, count, row_counts};
use super::*;
use crate::archive::{read_archived, seen_status, sha256_hex};
use crate::import::test_support::{TestProfile, indoor_yoga, outdoor_run, test_profile, triathlon};

const T0: i64 = 1_700_000_000;

/// Saves `legs` as the activities of a file holding `bytes`.
fn save_legs(p: &mut TestProfile, bytes: &[u8], legs: &[ParsedActivity]) -> Result<SaveOutcome> {
    let sha = sha256_hex(bytes);
    let source = SourceFile {
        sha256: &sha,
        source_name: "TRI.FIT",
        bytes,
    };
    save_activity(&mut p.conn, &p.archive_dir, &source, legs)
}

/// `(session_index, multisport, sport, start_time_utc, distance, lap count)` per stored
/// activity, in id order.
type LegRow = (i64, Option<String>, String, i64, Option<f64>, i64);

fn stored_legs(conn: &Connection) -> Vec<LegRow> {
    let mut stmt = conn
        .prepare(
            "SELECT a.session_index, a.multisport, a.sport, a.start_time_utc, a.distance, \
             (SELECT count(*) FROM laps l WHERE l.activity_id = a.id) \
             FROM activities a ORDER BY a.id",
        )
        .unwrap();
    stmt.query_map([], |r| {
        Ok((
            r.get(0)?,
            r.get(1)?,
            r.get(2)?,
            r.get(3)?,
            r.get(4)?,
            r.get(5)?,
        ))
    })
    .unwrap()
    .map(|row| row.unwrap())
    .collect()
}

#[test]
fn five_legs_are_stored_with_one_files_row() {
    let mut p = test_profile();
    let legs = triathlon(7, T0);
    let bytes = b"triathlon file";
    assert_eq!(
        save_legs(&mut p, bytes, &legs).unwrap(),
        SaveOutcome::Imported
    );
    assert_eq!(row_counts(&p.conn), [1, 1, 5, 5, 5]);
    assert!(archived(&p, bytes));
    let tri = Some("triathlon".to_owned());
    let expected: Vec<LegRow> = legs
        .iter()
        .map(|leg| {
            let laps = i64::try_from(leg.laps.len()).unwrap();
            let index = i64::from(leg.session_index);
            let sport = leg.sport.clone();
            (
                index,
                tri.clone(),
                sport,
                leg.start_time_utc,
                leg.distance,
                laps,
            )
        })
        .collect();
    assert_eq!(stored_legs(&p.conn), expected);
    // Every leg points at the one file and shares its duplicate key.
    let shared: (i64, i64, i64) = p
        .conn
        .query_row(
            "SELECT count(DISTINCT file_sha256), count(DISTINCT device_serial), \
             count(DISTINCT time_created) FROM activities WHERE file_sha256 = ?1",
            [sha256_hex(bytes)],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap();
    assert_eq!(shared, (1, 1, 1));
}

#[test]
fn a_single_session_file_is_stored_as_leg_zero_with_no_kind() {
    let mut p = test_profile();
    save_legs(&mut p, b"one run", &[outdoor_run(1, T0)]).unwrap();
    let rows = stored_legs(&p.conn);
    assert_eq!(rows.len(), 1);
    assert_eq!((rows[0].0, rows[0].1.as_deref()), (0, None));
}

#[test]
fn two_legs_with_a_kind_are_stored() {
    let mut p = test_profile();
    let mut legs = triathlon(7, T0);
    legs.truncate(2);
    for leg in &mut legs {
        leg.multisport = Some(MultisportKind::Multisport);
    }
    assert_eq!(
        save_legs(&mut p, b"swim and run", &legs).unwrap(),
        SaveOutcome::Imported
    );
    let kinds: Vec<_> = stored_legs(&p.conn).into_iter().map(|row| row.1).collect();
    assert_eq!(
        kinds,
        [Some("multisport".to_owned()), Some("multisport".to_owned())]
    );
}

#[test]
fn legs_that_start_at_the_same_second_are_stored() {
    let mut p = test_profile();
    let mut legs = triathlon(7, T0);
    legs[2].start_time_utc = legs[1].start_time_utc;
    assert_eq!(
        save_legs(&mut p, b"equal starts", &legs).unwrap(),
        SaveOutcome::Imported
    );
    assert_eq!(stored_legs(&p.conn).len(), 5);
}

/// Each way a file's legs can fail the checks of design D5.
fn refused_cases() -> Vec<(&'static str, Vec<ParsedActivity>)> {
    let change = |f: fn(&mut Vec<ParsedActivity>)| {
        let mut legs = triathlon(7, T0);
        f(&mut legs);
        legs
    };
    let mut single = outdoor_run(7, T0);
    single.multisport = Some(MultisportKind::Triathlon);
    vec![
        ("no legs", Vec::new()),
        (
            "indices start at 1",
            change(|l| l.iter_mut().for_each(|g| g.session_index += 1)),
        ),
        ("indices swapped", change(|l| l.swap(1, 2))),
        ("an index repeated", change(|l| l[4].session_index = 3)),
        (
            "a leg left out",
            change(|l| {
                l.remove(2);
            }),
        ),
        ("serial differs", change(|l| l[3].device_serial = 8)),
        ("product differs", change(|l| l[1].device_product = None)),
        ("time_created differs", change(|l| l[4].time_created += 1)),
        (
            "kind differs",
            change(|l| l[2].multisport = Some(MultisportKind::Duathlon)),
        ),
        ("kind missing on one", change(|l| l[0].multisport = None)),
        (
            "kind missing on all",
            change(|l| l.iter_mut().for_each(|g| g.multisport = None)),
        ),
        ("kind on a single leg", vec![single]),
        (
            "a leg starts before the one before it",
            change(|l| l[3].start_time_utc = l[2].start_time_utc - 1),
        ),
        (
            "one leg's streams differ",
            change(|l| {
                l[2].streams.heart_rate.pop();
            }),
        ),
    ]
}

#[test]
fn legs_that_do_not_belong_together_are_refused_before_the_archive_copy() {
    for (case, legs) in refused_cases() {
        let mut p = test_profile();
        let err = save_legs(&mut p, b"refused", &legs).unwrap_err();
        assert_eq!(err.kind(), "invalid_input", "{case}: {err}");
        assert_eq!(row_counts(&p.conn), [0; 5], "{case}");
        assert_eq!(archive_files(&p.archive_dir), 0, "{case}");
    }
}

#[test]
fn a_failing_third_leg_rolls_back_every_leg_and_keeps_the_archive_copy() {
    let mut p = test_profile();
    let mut legs = triathlon(7, T0);
    legs[2].sport = String::new(); // the schema CHECK refuses an empty sport
    let bytes = b"triathlon with a bad leg";
    let err = save_legs(&mut p, bytes, &legs).unwrap_err();
    assert_eq!(err.kind(), "sqlite", "{err}");
    assert_eq!(row_counts(&p.conn), [0; 5]);
    assert_eq!(
        read_archived(&p.archive_dir, &sha256_hex(bytes)).unwrap(),
        bytes
    );
    // A later import of the same file stores every leg.
    assert_eq!(
        save_legs(&mut p, bytes, &triathlon(7, T0)).unwrap(),
        SaveOutcome::Imported
    );
    assert_eq!(count(&p.conn, "activities"), 5);
}

#[test]
fn the_same_multisport_file_twice_is_one_duplicate_file() {
    let mut p = test_profile();
    save_legs(&mut p, b"tri", &triathlon(7, T0)).unwrap();
    let before = row_counts(&p.conn);
    assert_eq!(
        save_legs(&mut p, b"tri", &triathlon(7, T0)).unwrap(),
        SaveOutcome::DuplicateFile
    );
    assert_eq!(row_counts(&p.conn), before);
    assert_eq!(archive_files(&p.archive_dir), 1);
}

#[test]
fn the_same_recording_from_another_source_is_a_duplicate_activity_whatever_its_legs() {
    let mut p = test_profile();
    save_legs(&mut p, b"from the watch", &triathlon(7, T0)).unwrap();
    // A Garmin Connect copy of the race, even one that decodes to fewer legs.
    let mut fewer = triathlon(7, T0);
    fewer.truncate(3);
    for (bytes, legs) in [
        (b"export one".as_slice(), triathlon(7, T0)),
        (b"export two".as_slice(), fewer),
        (b"export three".as_slice(), vec![indoor_yoga(7, T0)]),
    ] {
        assert_eq!(
            save_legs(&mut p, bytes, &legs).unwrap(),
            SaveOutcome::DuplicateActivity
        );
        assert_eq!(
            seen_status(&p.conn, &sha256_hex(bytes)).unwrap(),
            Some(FileStatus::DuplicateActivity)
        );
        assert!(!archived(&p, bytes));
    }
    assert_eq!(count(&p.conn, "activities"), 5);
    assert_eq!(archive_files(&p.archive_dir), 1);
}
