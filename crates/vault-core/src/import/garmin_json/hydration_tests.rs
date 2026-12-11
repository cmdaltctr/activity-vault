use serde_json::json;

use super::*;
use crate::import::garmin_json::test_support::{
    fixture, store, store_in_order, table_lacks, test_db,
};

const FIRST: &str = "DI-Connect-Aggregator/HydrationLogFile_2024-03-01_2024-03-05.json";
const SECOND: &str = "DI-Connect-Aggregator/HydrationLogFile_2024-03-03_2024-03-07.json";

fn value(file: &str) -> Value {
    serde_json::from_slice(&fixture(file)).unwrap()
}

#[test]
fn entries_keep_cups_undos_and_sweat_loss() {
    let first = parse_hydration(&value(FIRST));
    assert_eq!(first.len(), 4);
    assert_eq!(first[2].hydration_source, "ACTIVITY");
    assert_eq!(first[2].garmin_activity_id, 20_000_000_001);
    assert_eq!(first[2].estimated_sweat_loss_ml, Some(650.0));
    assert_eq!(first[0].garmin_activity_id, 0);
    let second = parse_hydration(&value(SECOND));
    assert!((second[1].value_ml + 250.0).abs() < f64::EPSILON);
    assert!(second[2].capped);
    assert_eq!(second[2].measured_sweat_loss_ml, Some(400.0));
}

#[test]
fn entries_without_a_date_or_any_volume_are_skipped() {
    let rows = parse_hydration(&json!([
        { "calendarDate": "2024-03-02", "hydrationSource": "MANUAL" },
        { "valueInML": 200.0 },
        { "calendarDate": "2024-03-02", "persistedTimestampGMT": "2024-03-02T01:00:00.0",
          "estimatedSweatLossInML": 100.0 },
    ]));
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].timestamp_local, "2024-03-02T01:00:00.0");
    assert_eq!(rows[0].hydration_source, "");
    assert!(rows[0].value_ml.abs() < f64::EPSILON);
}

#[test]
fn overlapping_files_store_each_entry_once_in_either_order() {
    let a = fixture(FIRST);
    let b = fixture(SECOND);
    let forward = store_in_order(&[&a, &b], &["hydration_logs"]);
    let backward = store_in_order(&[&b, &a], &["hydration_logs"]);
    assert_eq!(forward, backward);
    // 4 + 3 entries, one shared: 2024-03-03 09:00.
    assert_eq!(forward[0].len(), 6);
    let undo = forward[0].iter().filter(|r| r.contains("|-250|")).count();
    assert_eq!(undo, 1);
}

#[test]
fn a_repeat_with_more_sweat_values_wins_in_any_order() {
    let thin = serde_json::to_vec(&json!([
        { "calendarDate": "2024-03-04", "timestampLocal": "2024-03-04T18:00:00.0",
          "hydrationSource": "MANUAL", "valueInML": 1000.0 }
    ]))
    .unwrap();
    let full = serde_json::to_vec(&json!([
        { "calendarDate": "2024-03-04", "timestampLocal": "2024-03-04T18:00:00.0",
          "hydrationSource": "MANUAL", "valueInML": 1000.0, "measuredSweatLossInML": 400.0 }
    ]))
    .unwrap();
    let forward = store_in_order(&[&thin, &full], &["hydration_logs"]);
    let backward = store_in_order(&[&full, &thin], &["hydration_logs"]);
    assert_eq!(forward, backward);
    assert!(forward[0][0].contains("|400|"), "{:?}", forward[0]);
}

#[test]
fn account_fields_never_reach_the_hydration_table() {
    let (_dir, mut conn) = test_db();
    store(&mut conn, &fixture(FIRST));
    assert!(table_lacks(&conn, "hydration_logs", "1000001"));
}
