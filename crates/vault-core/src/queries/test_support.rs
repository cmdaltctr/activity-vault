//! Test helpers: a fresh profile database and plain SQL inserts.
//!
//! The import path (`import::save`) is not used here, so query tests do not depend on it.

use rusqlite::{Connection, params};
use tempfile::TempDir;

use crate::db::{encode_streams, open_app};
use crate::domain::Streams;

/// A new, empty profile database. Keep the `TempDir` alive while the connection is used.
pub(crate) fn new_db() -> (TempDir, Connection) {
    let dir = tempfile::tempdir().unwrap();
    let conn = open_app(&dir.path().join("activities.db")).unwrap();
    (dir, conn)
}

/// The activity fields the query tests care about. Other columns get fixed values.
#[derive(Debug, Clone)]
pub(crate) struct Seed {
    pub sport: &'static str,
    pub sub_sport: Option<&'static str>,
    pub start_utc: i64,
    pub offset: i32,
    pub distance: Option<f64>,
    pub moving: Option<f64>,
    pub elapsed: Option<f64>,
    pub ascent: Option<f64>,
    pub avg_hr: Option<u8>,
}

impl Seed {
    pub(crate) fn new(sport: &'static str, start_utc: i64, offset: i32) -> Self {
        Self {
            sport,
            sub_sport: None,
            start_utc,
            offset,
            distance: Some(1000.0),
            moving: Some(600.0),
            elapsed: Some(660.0),
            ascent: Some(10.0),
            avg_hr: Some(120),
        }
    }
}

/// Inserts a device, an imported file and an activity. Returns the activity id.
/// Each call uses a new file hash and `time_created`, so the unique keys never clash.
pub(crate) fn insert(conn: &Connection, seed: &Seed) -> i64 {
    let n: i64 = conn
        .query_row("SELECT count(*) + 1 FROM files", [], |r| r.get(0))
        .unwrap();
    let sha = format!("{n:064x}");
    conn.execute(
        "INSERT OR IGNORE INTO devices (serial, product) VALUES (3, 'fenix3_hr')",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO files (sha256, source_name, size, status, seen_at) \
         VALUES (?1, 'a.fit', 10, 'imported', 0)",
        [&sha],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO activities (file_sha256, session_index, device_serial, time_created, sport, \
         sub_sport, start_time_utc, utc_offset_s, offset_estimated, distance, elapsed_time, \
         moving_time, ascent, avg_heart_rate) \
         VALUES (?1, 0, 3, ?2, ?3, ?4, ?5, ?6, 0, ?7, ?8, ?9, ?10, ?11)",
        params![
            sha,
            n,
            seed.sport,
            seed.sub_sport,
            seed.start_utc,
            seed.offset,
            seed.distance,
            seed.elapsed,
            seed.moving,
            seed.ascent,
            seed.avg_hr
        ],
    )
    .unwrap();
    conn.last_insert_rowid()
}

/// Inserts the legs of one multi-session file: one `files` row and one activity per seed,
/// `session_index` in seed order, every leg marked with `kind` (`"triathlon"` and so on).
/// Returns the leg ids in leg order.
pub(crate) fn insert_legs(conn: &Connection, kind: &str, legs: &[Seed]) -> Vec<i64> {
    let ids: Vec<i64> = legs.iter().map(|seed| insert(conn, seed)).collect();
    let Some(&first) = ids.first() else {
        return ids;
    };
    let sha: String = conn
        .query_row(
            "SELECT file_sha256 FROM activities WHERE id = ?1",
            [first],
            |r| r.get(0),
        )
        .unwrap();
    for (index, id) in ids.iter().enumerate() {
        conn.execute(
            "UPDATE activities SET file_sha256 = ?1, session_index = ?2, multisport = ?3, \
             time_created = (SELECT time_created FROM activities WHERE id = ?4) WHERE id = ?5",
            params![sha, i64::try_from(index).unwrap(), kind, first, id],
        )
        .unwrap();
    }
    conn.execute(
        "DELETE FROM files WHERE sha256 NOT IN (SELECT file_sha256 FROM activities)",
        [],
    )
    .unwrap();
    ids
}

/// A synthetic triathlon on `day` (`YYYY-MM-DD`, UTC+0): open-water swim, transition,
/// cycling, transition, running, each with its own distance and times.
pub(crate) fn triathlon_seeds(day: &str) -> Vec<Seed> {
    let start = utc(&format!("{day} 07:00"));
    let leg = |sport, offset: i64, distance: Option<f64>, moving: f64| Seed {
        distance,
        moving: Some(moving),
        elapsed: Some(moving + 30.0),
        ascent: distance.map(|_| 5.0),
        ..Seed::new(sport, start + offset, 0)
    };
    vec![
        leg("open_water", 0, Some(1_500.0), 1_800.0),
        leg("transition", 1_900, None, 120.0),
        leg("cycling", 2_100, Some(40_000.0), 4_200.0),
        leg("transition", 6_400, None, 90.0),
        leg("running", 6_600, Some(10_000.0), 2_700.0),
    ]
}

/// Stores the streams of an activity, with route bounds worked out from the positions.
pub(crate) fn insert_streams(conn: &Connection, activity_id: i64, streams: &Streams) {
    let positions: Vec<(f64, f64)> = streams
        .lat
        .iter()
        .zip(&streams.lon)
        .filter_map(|(lat, lon)| Some(((*lat)?, (*lon)?)))
        .collect();
    let fold = |pick: fn(&(f64, f64)) -> f64, min: bool| {
        positions
            .iter()
            .map(pick)
            .reduce(|a, b| if min { a.min(b) } else { a.max(b) })
    };
    conn.execute(
        "INSERT INTO streams (activity_id, sample_count, data, min_lat, max_lat, min_lon, max_lon) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            activity_id,
            i64::try_from(streams.time.len()).unwrap(),
            encode_streams(streams).unwrap(),
            fold(|p| p.0, true),
            fold(|p| p.0, false),
            fold(|p| p.1, true),
            fold(|p| p.1, false)
        ],
    )
    .unwrap();
}

/// Inserts lap rows `0..count` for an activity; lap `i` has distance `100 * (i + 1)`.
pub(crate) fn insert_laps(conn: &Connection, activity_id: i64, count: u32) {
    for i in 0..count {
        conn.execute(
            "INSERT INTO laps (activity_id, lap_index, start_time_utc, elapsed_time, distance, \
             avg_heart_rate) VALUES (?1, ?2, ?3, 60.0, ?4, 130)",
            params![
                activity_id,
                i,
                1_000 + i64::from(i) * 60,
                100.0 * f64::from(i + 1)
            ],
        )
        .unwrap();
    }
}

/// Streams of `n` samples with every column filled. Positions only when `gps` is true.
pub(crate) fn streams(n: usize, gps: bool) -> Streams {
    let f = |i: usize| i as f64;
    let pos = |base: f64, i: usize| gps.then(|| base + f(i) * 1e-4);
    Streams {
        time: (0..n).map(f).collect(),
        distance: (0..n).map(|i| Some(f(i) * 3.0)).collect(),
        lat: (0..n).map(|i| pos(55.9, i)).collect(),
        lon: (0..n).map(|i| pos(-3.2, i)).collect(),
        altitude: (0..n).map(|i| Some(50.0 + f(i % 10))).collect(),
        heart_rate: (0..n).map(|i| Some(100.0 + f(i % 20))).collect(),
        speed: vec![Some(3.0); n],
        cadence: vec![Some(80.0); n],
        temperature: vec![Some(12.0); n],
    }
}

/// Unix seconds of a UTC date and time (`YYYY-MM-DD HH:MM`), worked out by SQLite.
pub(crate) fn utc(date_time: &str) -> i64 {
    let conn = Connection::open_in_memory().unwrap();
    conn.query_row("SELECT unixepoch(?1)", [date_time], |r| r.get(0))
        .unwrap()
}
