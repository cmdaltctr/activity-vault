use serde_json::json;

use super::*;
use crate::import::garmin_json::test_support::{
    fixture, store, store_in_order, table_lacks, test_db,
};

const VO2: &str = "DI-Connect-Metrics/ActivityVo2Max_2024-01-01_2024-04-01.json";
const MAX_MET: &str = "DI-Connect-Metrics/MetricsMaxMetData_2024-01-01_2024-04-01.json";
const TRAINING: &str = "DI-Connect-Metrics/TrainingHistory_2024-01-01_2024-04-01.json";

fn value(file: &str) -> Value {
    serde_json::from_slice(&fixture(file)).unwrap()
}

fn bytes(value: &Value) -> Vec<u8> {
    serde_json::to_vec(value).unwrap()
}

#[test]
fn vo2_max_values_keep_sport_activity_and_time() {
    let rows = parse_vo2_max(&value(VO2));
    assert_eq!(rows.len(), 3);
    assert_eq!(
        rows[0],
        Vo2MaxRecord {
            calendar_date: "2024-03-02".into(),
            timestamp_utc: 1_709_362_800,
            sport: "running".into(),
            sub_sport: Some("generic".into()),
            vo2_max: 48.0,
            garmin_activity_id: Some(20_000_000_001),
        }
    );
    assert_eq!(rows[2].garmin_activity_id, None);
    assert_eq!(rows[2].sport, "cycling");
}

#[test]
fn vo2_max_rows_need_a_positive_value_and_a_day() {
    let rows = parse_vo2_max(&json!([
        { "calendarDate": "2024-03-02", "vo2MaxValue": 0 },
        { "vo2MaxValue": 40.0 },
        { "timestampGmt": "2024-03-04T23:30:00", "vo2MaxValue": 41.0 },
    ]));
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].calendar_date, "2024-03-04");
    assert_eq!(rows[0].sport, "all");
}

#[test]
fn max_met_keeps_fitness_age_and_calibration() {
    let rows = parse_max_met(&value(MAX_MET));
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].max_met, Some(13.71));
    assert_eq!(rows[0].max_met_category.as_deref(), Some("0"));
    assert_eq!(rows[0].fitness_age, Some(31));
    assert!(rows[0].calibrated);
    assert!(!rows[1].calibrated);
    let empty = parse_max_met(&json!([
        { "calendarDate": "2024-03-02", "fitnessAge": 200, "calibratedData": true },
    ]));
    assert!(empty.is_empty());
}

#[test]
fn max_met_drops_zero_and_negative_values_but_keeps_small_positive_ones() {
    let rows = parse_max_met(&json!([
        { "calendarDate": "2024-03-02", "vo2MaxValue": 0.0, "maxMet": -1.0, "fitnessAge": 40 },
        { "calendarDate": "2024-03-03", "vo2MaxValue": 0.5, "maxMet": 0.0 },
        { "calendarDate": "2024-03-04", "vo2MaxValue": -2.0, "maxMet": 0.25 },
    ]));
    let values: Vec<_> = rows.iter().map(|r| (r.vo2_max, r.max_met)).collect();
    assert_eq!(
        values,
        [(None, None), (Some(0.5), None), (None, Some(0.25))]
    );
}

#[test]
fn training_history_keeps_text_or_numeric_status_and_load() {
    let rows = parse_training_history(&value(TRAINING));
    assert_eq!(rows.len(), 3);
    assert_eq!(rows[0].training_status.as_deref(), Some("PRODUCTIVE"));
    assert_eq!(rows[0].weekly_load_sum, Some(620.0));
    assert_eq!(rows[0].timestamp_utc, 1_709_366_400);
    assert_eq!(rows[2].training_status.as_deref(), Some("7"));
    assert_eq!(rows[2].timestamp_utc, 0);
}

#[test]
fn account_fields_never_reach_the_metric_tables() {
    let (_dir, mut conn) = test_db();
    for file in [VO2, MAX_MET, TRAINING] {
        store(&mut conn, &fixture(file));
    }
    for table in ["vo2_max_records", "max_met_metrics", "training_history"] {
        assert!(table_lacks(&conn, table, "1000001"), "{table}");
    }
}

#[test]
fn a_calibrated_max_met_wins_over_a_fuller_uncalibrated_one_in_any_order() {
    let calibrated = bytes(&json!([
        { "calendarDate": "2024-03-02", "sport": "RUNNING", "maxMet": 13.0, "calibratedData": true }
    ]));
    let fuller = bytes(&json!([
        { "calendarDate": "2024-03-02", "sport": "RUNNING", "maxMet": 12.0, "vo2MaxValue": 42.0,
          "fitnessAge": 33, "calibratedData": false }
    ]));
    let forward = store_in_order(&[&calibrated, &fuller], &["max_met_metrics"]);
    let backward = store_in_order(&[&fuller, &calibrated], &["max_met_metrics"]);
    assert_eq!(forward, backward);
    assert!(forward[0][0].contains("|NULL|13|"), "{:?}", forward[0]);
}

#[test]
fn the_fuller_max_met_wins_when_both_are_calibrated() {
    let thin = bytes(&json!([
        { "calendarDate": "2024-03-02", "maxMet": 13.0, "calibratedData": true }
    ]));
    let full = bytes(&json!([
        { "calendarDate": "2024-03-02", "maxMet": 12.0, "fitnessAge": 30, "calibratedData": true }
    ]));
    let rows = store_in_order(&[&full, &thin], &["max_met_metrics"]);
    assert!(rows[0][0].contains("|NULL|12|"), "{:?}", rows[0]);
}

#[test]
fn vo2_max_with_more_detail_wins_in_any_order() {
    let thin = bytes(&json!([
        { "calendarDate": "2024-03-02", "timestampGmt": "2024-03-02T07:00:00", "sport": "RUNNING",
          "vo2MaxValue": 47.0 }
    ]));
    let full = bytes(&json!([
        { "calendarDate": "2024-03-02", "timestampGmt": "2024-03-02T07:00:00", "sport": "RUNNING",
          "subSport": "TRAIL", "activityId": 5, "vo2MaxValue": 48.0 }
    ]));
    let forward = store_in_order(&[&thin, &full], &["vo2_max_records"]);
    let backward = store_in_order(&[&full, &thin], &["vo2_max_records"]);
    assert_eq!(forward, backward);
    assert!(forward[0][0].contains("|48|5|"), "{:?}", forward[0]);
}

#[test]
fn training_rows_prefer_more_fields_then_higher_load() {
    let status_only = bytes(&json!([
        { "calendarDate": "2024-03-02", "trainingStatus": "PRODUCTIVE" }
    ]));
    let low = bytes(&json!([
        { "calendarDate": "2024-03-02", "trainingStatus": "PRODUCTIVE", "weeklyTrainingLoadSum": 300 }
    ]));
    let high = bytes(&json!([
        { "calendarDate": "2024-03-02", "trainingStatus": "PRODUCTIVE", "weeklyTrainingLoadSum": 500 }
    ]));
    let forward = store_in_order(&[&status_only, &low, &high], &["training_history"]);
    let backward = store_in_order(&[&high, &low, &status_only], &["training_history"]);
    assert_eq!(forward, backward);
    assert!(forward[0][0].contains("|500|"), "{:?}", forward[0]);
    let without_high = store_in_order(&[&low, &status_only], &["training_history"]);
    assert!(
        without_high[0][0].contains("|300|"),
        "{:?}",
        without_high[0]
    );
}
