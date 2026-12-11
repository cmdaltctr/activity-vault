use serde_json::json;

use super::*;
use crate::import::garmin_json::test_support::{
    dump, fixture, store, store_in_order, table_lacks, test_db,
};

const SLEEP_A: &str = "DI-Connect-Wellness/2024-02-01_2024-03-02_1000001_sleepData.json";
const SLEEP_B: &str = "DI-Connect-Wellness/2024-03-02_2024-04-01_1000001_sleepData.json";
const ABNORMAL: &str = "DI-Connect-Wellness/1000001_AbnormalHrEvents.json";

fn value(file: &str) -> Value {
    serde_json::from_slice(&fixture(file)).unwrap()
}

#[test]
fn sleep_nights_read_stages_times_and_confirmation() {
    let nights = parse_sleep(&value(SLEEP_A));
    assert_eq!(nights.len(), 2);
    let first = &nights[0];
    assert_eq!(first.calendar_date, "2024-03-01");
    assert_eq!(first.start_utc, Some(1_709_245_800)); // 2024-02-29T22:30Z
    assert_eq!(first.end_utc, Some(1_709_274_600)); // 2024-03-01T06:30Z
    assert_eq!(
        (
            first.deep_s,
            first.light_s,
            first.rem_s,
            first.awake_s,
            first.unmeasurable_s
        ),
        (Some(5400), Some(16200), Some(5400), Some(1800), Some(0))
    );
    assert_eq!(
        first.confirmation.as_deref(),
        Some("ENHANCED_CONFIRMED_FINAL")
    );
    assert!(!first.retro);
    assert!(nights[1].retro);
}

#[test]
fn epoch_millisecond_times_and_missing_rem_are_read() {
    let nights = parse_sleep(&value(SLEEP_B));
    assert_eq!(nights[0].start_utc, Some(1_709_334_000));
    assert_eq!(nights[1].calendar_date, "2024-03-03");
    assert_eq!(nights[1].rem_s, None);
}

#[test]
fn nights_without_a_date_are_skipped_and_negative_seconds_dropped() {
    let nights = parse_sleep(&json!([
        { "deepSleepSeconds": 60 },
        { "calendarDate": "2024-03-02", "deepSleepSeconds": -5, "retro": 1 },
    ]));
    assert_eq!(nights.len(), 1);
    assert_eq!(nights[0].deep_s, None);
    assert!(nights[0].retro);
}

#[test]
fn overlapping_sleep_files_give_the_same_rows_in_either_order() {
    let a = fixture(SLEEP_A);
    let b = fixture(SLEEP_B);
    let forward = store_in_order(&[&a, &b], &["sleep_nights"]);
    let backward = store_in_order(&[&b, &a], &["sleep_nights"]);
    assert_eq!(forward, backward);
    assert_eq!(forward[0].len(), 3);
    // 2024-03-02 keeps the confirmed, non-retro night from file B.
    let night = forward[0]
        .iter()
        .find(|r| r.starts_with("2024-03-02"))
        .unwrap();
    assert!(night.contains("ENHANCED_CONFIRMED_FINAL"), "{night}");
    assert!(night.contains("|4800|"), "{night}");
}

#[test]
fn account_fields_never_reach_the_sleep_table() {
    let (_dir, mut conn) = test_db();
    store(&mut conn, &fixture(SLEEP_A));
    store(&mut conn, &fixture(ABNORMAL));
    assert!(table_lacks(&conn, "sleep_nights", "1000001"));
    assert!(table_lacks(&conn, "abnormal_hr_events", "1000001"));
}

#[test]
fn storing_the_same_file_twice_changes_nothing() {
    let (_dir, mut conn) = test_db();
    let bytes = fixture(SLEEP_A);
    let sha = store(&mut conn, &bytes);
    let before = dump(&conn, "sleep_nights");
    let tx = conn.transaction().unwrap();
    crate::import::garmin_json::test_support::parsed(&bytes)
        .store(&tx, &sha)
        .unwrap();
    tx.commit().unwrap();
    assert_eq!(dump(&conn, "sleep_nights"), before);
}

#[test]
fn sleep_rank_orders_confirmation_then_retro_then_sleep_then_hash() {
    let stages = [Some(100), Some(100), None];
    let more = [Some(100), Some(100), Some(50)];
    assert!(
        sleep_rank(Some("CONFIRMED"), true, stages, "a")
            > sleep_rank(Some("AUTO_CONFIRMED"), false, more, "z")
    );
    assert!(
        sleep_rank(Some("AUTO_CONFIRMED"), true, stages, "a")
            > sleep_rank(Some("UNCONFIRMED"), false, more, "z")
    );
    assert!(
        sleep_rank(Some("UNCONFIRMED"), true, stages, "a")
            > sleep_rank(Some("OFF_WRIST"), false, more, "z")
    );
    assert!(sleep_rank(None, false, stages, "a") > sleep_rank(None, true, more, "z"));
    assert!(sleep_rank(None, false, more, "a") > sleep_rank(None, false, stages, "z"));
    assert!(sleep_rank(None, false, stages, "b") > sleep_rank(None, false, stages, "a"));
    for (text, rank) in [
        ("ENHANCED_CONFIRMED_FINAL", 3),
        ("ENHANCED_CONFIRMED", 3),
        ("CONFIRMED_FINAL", 3),
        ("AUTO_CONFIRMED_FINAL", 2),
        ("OFF_WRIST", 0),
    ] {
        assert_eq!(confirmation_rank(Some(text)), rank, "{text}");
    }
}

#[test]
fn abnormal_events_read_values_and_fall_back_on_the_event_day() {
    let events = parse_abnormal_hr(&value(ABNORMAL));
    assert_eq!(events.len(), 2);
    assert_eq!(events[0].hr_value, 128);
    assert_eq!(events[0].threshold, Some(120));
    assert_eq!(events[0].device_serial, Some(3_999_000_001));
    assert_eq!(events[1].threshold, None);
    let odd = parse_abnormal_hr(&json!([
        { "abnormalHrEventGMT": "2024-03-05T23:30:00", "abnormalHrValue": 130,
          "abnormalHrThresholdValue": 300, "deviceId": 5_000_000_000_i64 },
        { "abnormalHrEventGMT": "2024-03-05T23:30:00", "abnormalHrValue": 10 },
        { "abnormalHrValue": 140 },
    ]));
    assert_eq!(odd.len(), 1);
    assert_eq!(odd[0].calendar_date, "2024-03-05");
    assert_eq!(odd[0].threshold, None);
    assert_eq!(odd[0].device_serial, None);
}

#[test]
fn repeated_abnormal_events_fill_missing_values_in_any_order() {
    let bare = serde_json::to_vec(&json!([
        { "calendarDate": "2024-03-09", "abnormalHrEventGMT": "2024-03-09T02:05:00.0",
          "abnormalHrValue": 124, "sleepWindowConfirmationType": null }
    ]))
    .unwrap();
    let full = serde_json::to_vec(&json!([
        { "calendarDate": "2024-03-09", "abnormalHrEventGMT": "2024-03-09T02:05:00.0",
          "abnormalHrValue": 124, "abnormalHrThresholdValue": 115, "deviceId": 7 }
    ]))
    .unwrap();
    let forward = store_in_order(&[&bare, &full], &["abnormal_hr_events"]);
    let backward = store_in_order(&[&full, &bare], &["abnormal_hr_events"]);
    assert_eq!(forward, backward);
    assert_eq!(forward[0].len(), 1);
    assert!(forward[0][0].contains("|115|7|"), "{:?}", forward[0]);
}

#[test]
fn three_overlapping_abnormal_alert_files_give_one_row_in_every_order() {
    let alert = |threshold: Option<u32>, note: &str| {
        let mut e = json!({ "calendarDate": "2024-03-09", "abnormalHrEventGMT": "2024-03-09T02:05:00.0",
            "abnormalHrValue": 124, "note": note });
        if let Some(t) = threshold {
            e["abnormalHrThresholdValue"] = json!(t);
        }
        serde_json::to_vec(&json!([e])).unwrap()
    };
    let (a, b, c) = (
        alert(Some(180), "a"),
        alert(Some(190), "b"),
        alert(None, "c"),
    );
    let files: [&[u8]; 3] = [&a, &b, &c];
    let first = store_in_order(&files, &["abnormal_hr_events"]);
    for order in [[0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]] {
        let shuffled = order.map(|i| files[i]);
        assert_eq!(
            store_in_order(&shuffled, &["abnormal_hr_events"]),
            first,
            "{order:?}"
        );
    }
    assert_eq!(first[0].len(), 1);
    assert!(!first[0][0].contains("|NULL|NULL|"), "{:?}", first[0]);
}
