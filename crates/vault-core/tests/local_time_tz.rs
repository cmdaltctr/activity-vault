//! Month grouping must not depend on the Mac's time zone (AGENTS.md section 8, spec
//! "Local-time months").
//!
//! Rust forbids `unsafe` here, so the test cannot change `TZ` in its own process. The
//! parent test runs this test binary again, once per `TZ` value. Each child first proves
//! that SQLite's `'localtime'` sees its `TZ`, then checks the queries give the same fixed
//! results. A query that used the Mac's zone would put the edge activities in another
//! month under at least one of the two zones.

use std::process::Command;

use rusqlite::{Connection, params};
use vault_core::db::open_app;
use vault_core::queries::{
    ActivityFilter, TotalsPeriod, list_activities, list_years, monthly_distance, totals,
};

const CHILD_ENV: &str = "VAULT_TZ_CHILD_EXPECT";
const CHILD_TEST: &str = "child_gives_the_same_local_months";

/// POSIX names: `Etc/GMT-14` is UTC+14 and `Etc/GMT+12` is UTC-12. The value is the local
/// clock at Unix time 0 in that zone.
const ZONES: [(&str, &str); 2] = [("Etc/GMT-14", "14:00"), ("Etc/GMT+12", "12:00")];

#[test]
fn month_grouping_is_the_same_under_two_tz_values() {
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
        // The child really ran (it is not filtered out or skipped).
        assert!(stdout.contains("1 passed"), "TZ={zone}: {stdout}");
    }
}

#[test]
fn child_gives_the_same_local_months() {
    let Ok(expected_clock) = std::env::var(CHILD_ENV) else {
        return; // Run by the parent test only.
    };
    let dir = tempfile::tempdir().unwrap();
    let conn = open_app(&dir.path().join("activities.db")).unwrap();

    // The child's TZ is in effect: SQLite's 'localtime' reads it.
    let clock: String = conn
        .query_row(
            "SELECT strftime('%H:%M', 0, 'unixepoch', 'localtime')",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(clock, expected_clock);

    // 00:30 local on 1 February at UTC+8 (16:30 UTC on 31 January): February.
    insert(&conn, 1, "2019-01-31 16:30", 8 * 3600, 5_000.0).unwrap();
    // 20:00 local on 28 February at UTC+0: February.
    insert(&conn, 2, "2019-02-28 20:00", 0, 2_500.0).unwrap();
    // 23:00 local on 31 March at UTC-5 (04:00 UTC on 1 April): March.
    insert(&conn, 3, "2019-04-01 04:00", -5 * 3600, 1_000.0).unwrap();

    let month = |month| totals(&conn, &TotalsPeriod::Month { year: 2019, month }).unwrap();
    assert!(month(1).is_empty());
    assert_eq!(month(2)[0].count, 2);
    assert_eq!(month(3)[0].count, 1);
    assert!(month(4).is_empty());

    let mut expected = vec![0.0; 12];
    expected[1] = 7_500.0;
    expected[2] = 1_000.0;
    assert_eq!(monthly_distance(&conn, 2019).unwrap()[0].distance, expected);
    assert_eq!(list_years(&conn).unwrap(), [2019]);
    let feb = ActivityFilter {
        from: Some("2019-02-01".into()),
        to: Some("2019-02-28".into()),
        ..ActivityFilter::default()
    };
    assert_eq!(list_activities(&conn, &feb).unwrap().len(), 2);
}

/// Inserts a cycling activity that starts at `start_utc` (`YYYY-MM-DD HH:MM`, UTC).
fn insert(
    conn: &Connection,
    n: i64,
    start_utc: &str,
    offset: i32,
    distance: f64,
) -> rusqlite::Result<()> {
    let sha = format!("{n:064x}");
    conn.execute("INSERT OR IGNORE INTO devices (serial) VALUES (1)", [])?;
    conn.execute(
        "INSERT INTO files (sha256, source_name, size, status, seen_at) \
         VALUES (?1, 'a.fit', 1, 'imported', 0)",
        [&sha],
    )?;
    conn.execute(
        "INSERT INTO activities (file_sha256, device_serial, time_created, sport, \
         start_time_utc, utc_offset_s, offset_estimated, distance) \
         VALUES (?1, 1, ?2, 'cycling', unixepoch(?3), ?4, 0, ?5)",
        params![sha, n, start_utc, offset, distance],
    )?;
    Ok(())
}
