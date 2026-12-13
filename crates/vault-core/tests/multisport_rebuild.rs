//! Import, then rebuild, a synthetic triathlon file (task 3.7, ADR-028, design D5): the
//! rebuild gives the same activities, in the same order, as the import.

use rusqlite::Connection;
use vault_core::Uuid;
use vault_core::archive::sha256_hex;
use vault_core::db::open_app;
use vault_core::domain::{Lap, MultisportKind, ParsedActivity, Streams};
use vault_core::import::rebuild::{begin_rebuild, commit_rebuild, insert_rebuilt};
use vault_core::import::save::{SaveOutcome, SourceFile, save_activity};
use vault_core::paths::VaultPaths;

const T0: i64 = 1_700_000_000;

/// Leg `index`, with `3 + index` heart-rate-only samples and `laps` laps. Values are made up.
fn leg(index: u32, sport: &str, offset: i64, distance: Option<f64>, laps: i64) -> ParsedActivity {
    let start = T0 + offset;
    let samples = 3 + usize::try_from(index).unwrap_or_default();
    ParsedActivity {
        device_serial: 1001,
        device_product: Some("fenix3_hr".into()),
        time_created: T0,
        session_index: index,
        multisport: Some(MultisportKind::Triathlon),
        sport: sport.into(),
        sub_sport: None,
        start_time_utc: start,
        utc_offset_s: 3600,
        offset_estimated: false,
        distance,
        elapsed_time: Some(600.0 + f64::from(index)),
        moving_time: Some(590.0 + f64::from(index)),
        timer_time: Some(595.0),
        ascent: None,
        descent: None,
        min_altitude: None,
        max_altitude: None,
        avg_heart_rate: Some(140),
        max_heart_rate: Some(170),
        calories: Some(100 + index),
        avg_speed: None,
        max_speed: None,
        avg_cadence: None,
        max_cadence: None,
        steps: None,
        avg_power: None,
        max_power: None,
        aerobic_training_effect: None,
        anaerobic_training_effect: None,
        hr_zones: None,
        best_efforts: Vec::new(),
        pool_length: None,
        num_lengths: None,
        laps: (0..laps).map(|n| lap(start + n * 300)).collect(),
        streams: Streams {
            time: (0..samples).map(|i| i as f64).collect(),
            distance: vec![None; samples],
            lat: vec![None; samples],
            lon: vec![None; samples],
            altitude: vec![None; samples],
            heart_rate: vec![Some(130.0); samples],
            speed: vec![None; samples],
            cadence: vec![None; samples],
            temperature: vec![None; samples],
        },
    }
}

fn lap(start_time_utc: i64) -> Lap {
    Lap {
        start_time_utc,
        elapsed_time: Some(300.0),
        moving_time: Some(295.0),
        timer_time: Some(295.0),
        distance: Some(100.0),
        avg_speed: None,
        max_speed: None,
        avg_gap: None,
        avg_heart_rate: Some(140),
        max_heart_rate: Some(160),
        ascent: None,
        descent: None,
        calories: Some(20),
        avg_power: None,
        avg_cadence: None,
    }
}

fn triathlon() -> Vec<ParsedActivity> {
    vec![
        leg(0, "open_water", 0, Some(750.0), 1),
        leg(1, "transition", 900, None, 0),
        leg(2, "cycling", 1_000, Some(20_000.0), 3),
        leg(3, "transition", 3_400, None, 0),
        leg(4, "running", 3_500, Some(5_000.0), 2),
    ]
}

/// `(session_index, multisport, sport, start, distance, elapsed, moving, calories, laps,
/// samples)` of every stored activity, in list order.
type Row = (
    i64,
    Option<String>,
    String,
    i64,
    Option<f64>,
    f64,
    f64,
    i64,
    i64,
    i64,
);

fn activities(conn: &Connection) -> rusqlite::Result<Vec<Row>> {
    let mut stmt = conn.prepare(
        "SELECT a.session_index, a.multisport, a.sport, a.start_time_utc, a.distance, \
         a.elapsed_time, a.moving_time, a.calories, \
         (SELECT count(*) FROM laps l WHERE l.activity_id = a.id), s.sample_count \
         FROM activities a JOIN streams s ON s.activity_id = a.id \
         ORDER BY a.start_time_utc, a.session_index",
    )?;
    stmt.query_map([], |r| {
        Ok((
            r.get(0)?,
            r.get(1)?,
            r.get(2)?,
            r.get(3)?,
            r.get(4)?,
            r.get(5)?,
            r.get(6)?,
            r.get(7)?,
            r.get(8)?,
            r.get(9)?,
        ))
    })?
    .collect()
}

#[test]
fn a_rebuilt_triathlon_has_the_same_legs_in_the_same_order_as_the_import() {
    let home = tempfile::tempdir().unwrap();
    let paths = VaultPaths::new(home.path());
    let id = Uuid::new_v4();
    std::fs::create_dir_all(paths.profile_dir(id)).unwrap();
    let bytes = b"synthetic triathlon file";
    let sha = sha256_hex(bytes);
    let legs = triathlon();

    let mut live = open_app(&paths.database(id)).unwrap();
    let source = SourceFile {
        sha256: &sha,
        source_name: "TRI.FIT",
        bytes,
    };
    let outcome = save_activity(&mut live, &paths.archive_dir(id), &source, &legs).unwrap();
    assert_eq!(outcome, SaveOutcome::Imported);
    let imported = activities(&live).unwrap();
    drop(live);

    let sports: Vec<&str> = imported.iter().map(|row| row.2.as_str()).collect();
    assert_eq!(
        sports,
        [
            "open_water",
            "transition",
            "cycling",
            "transition",
            "running"
        ]
    );
    let laps_and_samples: Vec<(i64, i64)> = imported.iter().map(|r| (r.8, r.9)).collect();
    assert_eq!(laps_and_samples, [(1, 3), (0, 4), (3, 5), (0, 6), (2, 7)]);

    let mut session = begin_rebuild(&paths, id).unwrap();
    assert_eq!(session.read_file(&sha).unwrap(), bytes);
    let outcome = insert_rebuilt(&mut session, &sha, &legs).unwrap();
    assert_eq!(outcome, SaveOutcome::Imported);
    let counts = commit_rebuild(session).unwrap();
    assert_eq!(
        (
            counts.files_read,
            counts.activity_files_stored,
            counts.activities_stored
        ),
        (1, 1, 5)
    );

    let rebuilt = open_app(&paths.database(id)).unwrap();
    assert_eq!(activities(&rebuilt).unwrap(), imported);
}
