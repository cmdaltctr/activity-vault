use serde_json::json;

use super::*;
use crate::import::garmin_json::test_support::{fixture, store, test_db};

fn seeded() -> (tempfile::TempDir, Connection) {
    let (dir, mut conn) = test_db();
    for file in [
        "DI-Connect-Metrics/ActivityVo2Max_2024-01-01_2024-04-01.json",
        "DI-Connect-Metrics/MetricsMaxMetData_2024-01-01_2024-04-01.json",
        "DI-Connect-Metrics/TrainingHistory_2024-01-01_2024-04-01.json",
    ] {
        store(&mut conn, &fixture(file));
    }
    (dir, conn)
}

fn summary(conn: &Connection, sport: Option<&str>, end: &str) -> TrainingFitnessSummary {
    get_training_fitness_summary(conn, sport, HealthRange::Weeks4, None, end).unwrap()
}

#[test]
fn latest_values_and_points_for_one_sport() {
    let (_dir, conn) = seeded();
    let s = summary(&conn, Some("running"), "2024-03-20");
    assert_eq!(s.sports, ["cycling", "running"]);
    assert_eq!(s.sport.as_deref(), Some("running"));
    let vo2 = s.latest_vo2_max.unwrap();
    assert_eq!((vo2.date.as_str(), vo2.value), ("2024-03-09", 48.5));
    let age = s.latest_fitness_age.unwrap();
    assert_eq!((age.date.as_str(), age.age), ("2024-03-02", 31));
    assert_eq!(age.description.as_deref(), Some("Excellent"));
    let status = s.latest_status.unwrap();
    assert_eq!(
        (status.date.as_str(), status.status.as_str()),
        ("2024-03-10", "7")
    );
    let load = s.latest_load.unwrap();
    assert_eq!(
        (load.date.as_str(), load.weekly_load),
        ("2024-03-09", 540.0)
    );
    assert_eq!(
        (load.tunnel_min, load.tunnel_max),
        (Some(420.0), Some(820.0))
    );
    let dates: Vec<_> = s.vo2_max_points.iter().map(|p| p.date.as_str()).collect();
    assert_eq!(dates, ["2024-03-02", "2024-03-09"]);
    assert_eq!(s.load_points.len(), 2);
    let history: Vec<_> = s.status_history.iter().map(|p| p.status.as_str()).collect();
    assert_eq!(history, ["7", "MAINTAINING", "PRODUCTIVE"]);
}

#[test]
fn latest_values_never_come_from_after_the_range_end() {
    let (_dir, conn) = seeded();
    let s = summary(&conn, Some("running"), "2024-03-05");
    assert_eq!(s.latest_vo2_max.unwrap().value, 48.0);
    assert_eq!(s.latest_status.unwrap().status, "PRODUCTIVE");
    assert_eq!(s.latest_load.unwrap().weekly_load, 620.0);
    let before = summary(&conn, None, "2024-02-01");
    assert!(before.latest_vo2_max.is_none() && before.latest_fitness_age.is_none());
    assert!(before.vo2_max_points.is_empty());
}

#[test]
fn latest_values_come_only_from_inside_the_period() {
    let (_dir, conn) = seeded();
    // Four weeks after the last reading: nothing was measured, so no tile has a value.
    let after = summary(&conn, None, "2024-06-30");
    assert!(after.latest_vo2_max.is_none() && after.latest_fitness_age.is_none());
    assert!(after.latest_status.is_none() && after.latest_load.is_none());
}

#[test]
fn all_sports_mix_their_points_and_max_met_fills_days_without_records() {
    let (_dir, mut conn) = seeded();
    let extra = json!([
        { "calendarDate": "2024-03-12", "sport": "RUNNING", "vo2MaxValue": 49.0, "maxMet": 14.0 }
    ]);
    store(&mut conn, &serde_json::to_vec(&extra).unwrap());
    let s = summary(&conn, None, "2024-03-20");
    let points: Vec<_> = s
        .vo2_max_points
        .iter()
        .map(|p| (p.date.as_str(), p.sport.as_str(), p.value))
        .collect();
    // 2024-03-02 running and 2024-03-10 cycling also have Max MET rows: records win there.
    assert_eq!(
        points,
        [
            ("2024-03-02", "running", 48.0),
            ("2024-03-09", "running", 48.5),
            ("2024-03-10", "cycling", 51.0),
            ("2024-03-12", "running", 49.0),
        ]
    );
    assert_eq!(s.latest_vo2_max.unwrap().date, "2024-03-12");
}

#[test]
fn all_range_spans_the_sport_data_and_an_empty_profile_is_empty() {
    let (_dir, conn) = seeded();
    let all =
        get_training_fitness_summary(&conn, Some("cycling"), HealthRange::All, None, "2030-01-01")
            .unwrap();
    assert_eq!(
        (all.start_date.as_str(), all.end_date.as_str()),
        ("2024-03-10", "2024-03-10")
    );
    let (_dir2, empty) = test_db();
    let none = summary(&empty, None, "2024-03-20");
    assert!(none.sports.is_empty() && none.latest_status.is_none() && none.load_points.is_empty());
}

#[test]
fn available_years_covers_every_training_table_newest_first() {
    let (_dir, mut conn) = seeded();
    store(
        &mut conn,
        &serde_json::to_vec(&json!([{
            "calendarDate": "2021-06-01",
            "sport": "RUNNING",
            "timestamp": "2021-06-01T08:00:00.0",
            "weeklyTrainingLoadSum": 300,
            "trainingStatus": "PRODUCTIVE",
        }]))
        .unwrap(),
    );
    let s = summary(&conn, None, "2024-03-20");
    assert_eq!(s.available_years, [2024, 2021]);
}

#[test]
fn a_year_that_starts_midweek_leaves_out_the_december_before() {
    let (_dir, mut conn) = test_db();
    let record = |date: &str, load: u32| {
        json!({ "calendarDate": date, "sport": "RUNNING", "timestamp": format!("{date}T08:00:00.0"),
            "weeklyTrainingLoadSum": load, "trainingStatus": "PRODUCTIVE" })
    };
    let rows = json!([
        record("2024-12-30", 100),
        record("2024-12-31", 200),
        record("2025-01-02", 300)
    ]);
    store(&mut conn, &serde_json::to_vec(&rows).unwrap());
    let s = get_training_fitness_summary(
        &conn,
        None,
        HealthRange::Custom,
        Some("2025-01-01"),
        "2025-12-31",
    )
    .unwrap();
    assert_eq!(s.start_date, "2025-01-01");
    let loads: Vec<_> = s.load_points.iter().map(|p| p.date.as_str()).collect();
    assert_eq!(loads, ["2025-01-02"]);
    assert_eq!(s.status_history.len(), 1);
}
