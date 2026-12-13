//! Month grouping and calendar queries must not depend on the Mac's time zone
//! (AGENTS.md section 8, spec "Local-time months", task 2.2).
//!
//! Rust forbids `unsafe` here, so the test cannot change `TZ` in its own process. The
//! parent test runs this test binary again, once per `TZ` value. Each child first proves
//! that SQLite's `'localtime'` sees its `TZ`, then checks the queries give the same fixed
//! results.

use std::collections::BTreeMap;
use std::process::Command;

use rusqlite::{Connection, params};
use vault_core::db::open_app;
use vault_core::queries::{
    ActivityFilter, CalendarActivityRow, CalendarYearDay, TotalsPeriod, get_calendar_year_days,
    list_activities, list_calendar_activities, list_years, monthly_distance, totals,
};

const CHILD_ENV: &str = "VAULT_TZ_CHILD_EXPECT";
const CHILD_TEST: &str = "child_gives_the_same_local_months";
const CALENDAR_CHILD_ENV: &str = "VAULT_TZ_CALENDAR_EXPECT";
const CALENDAR_CHILD_TEST: &str = "child_calendar_queries_match_across_tz";

/// POSIX names: `Etc/GMT-14` is UTC+14 and `Etc/GMT+12` is UTC-12. The value is the local
/// clock at Unix time 0 in that zone.
const ZONES: [(&str, &str); 2] = [("Etc/GMT-14", "14:00"), ("Etc/GMT+12", "12:00")];

/// Named IANA zones used to verify calendar queries (`2026-07-01 00:00` UTC in local time).
const CALENDAR_ZONES: [(&str, &str); 2] = [
    ("Europe/London", "2026-07-01 01:00"),
    ("America/Los_Angeles", "2026-06-30 17:00"),
];

struct FixtureRow {
    sport: &'static str,
    start_utc: &'static str,
    offset: i32,
    distance: Option<f64>,
    moving_time: Option<f64>,
    calories: Option<u32>,
}

const TOTALS_FIXTURES: &[FixtureRow] = &[
    FixtureRow {
        sport: "running",
        start_utc: "2026-01-31 16:30",
        offset: 8 * 3600,
        distance: Some(10_000.25),
        moving_time: Some(2_700.5),
        calories: Some(650),
    },
    FixtureRow {
        sport: "running",
        start_utc: "2026-02-14 08:00",
        offset: 0,
        distance: Some(5_000.5),
        moving_time: Some(1_500.25),
        calories: Some(340),
    },
    FixtureRow {
        sport: "cycling",
        start_utc: "2026-02-14 14:00",
        offset: 0,
        distance: Some(32_000.75),
        moving_time: Some(4_200.0),
        calories: Some(900),
    },
    FixtureRow {
        sport: "yoga",
        start_utc: "2026-02-28 23:00",
        offset: -5 * 3600,
        distance: None,
        moving_time: Some(1_800.0),
        calories: None,
    },
    FixtureRow {
        sport: "cycling",
        start_utc: "2026-03-01 09:00",
        offset: 0,
        distance: None,
        moving_time: Some(2_400.0),
        calories: Some(400),
    },
    FixtureRow {
        sport: "hiking",
        start_utc: "2026-12-31 20:00",
        offset: -6 * 3600,
        distance: Some(12_500.0),
        moving_time: Some(7_200.0),
        calories: Some(820),
    },
    FixtureRow {
        sport: "walking",
        start_utc: "2026-12-31 12:00",
        offset: 13 * 3600,
        distance: Some(2_000.0),
        moving_time: Some(1_200.0),
        calories: Some(150),
    },
];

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

#[test]
fn calendar_queries_are_the_same_under_london_and_los_angeles_tz() {
    let exe = std::env::current_exe().unwrap();
    for (zone, expected_local) in CALENDAR_ZONES {
        let output = Command::new(&exe)
            .args([
                CALENDAR_CHILD_TEST,
                "--exact",
                "--nocapture",
                "--test-threads=1",
            ])
            .env("TZ", zone)
            .env(CALENDAR_CHILD_ENV, expected_local)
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
fn child_calendar_queries_match_across_tz() {
    let Ok(expected_local) = std::env::var(CALENDAR_CHILD_ENV) else {
        return; // Run by the parent test only.
    };
    let dir = tempfile::tempdir().unwrap();
    let conn = open_app(&dir.path().join("activities.db")).unwrap();

    // Confirm SQLite 'localtime' reflects the child process's TZ.
    let observed: String = conn
        .query_row(
            "SELECT strftime('%Y-%m-%d %H:%M', unixepoch('2026-07-01 00:00'), 'unixepoch', 'localtime')",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(observed, expected_local);

    check_calendar_tz_fixtures(&conn).unwrap();
}

#[test]
fn calendar_queries_match_in_current_process_tz() {
    let dir = tempfile::tempdir().unwrap();
    let conn = open_app(&dir.path().join("activities.db")).unwrap();
    check_calendar_tz_fixtures(&conn).unwrap();
}

fn check_calendar_tz_fixtures(conn: &Connection) -> vault_core::Result<()> {
    let fixtures = [
        FixtureRow {
            sport: "running",
            start_utc: "2026-01-31 16:30",
            offset: 8 * 3600,
            distance: Some(5_000.0),
            moving_time: Some(1_500.0),
            calories: Some(420),
        },
        FixtureRow {
            sport: "cycling",
            start_utc: "2026-02-01 11:00",
            offset: 8 * 3600,
            distance: Some(20_000.0),
            moving_time: Some(3_600.0),
            calories: Some(610),
        },
        FixtureRow {
            sport: "yoga",
            start_utc: "2026-03-01 04:00",
            offset: -5 * 3600,
            distance: None,
            moving_time: Some(1_800.0),
            calories: None,
        },
        FixtureRow {
            sport: "hiking",
            start_utc: "2027-01-01 07:30",
            offset: -8 * 3600,
            distance: Some(9_500.0),
            moving_time: Some(5_400.0),
            calories: Some(780),
        },
        FixtureRow {
            sport: "walking",
            start_utc: "2026-12-31 11:30",
            offset: 13 * 3600,
            distance: Some(3_000.0),
            moving_time: Some(1_800.0),
            calories: Some(180),
        },
    ];
    insert_fixtures(conn, &fixtures)?;

    let feb = list_calendar_activities(conn, "2026-02-01", "2026-02-28")?;
    let feb_dates: Vec<&str> = feb.iter().map(|r| r.local_date.as_str()).collect();
    assert_eq!(feb_dates, vec!["2026-02-01", "2026-02-01", "2026-02-28"]);
    assert_eq!(feb[0].calories, Some(420));
    assert_eq!(feb[2].distance, None);
    assert_eq!(feb[2].calories, None);

    let year_days = get_calendar_year_days(conn, 2026)?;
    assert_eq!(
        year_days,
        vec![
            CalendarYearDay {
                local_date: "2026-02-01".into(),
                activity_count: 2,
                sports: vec!["running".into(), "cycling".into()],
            },
            CalendarYearDay {
                local_date: "2026-02-28".into(),
                activity_count: 1,
                sports: vec!["yoga".into()],
            },
            CalendarYearDay {
                local_date: "2026-12-31".into(),
                activity_count: 1,
                sports: vec!["hiking".into()],
            },
        ]
    );
    Ok(())
}

#[test]
fn calendar_activities_sums_match_totals_for_same_periods() {
    let dir = tempfile::tempdir().unwrap();
    let conn = open_app(&dir.path().join("activities.db")).unwrap();
    insert_fixtures(&conn, TOTALS_FIXTURES).unwrap();

    let checks = [
        (
            TotalsPeriod::Month {
                year: 2026,
                month: 2,
            },
            "2026-02-01",
            "2026-02-28",
        ),
        (
            TotalsPeriod::Range {
                from: "2026-02-14".into(),
                to: "2026-03-01".into(),
            },
            "2026-02-14",
            "2026-03-01",
        ),
        (
            TotalsPeriod::Year { year: 2026 },
            "2026-01-01",
            "2026-12-31",
        ),
    ];
    for (period, start, end) in checks {
        assert_period_totals_match(&conn, &period, start, end).unwrap();
    }

    // With single-session activities only, the year view's day counts add up to the
    // totals count.
    assert_eq!(
        year_day_count(&conn).unwrap(),
        year_totals_count(&conn).unwrap()
    );

    // A triathlon counts once on its day (one chip), but three times in the totals: once
    // in each of its sports, transitions left out (design D2, D9).
    let single_total = year_totals_count(&conn).unwrap();
    insert_triathlon(&conn, "2026-06-14").unwrap();
    let days = get_calendar_year_days(&conn, 2026).unwrap();
    let race_day = days.iter().find(|d| d.local_date == "2026-06-14").unwrap();
    assert_eq!(race_day.activity_count, 1);
    assert_eq!(year_day_count(&conn).unwrap(), single_total + 1);
    assert_eq!(year_totals_count(&conn).unwrap(), single_total + 3);
}

fn year_day_count(conn: &Connection) -> vault_core::Result<u32> {
    let days = get_calendar_year_days(conn, 2026)?;
    Ok(days.iter().map(|d| d.activity_count).sum())
}

fn year_totals_count(conn: &Connection) -> vault_core::Result<u32> {
    let sports = totals(conn, &TotalsPeriod::Year { year: 2026 })?;
    Ok(sports.iter().map(|s| s.count).sum())
}

/// Inserts a five-leg triathlon (swim, transition, bike, transition, run) at UTC+0 that
/// starts at 07:00 on `day`, as one multisport file.
fn insert_triathlon(conn: &Connection, day: &str) -> rusqlite::Result<()> {
    let sha = format!("{:064x}", 900);
    conn.execute("INSERT OR IGNORE INTO devices (serial) VALUES (1)", [])?;
    conn.execute(
        "INSERT INTO files (sha256, source_name, size, status, seen_at) \
         VALUES (?1, 'a.fit', 1, 'imported', 0)",
        [&sha],
    )?;
    let legs = [
        "open_water",
        "transition",
        "cycling",
        "transition",
        "running",
    ];
    for (index, sport) in (0_i64..).zip(legs) {
        conn.execute(
            "INSERT INTO activities (file_sha256, session_index, multisport, device_serial, \
             time_created, sport, start_time_utc, utc_offset_s, offset_estimated, distance, \
             moving_time, elapsed_time) \
             VALUES (?1, ?2, 'triathlon', 1, 900, ?3, unixepoch(?4) + ?2 * 600, 0, 0, 1000, \
             500, 500)",
            params![sha, index, sport, format!("{day} 07:00")],
        )?;
    }
    Ok(())
}

fn assert_period_totals_match(
    conn: &Connection,
    period: &TotalsPeriod,
    start: &str,
    end: &str,
) -> vault_core::Result<()> {
    let cal_rows = list_calendar_activities(conn, start, end)?;
    let sport_totals = totals(conn, period)?;

    let mut by_sport: BTreeMap<&str, Vec<&CalendarActivityRow>> = BTreeMap::new();
    for row in &cal_rows {
        by_sport.entry(row.sport.as_str()).or_default().push(row);
    }
    assert_eq!(by_sport.len(), sport_totals.len(), "{period:?}");
    for st in &sport_totals {
        let group = &by_sport[st.sport.as_str()];
        assert_eq!(st.count as usize, group.len(), "{period:?} {}", st.sport);
        let dist = group.iter().filter_map(|r| r.distance).reduce(|a, b| a + b);
        let moving = group
            .iter()
            .filter_map(|r| r.moving_time)
            .reduce(|a, b| a + b);
        assert_eq!(st.distance, dist, "{period:?} {}", st.sport);
        assert_eq!(st.moving_time, moving, "{period:?} {}", st.sport);
    }
    Ok(())
}

fn insert_fixtures(conn: &Connection, rows: &[FixtureRow]) -> rusqlite::Result<()> {
    for (idx, row) in rows.iter().enumerate() {
        let n = i64::try_from(idx + 1).unwrap_or(0);
        let sha = format!("{n:064x}");
        conn.execute("INSERT OR IGNORE INTO devices (serial) VALUES (1)", [])?;
        conn.execute(
            "INSERT INTO files (sha256, source_name, size, status, seen_at) \
             VALUES (?1, 'a.fit', 1, 'imported', 0)",
            [&sha],
        )?;
        conn.execute(
            "INSERT INTO activities (file_sha256, session_index, device_serial, time_created, sport, \
             start_time_utc, utc_offset_s, offset_estimated, distance, moving_time, elapsed_time, \
             calories) VALUES (?1, 0, 1, ?2, ?3, unixepoch(?4), ?5, 0, ?6, ?7, ?7, ?8)",
            params![
                sha,
                n,
                row.sport,
                row.start_utc,
                row.offset,
                row.distance,
                row.moving_time,
                row.calories,
            ],
        )?;
    }
    Ok(())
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
        "INSERT INTO activities (file_sha256, session_index, device_serial, time_created, sport, \
         start_time_utc, utc_offset_s, offset_estimated, distance) \
         VALUES (?1, 0, 1, ?2, 'cycling', unixepoch(?3), ?4, 0, ?5)",
        params![sha, n, start_utc, offset, distance],
    )?;
    Ok(())
}
