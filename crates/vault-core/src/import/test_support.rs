//! Synthetic test data for the import tests. Values are made up; no real activity data.

use std::path::PathBuf;

use rusqlite::Connection;
use tempfile::TempDir;

use crate::domain::{Lap, MultisportKind, ParsedActivity, Streams};

/// A temporary profile: its folder (kept alive by the guard), open database and archive folder.
pub(crate) struct TestProfile {
    pub _dir: TempDir,
    pub conn: Connection,
    pub archive_dir: PathBuf,
}

/// Creates a new profile database and an archive folder path in a temporary folder.
pub(crate) fn test_profile() -> TestProfile {
    let dir = tempfile::tempdir().unwrap();
    let conn = crate::db::open_app(&dir.path().join("activities.db")).unwrap();
    let archive_dir = dir.path().join("archive");
    TestProfile {
        _dir: dir,
        conn,
        archive_dir,
    }
}

/// An outdoor run with two laps and four samples.
///
/// Sample 2 has a latitude but no longitude, and must not count towards the route bounds.
pub(crate) fn outdoor_run(device_serial: u32, time_created: i64) -> ParsedActivity {
    ParsedActivity {
        device_serial,
        device_product: Some("fenix3_hr".into()),
        time_created,
        session_index: 0,
        multisport: None,
        sport: "running".into(),
        sub_sport: Some("trail".into()),
        start_time_utc: time_created + 5,
        utc_offset_s: 3600,
        offset_estimated: false,
        distance: Some(1234.5),
        elapsed_time: Some(600.25),
        moving_time: Some(580.5),
        timer_time: Some(590.0),
        ascent: Some(12.5),
        descent: Some(11.25),
        min_altitude: Some(80.5),
        max_altitude: Some(81.5),
        avg_heart_rate: Some(141),
        max_heart_rate: Some(172),
        calories: Some(321),
        avg_speed: Some(2.05),
        max_speed: Some(3.75),
        avg_cadence: Some(170),
        max_cadence: Some(184),
        steps: Some(1650),
        avg_power: None,
        max_power: None,
        aerobic_training_effect: Some(3.1),
        anaerobic_training_effect: Some(0.4),
        hr_zones: None,
        best_efforts: Vec::new(),
        pool_length: None,
        num_lengths: None,
        laps: vec![lap(time_created + 5, 600.5), lap(time_created + 305, 634.0)],
        streams: Streams {
            time: vec![0.0, 1.0, 2.0, 3.0],
            distance: vec![Some(0.0), Some(2.5), Some(5.0), Some(7.5)],
            lat: vec![Some(10.25), Some(10.5), Some(80.0), Some(10.125)],
            lon: vec![Some(-3.5), Some(-3.25), None, Some(-3.75)],
            altitude: vec![Some(80.5), None, Some(81.0), Some(81.5)],
            heart_rate: vec![Some(120.0), Some(121.0), Some(122.0), Some(123.0)],
            speed: vec![Some(2.5); 4],
            cadence: vec![None; 4],
            temperature: vec![Some(-1.5); 4],
        },
    }
}

/// An indoor activity: heart rate only, no positions, no distance, no laps.
pub(crate) fn indoor_yoga(device_serial: u32, time_created: i64) -> ParsedActivity {
    ParsedActivity {
        device_serial,
        device_product: None,
        time_created,
        session_index: 0,
        multisport: None,
        sport: "yoga".into(),
        sub_sport: None,
        start_time_utc: time_created,
        utc_offset_s: 0,
        offset_estimated: true,
        distance: None,
        elapsed_time: Some(900.0),
        moving_time: None,
        timer_time: None,
        ascent: None,
        descent: None,
        min_altitude: None,
        max_altitude: None,
        avg_heart_rate: Some(90),
        max_heart_rate: Some(110),
        calories: Some(80),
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
        laps: Vec::new(),
        streams: Streams {
            time: vec![0.0, 1.0],
            distance: vec![None; 2],
            lat: vec![None; 2],
            lon: vec![None; 2],
            altitude: vec![None; 2],
            heart_rate: vec![Some(90.0), Some(91.0)],
            speed: vec![None; 2],
            cadence: vec![None; 2],
            temperature: vec![None; 2],
        },
    }
}

/// The five legs of a synthetic triathlon file (open-water swim, transition, cycling,
/// transition, running), in leg order. Every leg shares the file's serial, product,
/// `time_created` and kind; each has its own sport, start, distance, laps and samples.
pub(crate) fn triathlon(device_serial: u32, time_created: i64) -> Vec<ParsedActivity> {
    let legs = [
        ("open_water", 0, Some(750.0), 1),
        ("transition", 900, None, 0),
        ("cycling", 1_000, Some(20_000.0), 2),
        ("transition", 3_400, None, 0),
        ("running", 3_500, Some(5_000.0), 2),
    ];
    legs.into_iter()
        .zip(0..)
        .map(|((sport, offset, distance, laps), index)| {
            let start = time_created + offset;
            let mut leg = outdoor_run(device_serial, time_created);
            leg.session_index = index;
            leg.multisport = Some(MultisportKind::Triathlon);
            leg.sport = sport.into();
            leg.sub_sport = None;
            leg.start_time_utc = start;
            leg.distance = distance;
            leg.laps = (0..laps).map(|n| lap(start + n * 300, 100.0)).collect();
            leg
        })
        .collect()
}

fn lap(start_time_utc: i64, distance: f64) -> Lap {
    Lap {
        start_time_utc,
        elapsed_time: Some(300.5),
        moving_time: Some(290.25),
        timer_time: Some(295.0),
        distance: Some(distance),
        avg_speed: Some(2.0),
        max_speed: Some(3.5),
        avg_gap: Some(2.1),
        avg_heart_rate: Some(140),
        max_heart_rate: Some(170),
        ascent: Some(6.5),
        descent: Some(5.5),
        calories: Some(160),
        avg_power: None,
        avg_cadence: Some(170),
    }
}
