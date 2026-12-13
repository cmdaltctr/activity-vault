//! The GUI calendar gets every leg of a multisport file that crosses the range edge, and
//! the agent calendar only the legs inside the range, whatever the Mac's time zone
//! (design D9, AGENTS.md section 8).
//!
//! The parent test runs this binary again once per `TZ` value, as `local_time_tz.rs` does,
//! because Rust forbids the `unsafe` needed to change `TZ` in-process.

use std::process::Command;

use rusqlite::{Connection, params};
use vault_core::db::open_app;
use vault_core::queries::{
    CalendarActivityRow, list_calendar_activities, list_calendar_activities_whole_files,
};

const CHILD_ENV: &str = "VAULT_TZ_MULTISPORT_CALENDAR_EXPECT";
const CHILD_TEST: &str = "child_cross_week_triathlon_comes_whole_in_both_weeks";

/// `Etc/GMT-14` is UTC+14 and `Etc/GMT+12` is UTC-12; the value is the local clock at
/// Unix time 0 in that zone.
const ZONES: [(&str, &str); 2] = [("Etc/GMT-14", "14:00"), ("Etc/GMT+12", "12:00")];

/// A triathlon at UTC+2 that starts on Sunday 14 June 2026 at 23:30 local. The swim and
/// the first transition are on Sunday; the bike, second transition and run on Monday,
/// the first day of the next week. Each leg: sport and start (UTC).
const TRIATHLON: [(&str, &str); 5] = [
    ("open_water", "2026-06-14 21:30"),
    ("transition", "2026-06-14 21:58"),
    ("cycling", "2026-06-14 22:05"),
    ("transition", "2026-06-14 23:20"),
    ("running", "2026-06-14 23:25"),
];
const OFFSET: i32 = 2 * 3600;

#[test]
fn cross_week_triathlon_comes_whole_in_both_weeks_under_two_tz_values() {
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
fn child_cross_week_triathlon_comes_whole_in_both_weeks() {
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

    // Single-session activities just outside each week: never returned.
    insert_single(&conn, 1, "2026-06-07 21:00").unwrap(); // Sunday 23:00 local, week before
    insert_single(&conn, 2, "2026-06-21 22:30").unwrap(); // Monday 00:30 local, week after
    insert_triathlon(&conn).unwrap();
    let legs: [&str; 5] = TRIATHLON.map(|(sport, _)| sport);
    let leg_dates = [
        "2026-06-14",
        "2026-06-14",
        "2026-06-15",
        "2026-06-15",
        "2026-06-15",
    ];

    for (start, end) in [("2026-06-08", "2026-06-14"), ("2026-06-15", "2026-06-21")] {
        let rows = list_calendar_activities_whole_files(&conn, start, end).unwrap();
        assert_eq!(sports(&rows), legs, "GUI week from {start}");
        assert_eq!(dates(&rows), leg_dates, "GUI week from {start}");
    }

    // The agent calendar keeps only rows whose own local date is in the range.
    let sunday_week = list_calendar_activities(&conn, "2026-06-08", "2026-06-14").unwrap();
    assert_eq!(sports(&sunday_week), ["open_water", "transition"]);
    let monday_week = list_calendar_activities(&conn, "2026-06-15", "2026-06-21").unwrap();
    assert_eq!(sports(&monday_week), ["cycling", "transition", "running"]);
}

fn sports(rows: &[CalendarActivityRow]) -> Vec<&str> {
    rows.iter().map(|r| r.sport.as_str()).collect()
}

fn dates(rows: &[CalendarActivityRow]) -> Vec<&str> {
    rows.iter().map(|r| r.local_date.as_str()).collect()
}

fn insert_triathlon(conn: &Connection) -> rusqlite::Result<()> {
    let sha = format!("{:064x}", 100);
    insert_file(conn, &sha)?;
    for (index, (sport, start)) in (0_i64..).zip(TRIATHLON) {
        conn.execute(
            "INSERT INTO activities (file_sha256, session_index, multisport, device_serial, \
             time_created, sport, start_time_utc, utc_offset_s, offset_estimated, distance, \
             moving_time, elapsed_time) \
             VALUES (?1, ?2, 'triathlon', 1, 100, ?3, unixepoch(?4), ?5, 0, 1000, 600, 600)",
            params![sha, index, sport, start, OFFSET],
        )?;
    }
    Ok(())
}

fn insert_single(conn: &Connection, n: i64, start: &str) -> rusqlite::Result<()> {
    let sha = format!("{n:064x}");
    insert_file(conn, &sha)?;
    conn.execute(
        "INSERT INTO activities (file_sha256, session_index, device_serial, time_created, \
         sport, start_time_utc, utc_offset_s, offset_estimated, distance, moving_time, \
         elapsed_time) VALUES (?1, 0, 1, ?2, 'running', unixepoch(?3), ?4, 0, 5000, 1500, 1500)",
        params![sha, n, start, OFFSET],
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
