use serde_json::json;

use super::*;

fn obj(value: Value) -> Obj {
    value.as_object().unwrap().clone()
}

#[test]
fn times_in_text_and_epoch_forms_give_the_same_seconds() {
    let expected = 1_709_334_000; // 2024-03-01T23:00:00Z
    let o = obj(json!({
        "iso": "2024-03-01T23:00:00.0",
        "z": "2024-03-01T23:00:00Z",
        "space": "2024-03-01 23:00:00",
        "short": "2024-03-01T23:00",
        "offset": "2024-03-02T07:00:00+08:00",
        "negative": "2024-03-01T18:00:00-05:00",
        "millis": 1_709_334_000_000_i64,
        "seconds": 1_709_334_000,
    }));
    for key in [
        "iso", "z", "space", "short", "offset", "negative", "millis", "seconds",
    ] {
        assert_eq!(utc_seconds(&o, &[key]), Some(expected), "{key}");
    }
    assert_eq!(parse_utc("2024-03-01"), Some(1_709_251_200));
}

#[test]
fn offsets_and_clock_limits_are_exact() {
    let midnight = 1_709_251_200;
    // A +05:30 clock is 5 h 30 min ahead of UTC; -02:15 is 2 h 15 min behind.
    assert_eq!(parse_utc("2024-03-01T05:30:00+05:30"), Some(midnight));
    assert_eq!(
        parse_utc("2024-03-01T00:00:00-02:15"),
        Some(midnight + 8100)
    );
    // The last valid second of each field, and a leap second.
    assert_eq!(
        parse_utc("2024-03-01T23:59:59"),
        Some(midnight + 23 * 3600 + 59 * 60 + 59)
    );
    assert_eq!(parse_utc("2024-03-01T00:00:60"), Some(midnight + 60));
    assert_eq!(parse_utc("2024-03-01T00:00:61"), None);
    assert_eq!(parse_utc("2024-03-01T00:60:00"), None);
}

#[test]
fn bad_times_are_none() {
    for text in [
        "",
        "2024-13-01T00:00:00",
        "2024-03-01X23:00:00",
        "2024-03-01T24:00:00",
        "2024-03-01T23:61:00",
        "2024-03-01T23:00:00:00",
        "2024-03-01Tab:00:00",
        "yesterday",
    ] {
        assert_eq!(parse_utc(text), None, "{text}");
    }
    let o = obj(json!({ "flag": true, "missing": null }));
    assert_eq!(utc_seconds(&o, &["flag", "missing", "absent"]), None);
}

#[test]
fn the_first_key_with_a_time_wins() {
    let o = obj(json!({ "b": "2024-03-01T00:00:00", "c": 5 }));
    assert_eq!(utc_seconds(&o, &["a", "b", "c"]), Some(1_709_251_200));
}

#[test]
fn records_unwrap_every_known_shape() {
    let top = json!([{ "a": 1 }, { "a": 2 }, 3]);
    assert_eq!(records(&top, &["gear"]).len(), 2);
    let wrapped = json!({ "workoutList": [{ "a": 1 }, "x"] });
    assert_eq!(records(&wrapped, &["workoutList"]).len(), 1);
    let array_of_wrappers = json!([{ "gear": [{ "a": 1 }, { "a": 2 }] }, { "gear": [{ "a": 3 }] }]);
    assert_eq!(records(&array_of_wrappers, &["gear"]).len(), 3);
    let wrapper_not_a_list = json!({ "gear": 5 });
    assert!(records(&wrapper_not_a_list, &["gear"]).is_empty());
    let single = json!({ "a": 1 });
    assert_eq!(records(&single, &[]).len(), 1);
    assert!(records(&json!("text"), &[]).is_empty());
}

#[test]
fn numbers_texts_and_flags_accept_garmin_variants() {
    let o = obj(json!({
        "n": 4.6, "s": " 12.5 ", "neg": -3, "inf": "inf", "big": 1.0e20,
        "t": "  hi ", "empty": " ", "code": 7, "yes": true, "one": 1, "zero": 0, "text_true": "TRUE",
    }));
    assert_eq!(number(&o, "n"), Some(4.6));
    assert_eq!(number(&o, "s"), Some(12.5));
    assert_eq!(number(&o, "t"), None);
    assert_eq!(number(&o, "inf"), None);
    assert_eq!(non_negative(&o, "neg"), None);
    assert_eq!(non_negative(&o, "zero"), Some(0.0));
    assert_eq!(integer(&o, "n"), Some(5));
    assert_eq!(integer(&o, "big"), None);
    assert_eq!(count(&o, "neg"), None);
    assert_eq!(count(&o, "zero"), Some(0));
    assert_eq!(text(&o, "t").as_deref(), Some("hi"));
    assert_eq!(text(&o, "empty"), None);
    assert_eq!(text(&o, "code"), None);
    assert_eq!(label(&o, "code").as_deref(), Some("7"));
    assert_eq!(label(&o, "t").as_deref(), Some("hi"));
    assert!(flag(&o, "yes") && flag(&o, "one") && flag(&o, "text_true"));
    assert!(!flag(&o, "zero") && !flag(&o, "missing") && !flag(&o, "t"));
}

#[test]
fn dates_come_from_text_or_epoch() {
    let o = obj(json!({
        "d": "2024-03-02", "dt": "2024-03-02T06:00:00.0", "bad": "2024-02-30",
        "ms": 1_709_359_200_000_i64, "short": "2024",
    }));
    assert_eq!(date(&o, "d").as_deref(), Some("2024-03-02"));
    assert_eq!(date(&o, "dt").as_deref(), Some("2024-03-02"));
    assert_eq!(date(&o, "ms").as_deref(), Some("2024-03-02"));
    assert_eq!(date(&o, "bad"), None);
    assert_eq!(date(&o, "short"), None);
    assert_eq!(utc_date(1_709_359_200).as_deref(), Some("2024-03-02"));
    assert_eq!(utc_date(-1).as_deref(), Some("1969-12-31"));
}

/// Unix seconds of 0001-01-01T00:00:00Z and 9999-12-31T23:59:59Z.
const FIRST_SECOND: i64 = -62_135_596_800;
const LAST_SECOND: i64 = 253_402_300_799;

#[test]
fn the_most_negative_epoch_number_is_none_not_an_overflow() {
    let o = obj(json!({ "t": i64::MIN }));
    assert_eq!(utc_seconds(&o, &["t"]), None);
    assert_eq!(date(&o, "t"), None);
    // The milliseconds threshold itself reads as milliseconds, on both signs.
    let o = obj(json!({ "ms": 100_000_000_000_i64, "neg_ms": -100_000_000_000_i64 }));
    assert_eq!(utc_seconds(&o, &["ms"]), Some(100_000_000));
    assert_eq!(utc_seconds(&o, &["neg_ms"]), Some(-100_000_000));
}

#[test]
fn times_and_dates_outside_years_1_to_9999_are_none() {
    let o = obj(json!({
        "max": i64::MAX,
        "far_ms": 300_000_000_000_000_000_i64,
        "before_year_1": FIRST_SECOND - 1,
        "first": FIRST_SECOND,
        "last_ms": LAST_SECOND * 1000 + 999,
        "past_ms": (LAST_SECOND + 1) * 1000,
    }));
    for key in ["max", "far_ms", "before_year_1", "past_ms"] {
        assert_eq!(utc_seconds(&o, &[key]), None, "{key}");
        assert_eq!(date(&o, key), None, "{key}");
    }
    assert_eq!(utc_seconds(&o, &["first"]), Some(FIRST_SECOND));
    assert_eq!(date(&o, "first").as_deref(), Some("0001-01-01"));
    assert_eq!(utc_seconds(&o, &["last_ms"]), Some(LAST_SECOND));
    assert_eq!(date(&o, "last_ms").as_deref(), Some("9999-12-31"));
    // An unstorable time is absent, so the next key is read.
    assert_eq!(utc_seconds(&o, &["far_ms", "first"]), Some(FIRST_SECOND));
    // An offset can push a valid text date over either edge.
    assert_eq!(parse_utc("0001-01-01T00:00:00Z"), Some(FIRST_SECOND));
    assert_eq!(parse_utc("0001-01-01T00:00:00+00:01"), None);
    assert_eq!(parse_utc("9999-12-31T23:59:59Z"), Some(LAST_SECOND));
    assert_eq!(parse_utc("9999-12-31T23:59:59-00:01"), None);
    assert_eq!(utc_date(FIRST_SECOND).as_deref(), Some("0001-01-01"));
    assert_eq!(utc_date(LAST_SECOND).as_deref(), Some("9999-12-31"));
    assert_eq!(utc_date(FIRST_SECOND - 1), None);
    assert_eq!(utc_date(LAST_SECOND + 1), None);
}

#[test]
fn nested_text_sport_and_keys() {
    let o = obj(json!({ "sportType": { "sportTypeKey": "running" }, "sport": "RUNNING" }));
    assert_eq!(
        nested_text(&o, &["sportType", "sportTypeKey"]).as_deref(),
        Some("running")
    );
    assert_eq!(nested_text(&o, &["sportType", "missing"]), None);
    assert_eq!(nested_text(&o, &["sport", "x"]), None);
    assert_eq!(sport(&o, "sport").as_deref(), Some("running"));
    let key = hashed_key(&["a", "b"]);
    assert_eq!(key.len(), 18);
    assert!(key.starts_with("h:"));
    assert_ne!(key, hashed_key(&["ab", ""]));
    assert_eq!(key, hashed_key(&["a", "b"]));
}

#[test]
fn ranks_order_missing_first_and_keep_thousandths() {
    assert!(rank_of(None) < rank_of(Some(0.0)));
    assert!(rank_of(Some(1.0)) < rank_of(Some(1.001)));
    assert_eq!(rank_of(Some(2.5)), 2500);
}

#[test]
fn any_has_ignores_nulls() {
    let a = obj(json!({ "x": null }));
    let b = obj(json!({ "y": 1 }));
    assert!(!any_has(&[&a], "x"));
    assert!(any_has(&[&a, &b], "y"));
}

#[test]
fn signed_or_out_of_range_clock_and_offset_parts_are_none() {
    for text in [
        "2024-03-02T01:-5:00Z",
        "2024-03-02T-1:05:00Z",
        "2024-03-02T01:05:-1Z",
        "2024-03-02T+1:05:00Z",
        "2024-03-02T10:00:00+99:99",
        "2024-03-02T10:00:00+24:00",
        "2024-03-02T10:00:00+05:60",
        "2024-03-02T10:00:00+-5:00",
        "2024-03-02T10:00:00+05:",
    ] {
        assert_eq!(parse_utc(text), None, "{text}");
    }
    // The largest offsets still parse.
    assert_eq!(parse_utc("2024-03-02T23:59:00+23:59"), Some(1_709_337_600));
    assert_eq!(
        parse_utc("2024-03-01T00:00:00-23:59"),
        Some(1_709_251_200 + 86_340)
    );
}
