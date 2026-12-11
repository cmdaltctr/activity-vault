use serde_json::json;

use super::test_support::fixture;
use super::*;

#[test]
fn every_fixture_is_classified_by_its_content() {
    for (file, kind) in [
        (
            "DI-Connect-Wellness/2024-02-01_2024-03-02_1000001_sleepData.json",
            JsonKind::SleepData,
        ),
        (
            "DI-Connect-Wellness/1000001_AbnormalHrEvents.json",
            JsonKind::AbnormalHrEvents,
        ),
        (
            "DI-Connect-Metrics/ActivityVo2Max_2024-01-01_2024-04-01.json",
            JsonKind::ActivityVo2Max,
        ),
        (
            "DI-Connect-Metrics/MetricsMaxMetData_2024-01-01_2024-04-01.json",
            JsonKind::MetricsMaxMetData,
        ),
        (
            "DI-Connect-Metrics/TrainingHistory_2024-01-01_2024-04-01.json",
            JsonKind::TrainingHistory,
        ),
        (
            "DI-Connect-Aggregator/HydrationLogFile_2024-03-01_2024-03-05.json",
            JsonKind::HydrationLog,
        ),
        ("DI-Connect-Fitness/1000001_gear.json", JsonKind::Gear),
        ("DI-Connect-Fitness/1000001_workout.json", JsonKind::Workout),
        (
            "DI-Connect-Fitness/1000001_trainingPlan.json",
            JsonKind::TrainingPlan,
        ),
        (
            "DI-Connect-Fitness/1000001_weekly_training_report.json",
            JsonKind::WeeklyTrainingReport,
        ),
    ] {
        let value: Value = serde_json::from_slice(&fixture(file)).unwrap();
        assert_eq!(classify(&value), Some(kind), "{file}");
    }
}

#[test]
fn bare_record_lists_are_classified_without_wrappers() {
    for (value, kind) in [
        (json!([{ "gearPk": 1 }]), JsonKind::Gear),
        (
            json!([{ "workoutName": "a", "workoutSegments": [] }]),
            JsonKind::Workout,
        ),
        (
            json!([{ "trainingPlanId": 1, "trainingStatus": {} }]),
            JsonKind::TrainingPlan,
        ),
        (
            json!([{ "weekStartDate": "2024-03-04" }]),
            JsonKind::WeeklyTrainingReport,
        ),
        (
            json!([{ "vo2MaxValue": 48, "maxMet": 13.7 }]),
            JsonKind::MetricsMaxMetData,
        ),
        (
            json!([{ "vo2MaxValue": 48, "activityId": 1 }]),
            JsonKind::ActivityVo2Max,
        ),
        (
            json!([{ "vo2MaxValue": 48, "timestampGmt": "2024-03-02" }]),
            JsonKind::ActivityVo2Max,
        ),
        (json!([{ "loadTunnelMin": 1 }]), JsonKind::TrainingHistory),
        (
            json!([{ "hydrationSource": "MANUAL" }]),
            JsonKind::HydrationLog,
        ),
        (json!([{ "deepSleepSeconds": 1 }]), JsonKind::SleepData),
        (
            json!({ "sleepWindowConfirmationType": "UNCONFIRMED" }),
            JsonKind::SleepData,
        ),
    ] {
        assert_eq!(classify(&value), Some(kind), "{value}");
    }
}

#[test]
fn partial_markers_and_unknown_shapes_are_not_classified() {
    for value in [
        json!([]),
        json!({}),
        json!([{ "displayName": "x" }]),
        json!([{ "abnormalHrEventGMT": "2024-03-05T14:21:00" }]),
        json!([{ "vo2MaxValue": 48 }]),
        json!([{ "workoutSegments": [] }]),
        json!([{ "workoutName": "a" }]),
        json!({ "gear": "not a list" }),
        json!([{ "deepSleepSeconds": null }]),
        json!("text"),
    ] {
        assert_eq!(classify(&value), None, "{value}");
    }
}

#[test]
fn malformed_empty_and_unusable_files_are_told_apart() {
    assert_eq!(classify_and_parse(b"{not json"), JsonParse::Malformed);
    assert_eq!(classify_and_parse(b""), JsonParse::Malformed);
    assert_eq!(classify_and_parse(b"[]"), JsonParse::NotSupported);
    assert_eq!(classify_and_parse(br#"[{"x":1}]"#), JsonParse::NotSupported);
    // A sleep file whose records all lack a date has nothing to store.
    assert_eq!(
        classify_and_parse(br#"[{"deepSleepSeconds":60}]"#),
        JsonParse::NotSupported
    );
}

#[test]
fn parsed_files_report_their_record_count() {
    let parsed = super::test_support::parsed(&fixture(
        "DI-Connect-Fitness/1000001_weekly_training_report.json",
    ));
    assert_eq!(parsed.len(), 2);
    assert!(!parsed.is_empty());
}

#[test]
fn keeps_new_replaces_only_a_lower_stored_rank() {
    assert!(keeps_new(None, &1));
    assert!(keeps_new(Some(1), &2));
    assert!(!keeps_new(Some(2), &2));
    assert!(!keeps_new(Some(3), &2));
}

#[test]
fn the_import_result_has_the_ui_file_result_shape() {
    let saved = JsonImportResult::Saved {
        outcome: SaveOutcome::Imported,
    };
    assert_eq!(
        serde_json::to_value(saved).unwrap(),
        json!({ "kind": "saved", "outcome": "imported" })
    );
    assert_eq!(
        serde_json::to_value(JsonImportResult::NotActivity).unwrap(),
        json!({ "kind": "not_activity" })
    );
    assert_eq!(
        serde_json::to_value(JsonImportResult::Damaged { reason: "x".into() }).unwrap(),
        json!({ "kind": "damaged", "reason": "x" })
    );
}

#[test]
fn vo2_max_with_any_timestamp_key_and_measured_only_hydration_are_classified() {
    for key in [
        "timestampGmt",
        "timestampGMT",
        "timestamp",
        "updateTimestamp",
    ] {
        let file =
            json!([{ "vo2MaxValue": 52.0, key: "2024-03-01T08:00:00.0", "sport": "RUNNING" }]);
        assert_eq!(classify(&file), Some(JsonKind::ActivityVo2Max), "{key}");
    }
    let by_activity = json!([{ "vo2MaxValue": 52.0, "activityId": 7 }]);
    assert_eq!(classify(&by_activity), Some(JsonKind::ActivityVo2Max));
    let no_time = json!([{ "vo2MaxValue": 52.0, "sport": "RUNNING" }]);
    assert_eq!(classify(&no_time), None);
    let measured = json!([{ "calendarDate": "2024-03-01", "measuredSweatLossInML": 400.0 }]);
    assert_eq!(classify(&measured), Some(JsonKind::HydrationLog));
}
