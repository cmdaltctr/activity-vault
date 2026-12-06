//! Synthetic test data for the import tests. Values are made up; no real activity data.

use std::path::PathBuf;

use rusqlite::Connection;
use tempfile::TempDir;

use crate::domain::{Lap, ParsedActivity, Streams};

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
        sport: "running".into(),
        sub_sport: Some("trail".into()),
        start_time_utc: time_created + 5,
        utc_offset_s: 3600,
        offset_estimated: false,
        distance: Some(1234.5),
        elapsed_time: Some(600.25),
        moving_time: Some(580.5),
        ascent: Some(12.5),
        descent: Some(11.25),
        avg_heart_rate: Some(141),
        max_heart_rate: Some(172),
        calories: Some(321),
        avg_speed: Some(2.05),
        max_speed: Some(3.75),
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
        sport: "yoga".into(),
        sub_sport: None,
        start_time_utc: time_created,
        utc_offset_s: 0,
        offset_estimated: true,
        distance: None,
        elapsed_time: Some(900.0),
        moving_time: None,
        ascent: None,
        descent: None,
        avg_heart_rate: Some(90),
        max_heart_rate: Some(110),
        calories: Some(80),
        avg_speed: None,
        max_speed: None,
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

fn lap(start_time_utc: i64, distance: f64) -> Lap {
    Lap {
        start_time_utc,
        elapsed_time: Some(300.5),
        moving_time: Some(290.25),
        distance: Some(distance),
        avg_speed: Some(2.0),
        max_speed: Some(3.5),
        avg_heart_rate: Some(140),
        max_heart_rate: Some(170),
        ascent: Some(6.5),
        descent: Some(5.5),
        calories: Some(160),
    }
}
