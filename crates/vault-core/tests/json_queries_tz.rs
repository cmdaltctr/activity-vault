//! Sleep, hydration and training queries must not depend on the Mac's time zone
//! (AGENTS.md section 8, spec "Sleep import and sidebar page", ADR-017).
//!
//! As in `local_time_tz.rs`, the parent runs this binary again once per `TZ` value, because
//! `unsafe` is forbidden and the test cannot change `TZ` in its own process.

use std::path::Path;
use std::process::Command;

use vault_core::archive::sha256_hex;
use vault_core::db::open_app;
use vault_core::import::save::SourceFile;
use vault_core::import::save_json::save_json;
use vault_core::queries::{
    HealthRange, get_hydration_summary, get_sleep_summary, get_training_fitness_summary,
    list_abnormal_hr_events,
};

const CHILD_ENV: &str = "VAULT_JSON_TZ_EXPECT";
const CHILD_TEST: &str = "child_json_queries_match_across_tz";
const ZONES: [(&str, &str); 2] = [("Etc/GMT-14", "14:00"), ("Etc/GMT+12", "12:00")];

const FILES: [&str; 6] = [
    "DI-Connect-Wellness/2024-02-01_2024-03-02_1000001_sleepData.json",
    "DI-Connect-Wellness/2024-03-02_2024-04-01_1000001_sleepData.json",
    "DI-Connect-Wellness/1000001_AbnormalHrEvents.json",
    "DI-Connect-Aggregator/HydrationLogFile_2024-03-01_2024-03-05.json",
    "DI-Connect-Aggregator/HydrationLogFile_2024-03-03_2024-03-07.json",
    "DI-Connect-Metrics/TrainingHistory_2024-01-01_2024-04-01.json",
];

#[test]
fn json_queries_are_the_same_under_two_tz_values() {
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
fn child_json_queries_match_across_tz() {
    let Ok(expected_clock) = std::env::var(CHILD_ENV) else {
        return; // Run by the parent test only.
    };
    let dir = tempfile::tempdir().unwrap();
    let mut conn = open_app(&dir.path().join("activities.db")).unwrap();
    let clock: String = conn
        .query_row(
            "SELECT strftime('%H:%M', 0, 'unixepoch', 'localtime')",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(clock, expected_clock);

    let fixtures = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/json");
    for file in FILES {
        let bytes = std::fs::read(fixtures.join(file)).unwrap();
        let sha = sha256_hex(&bytes);
        let source = SourceFile {
            sha256: &sha,
            source_name: "x.json",
            bytes: &bytes,
        };
        save_json(&mut conn, &dir.path().join("archive"), &source).unwrap();
    }

    let sleep = get_sleep_summary(&conn, HealthRange::Days7, None, "2024-03-03").unwrap();
    let nights: Vec<_> = sleep
        .points
        .iter()
        .map(|p| (p.date.as_str(), p.nights))
        .filter(|(_, n)| *n > 0)
        .collect();
    assert_eq!(
        nights,
        [("2024-03-01", 1), ("2024-03-02", 1), ("2024-03-03", 1)]
    );
    let day = get_sleep_summary(&conn, HealthRange::Day1, None, "2024-03-02").unwrap();
    assert_eq!(day.night.unwrap().sleep_start_utc, Some(1_709_334_000));

    let events = list_abnormal_hr_events(&conn, "2024-03-01", "2024-03-31").unwrap();
    let dates: Vec<_> = events.iter().map(|e| e.calendar_date.as_str()).collect();
    assert_eq!(dates.len(), 2);

    let water = get_hydration_summary(&conn, HealthRange::Days7, None, "2024-03-07").unwrap();
    let intake: Vec<_> = water
        .points
        .iter()
        .filter(|p| p.days > 0)
        .map(|p| (p.date.as_str(), p.intake_ml))
        .collect();
    assert_eq!(
        intake,
        [
            ("2024-03-02", Some(1250)),
            ("2024-03-03", Some(0)),
            ("2024-03-04", Some(1000))
        ]
    );

    let training = get_training_fitness_summary(
        &conn,
        Some("running"),
        HealthRange::Weeks4,
        None,
        "2024-03-10",
    )
    .unwrap();
    assert_eq!(training.status_history[0].date, "2024-03-10");
    assert_eq!(training.load_points.len(), 2);
}
