use serde_json::json;

use super::*;
use crate::import::garmin_json::test_support::{store, test_db};

fn night(date: &str, deep: u32, light: u32, rem: Option<u32>, awake: u32) -> serde_json::Value {
    let mut n = json!({
        "calendarDate": date,
        "sleepStartTimestampGMT": format!("{date}T00:00:00.0"),
        "sleepEndTimestampGMT": format!("{date}T07:00:00.0"),
        "deepSleepSeconds": deep,
        "lightSleepSeconds": light,
        "awakeSleepSeconds": awake,
        "sleepWindowConfirmationType": "ENHANCED_CONFIRMED_FINAL",
    });
    if let Some(rem) = rem {
        n["remSleepSeconds"] = json!(rem);
    }
    n
}

fn seeded(nights: &[serde_json::Value]) -> (tempfile::TempDir, rusqlite::Connection) {
    let (dir, mut conn) = test_db();
    store(&mut conn, &serde_json::to_vec(&nights).unwrap());
    (dir, conn)
}

#[test]
fn one_day_shows_the_night_with_its_window_and_confirmation() {
    let (_dir, conn) = seeded(&[night("2024-03-10", 3600, 14400, Some(5400), 600)]);
    let s = get_sleep_summary(&conn, HealthRange::Day1, None, "2024-03-10").unwrap();
    assert_eq!(s.nights, 1);
    assert_eq!(s.avg_total_s, Some(3600 + 14400 + 5400));
    assert_eq!(s.avg_rem_s, Some(5400));
    let n = s.night.unwrap();
    assert_eq!(n.sleep_start_utc, Some(1_710_028_800));
    assert_eq!(n.confirmation.as_deref(), Some("ENHANCED_CONFIRMED_FINAL"));
    assert_eq!(s.points.len(), 1);
    assert_eq!(s.points[0].deep_s, Some(3600));
}

#[test]
fn a_week_averages_nights_with_data_and_keeps_empty_days() {
    let (_dir, conn) = seeded(&[
        night("2024-03-04", 3000, 15000, Some(6000), 600),
        night("2024-03-06", 5000, 13000, Some(4000), 1200),
        night("2024-03-20", 1, 1, Some(1), 1),
    ]);
    let s = get_sleep_summary(&conn, HealthRange::Days7, None, "2024-03-10").unwrap();
    assert_eq!(s.start_date, "2024-03-04");
    assert_eq!(s.points.len(), 7);
    assert_eq!(s.nights, 2);
    assert_eq!(s.avg_deep_s, Some(4000));
    assert_eq!(s.avg_awake_s, Some(900));
    assert_eq!(s.avg_total_s, Some(23_000));
    assert_eq!(s.points[1].nights, 0);
    assert_eq!(s.points[1].deep_s, None);
    assert!(s.night.is_none());
}

#[test]
fn missing_rem_stays_missing_and_is_left_out_of_the_total() {
    let (_dir, conn) = seeded(&[night("2024-03-10", 3600, 14400, None, 600)]);
    let s = get_sleep_summary(&conn, HealthRange::Days7, None, "2024-03-10").unwrap();
    assert_eq!(s.avg_rem_s, None);
    assert_eq!(s.avg_total_s, Some(18_000));
    assert_eq!(s.points[6].rem_s, None);
}

#[test]
fn a_year_groups_nights_by_week_and_all_spans_the_data() {
    let (_dir, conn) = seeded(&[
        night("2024-03-04", 4000, 14000, None, 600),
        night("2024-03-06", 2000, 16000, None, 0),
        night("2023-01-02", 1000, 1000, None, 0),
    ]);
    let year = get_sleep_summary(&conn, HealthRange::Year1, None, "2024-03-10").unwrap();
    assert_eq!(year.granularity, HealthGranularity::Weekly);
    let week = &year.points[51];
    assert_eq!(week.date, "2024-03-04");
    assert_eq!((week.nights, week.deep_s), (2, Some(3000)));
    let all = get_sleep_summary(&conn, HealthRange::All, None, "2030-01-01").unwrap();
    assert_eq!(all.start_date, "2023-01-02");
    assert_eq!(all.points[0].date, "2023-01-01");
    assert_eq!(all.end_date, "2024-03-06");
    assert_eq!(all.nights, 3);
}

#[test]
fn an_empty_profile_gives_empty_points_and_no_averages() {
    let (_dir, conn) = test_db();
    let s = get_sleep_summary(&conn, HealthRange::Weeks4, None, "2024-03-10").unwrap();
    assert_eq!(s.nights, 0);
    assert_eq!(s.avg_total_s, None);
    assert_eq!(s.points.len(), 28);
    assert!(s.points.iter().all(|p| p.nights == 0));
}

#[test]
fn abnormal_events_are_listed_in_range_in_time_order() {
    let (_dir, mut conn) = test_db();
    let events = json!([
        { "calendarDate": "2024-03-10", "abnormalHrEventGMT": "2024-03-10T09:00:00.0",
          "abnormalHrValue": 130, "abnormalHrThresholdValue": 120, "deviceId": 7 },
        { "calendarDate": "2024-03-05", "abnormalHrEventGMT": "2024-03-05T02:00:00.0",
          "abnormalHrValue": 125 },
        { "calendarDate": "2024-02-01", "abnormalHrEventGMT": "2024-02-01T02:00:00.0",
          "abnormalHrValue": 140 },
    ]);
    store(&mut conn, &serde_json::to_vec(&events).unwrap());
    let list = list_abnormal_hr_events(&conn, "2024-03-04", "2024-03-10").unwrap();
    assert_eq!(
        list,
        [
            AbnormalHrEventRow {
                calendar_date: "2024-03-05".into(),
                event_utc: 1_709_604_000,
                hr_value: 125,
                threshold_value: None,
            },
            AbnormalHrEventRow {
                calendar_date: "2024-03-10".into(),
                event_utc: 1_710_061_200,
                hr_value: 130,
                threshold_value: Some(120),
            },
        ]
    );
    assert!(list_abnormal_hr_events(&conn, "2024-03-10", "2024-03-04").is_err());
}

#[test]
fn available_years_lists_every_year_with_a_night_newest_first() {
    let (_dir, conn) = seeded(&[
        night("2022-12-31", 3600, 14400, None, 600),
        night("2024-03-10", 3600, 14400, None, 600),
        night("2024-03-11", 3600, 14400, None, 600),
    ]);
    let s = get_sleep_summary(&conn, HealthRange::Days7, None, "2024-03-11").unwrap();
    assert_eq!(s.available_years, [2024, 2022]);
    let (_dir, empty) = test_db();
    let s = get_sleep_summary(&empty, HealthRange::Days7, None, "2024-03-11").unwrap();
    assert!(s.available_years.is_empty());
}

#[test]
fn a_year_that_starts_midweek_leaves_out_the_december_before() {
    let (_dir, conn) = seeded(&[
        night("2024-12-30", 3600, 14400, None, 600),
        night("2024-12-31", 3600, 14400, None, 600),
        night("2025-01-01", 7200, 14400, None, 600),
    ]);
    let s =
        get_sleep_summary(&conn, HealthRange::Custom, Some("2025-01-01"), "2025-12-31").unwrap();
    assert_eq!(s.start_date, "2025-01-01");
    assert_eq!(s.nights, 1);
    assert_eq!(s.avg_deep_s, Some(7200));
    assert_eq!(s.points.first().map(|p| p.nights), Some(1));
}
