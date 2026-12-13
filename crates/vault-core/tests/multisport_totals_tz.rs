//! Totals equal the listed legs of a multisport activity per sport, with transition legs
//! left out, whatever the Mac's time zone (spec `activity-totals`, design D2, task 4.4).
//!
//! The parent test runs this binary again once per `TZ` value, as `local_time_tz.rs` does,
//! because Rust forbids the `unsafe` needed to change `TZ` in-process.

use std::collections::BTreeMap;
use std::process::Command;

use rusqlite::{Connection, params};
use vault_core::db::open_app;
use vault_core::queries::{
    ActivityFilter, ActivityRow, TotalsPeriod, list_activities, list_sports, monthly_distance,
    totals,
};

const CHILD_ENV: &str = "VAULT_TZ_MULTISPORT_EXPECT";
const CHILD_TEST: &str = "child_multisport_totals_match_the_listed_legs";

/// `Etc/GMT-14` is UTC+14 and `Etc/GMT+12` is UTC-12; the value is the local clock at
/// Unix time 0 in that zone.
const ZONES: [(&str, &str); 2] = [("Etc/GMT-14", "14:00"), ("Etc/GMT+12", "12:00")];

/// One leg: sport, start (UTC), distance, moving time, ascent.
type Leg = (&'static str, &'static str, Option<f64>, f64, Option<f64>);

/// A triathlon at UTC+2 that starts at 21:30 local on 30 June: the run leg starts after
/// local midnight, so it belongs to July. Transitions carry a distance, as some watches
/// record, so leaving them out changes every sum.
const TRIATHLON: [Leg; 5] = [
    (
        "open_water",
        "2026-06-30 19:30",
        Some(1_500.0),
        1_800.0,
        None,
    ),
    ("transition", "2026-06-30 20:02", Some(150.0), 120.0, None),
    (
        "cycling",
        "2026-06-30 20:05",
        Some(40_000.0),
        4_200.0,
        Some(310.0),
    ),
    ("transition", "2026-06-30 21:17", Some(120.0), 90.0, None),
    (
        "running",
        "2026-06-30 22:05",
        Some(10_000.0),
        2_700.0,
        Some(45.0),
    ),
];
const OFFSET: i32 = 2 * 3600;

#[test]
fn multisport_totals_match_the_listed_legs_under_two_tz_values() {
    let exe = std::env::current_exe().unwrap();
    for (zone, clock) in ZONES {
        let output = Command::new(&exe)
            .args([CHILD_TEST, "--exact", "--nocapture", "--test-threads=1"])
            .env("TZ", zone)
            .env(CHILD_ENV, clock)
            .output()
            .unwrap();
        let stdout = String::from_utf8_lossy(&output.stdout);
        assert!(
            output.status.success(),
            "TZ={zone} failed:\n{stdout}\n{}",
            String::from_utf8_lossy(&output.stderr)
        );
        assert!(stdout.contains("1 passed"), "TZ={zone}: {stdout}");
    }
}

#[test]
fn child_multisport_totals_match_the_listed_legs() {
    let Ok(expected_clock) = std::env::var(CHILD_ENV) else {
        return; // Run by the parent test only.
    };
    let dir = tempfile::tempdir().unwrap();
    let conn = open_app(&dir.path().join("activities.db")).unwrap();
    let clock: String = conn
        .query_row(
            "SELECT strftime('%H:%M', 0, 'unixepoch', 'localtime')",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(clock, expected_clock);

    insert_triathlon(&conn).unwrap();
    insert_single(&conn, "cycling", "2026-06-10 07:00", 25_000.0).unwrap();

    let june = month_legs(&conn, "2026-06-01", "2026-06-30").unwrap();
    let july = month_legs(&conn, "2026-07-01", "2026-07-31").unwrap();
    // The list shows every leg, transitions included; the run leg is in July.
    assert_eq!(
        sports(&june),
        [
            "cycling",
            "open_water",
            "transition",
            "cycling",
            "transition"
        ]
    );
    assert_eq!(sports(&july), ["running"]);

    for (month, rows) in [(6, &june), (7, &july)] {
        let period = TotalsPeriod::Month { year: 2026, month };
        let got: Vec<Sums> = totals(&conn, &period)
            .unwrap()
            .into_iter()
            .map(|t| (t.sport, t.count, t.distance, t.moving_time, t.ascent))
            .collect();
        assert_eq!(got, sums_without_transitions(rows), "month {month}");
    }
    assert_eq!(
        sports_of(
            &totals(
                &conn,
                &TotalsPeriod::Month {
                    year: 2026,
                    month: 6
                }
            )
            .unwrap()
        ),
        ["cycling", "open_water"]
    );

    let chart = monthly_distance(&conn, 2026).unwrap();
    let june_chart: Vec<(&str, f64)> = chart
        .iter()
        .map(|s| (s.sport.as_str(), s.distance[5]))
        .filter(|(_, d)| *d > 0.0)
        .collect();
    assert_eq!(june_chart, [("cycling", 65_000.0), ("open_water", 1_500.0)]);
    assert_eq!(
        list_sports(&conn).unwrap(),
        ["cycling", "open_water", "running"]
    );
}

type Sums = (String, u32, Option<f64>, Option<f64>, Option<f64>);

/// Per sport, sorted: count and sums of the listed legs, transition legs left out.
fn sums_without_transitions(rows: &[ActivityRow]) -> Vec<Sums> {
    let mut by_sport: BTreeMap<&str, Vec<&ActivityRow>> = BTreeMap::new();
    for row in rows.iter().filter(|r| r.sport != "transition") {
        by_sport.entry(row.sport.as_str()).or_default().push(row);
    }
    let sum = |legs: &[&ActivityRow], pick: fn(&ActivityRow) -> Option<f64>| {
        legs.iter().filter_map(|r| pick(r)).reduce(|a, b| a + b)
    };
    by_sport
        .into_iter()
        .map(|(sport, legs)| {
            (
                sport.to_owned(),
                u32::try_from(legs.len()).unwrap_or(u32::MAX),
                sum(&legs, |r| r.distance),
                sum(&legs, |r| r.moving_time),
                sum(&legs, |r| r.ascent),
            )
        })
        .collect()
}

fn month_legs(conn: &Connection, from: &str, to: &str) -> vault_core::Result<Vec<ActivityRow>> {
    let filter = ActivityFilter {
        from: Some(from.into()),
        to: Some(to.into()),
        ..ActivityFilter::default()
    };
    let mut rows = list_activities(conn, &filter)?;
    rows.reverse(); // Oldest first reads in leg order.
    Ok(rows)
}

fn sports(rows: &[ActivityRow]) -> Vec<&str> {
    rows.iter().map(|r| r.sport.as_str()).collect()
}

fn sports_of(rows: &[vault_core::queries::SportTotals]) -> Vec<&str> {
    rows.iter().map(|r| r.sport.as_str()).collect()
}

fn insert_triathlon(conn: &Connection) -> rusqlite::Result<()> {
    let sha = format!("{:064x}", 1);
    insert_file(conn, &sha)?;
    for (index, (sport, start, distance, moving, ascent)) in (0_i64..).zip(TRIATHLON) {
        conn.execute(
            "INSERT INTO activities (file_sha256, session_index, multisport, device_serial, \
             time_created, sport, start_time_utc, utc_offset_s, offset_estimated, distance, \
             moving_time, elapsed_time, ascent) \
             VALUES (?1, ?2, 'triathlon', 1, 100, ?3, unixepoch(?4), ?5, 0, ?6, ?7, ?7, ?8)",
            params![sha, index, sport, start, OFFSET, distance, moving, ascent],
        )?;
    }
    Ok(())
}

fn insert_single(
    conn: &Connection,
    sport: &str,
    start: &str,
    distance: f64,
) -> rusqlite::Result<()> {
    let sha = format!("{:064x}", 2);
    insert_file(conn, &sha)?;
    conn.execute(
        "INSERT INTO activities (file_sha256, session_index, device_serial, time_created, \
         sport, start_time_utc, utc_offset_s, offset_estimated, distance, moving_time, \
         elapsed_time) VALUES (?1, 0, 1, 200, ?2, unixepoch(?3), ?4, 0, ?5, 3600, 3600)",
        params![sha, sport, start, OFFSET, distance],
    )?;
    Ok(())
}

fn insert_file(conn: &Connection, sha: &str) -> rusqlite::Result<()> {
    conn.execute("INSERT OR IGNORE INTO devices (serial) VALUES (1)", [])?;
    conn.execute(
        "INSERT INTO files (sha256, source_name, size, status, seen_at) \
         VALUES (?1, 'a.fit', 1, 'imported', 0)",
        [sha],
    )?;
    Ok(())
}
