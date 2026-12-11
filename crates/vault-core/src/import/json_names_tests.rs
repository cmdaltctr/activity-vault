use super::*;

/// An email-like prefix built at run time: the privacy check refuses email addresses in
/// tracked files.
fn email() -> String {
    format!("runner.one{}example.invalid", '@')
}

#[test]
fn every_allowlisted_pattern_is_accepted_in_any_letter_case() {
    for name in [
        "2024-01-01_2024-04-10_1000001_sleepData.json",
        "1000001_AbnormalHrEvents.json",
        "ActivityVo2Max_2024-01-01_2024-04-01.json",
        "MetricsMaxMetData_2024-01-01_2024-04-01.json",
        "TrainingHistory_2024-01-01_2024-04-01.json",
        "HydrationLogFile_2024-03-01_2024-03-05.json",
        "1000001_gear.json",
        "1000001_workout.json",
        "1000001_trainingPlan.json",
        "1000001_weekly_training_report.json",
        "X_SLEEPDATA.JSON",
        "hydrationlogfile_1.Json",
    ] {
        assert!(is_allowlisted_json(name), "{name} must be allowed");
    }
}

#[test]
fn other_json_files_are_refused() {
    for name in [
        "user_profile.json",
        "1000001_userSettings.json",
        "sleepData.json",
        "_sleepData.json",
        "ActivityVo2Max.json",
        "ActivityVo2Max_.json",
        "1000001_sleepData.json.bak",
        "1000001_sleepData.txt",
        "notes_gear.jsonl",
        "",
    ] {
        assert!(!is_allowlisted_json(name), "{name} must be refused");
    }
}

#[test]
fn an_email_and_its_index_are_stripped_before_the_canonical_suffix() {
    let raw = format!("{}_0_sleepData.json", email());
    assert_eq!(
        sanitise_json_source_name(&raw).as_deref(),
        Some("sleepData.json")
    );
    let raw = format!("{}_workout.json", email());
    assert_eq!(
        sanitise_json_source_name(&raw).as_deref(),
        Some("workout.json")
    );
}

#[test]
fn numeric_account_prefixes_are_stripped_and_date_windows_kept() {
    for (raw, clean) in [
        ("1000001_gear.json", "gear.json"),
        (
            "2024-02-01_2024-03-02_1000001_sleepData.json",
            "2024-02-01_2024-03-02_sleepData.json",
        ),
        (
            "1000001_WEEKLY_TRAINING_REPORT.JSON",
            "weekly_training_report.json",
        ),
        (
            "ActivityVo2Max_2025-01-01_2025-04-01.json",
            "ActivityVo2Max_2025-01-01_2025-04-01.json",
        ),
        ("TrainingHistory_1000001.json", "TrainingHistory.json"),
        (
            "hydrationlogfile_2024-03-01.json",
            "HydrationLogFile_2024-03-01.json",
        ),
    ] {
        assert_eq!(
            sanitise_json_source_name(raw).as_deref(),
            Some(clean),
            "{raw}"
        );
    }
}

#[test]
fn an_email_in_a_prefix_pattern_name_is_dropped() {
    let raw = format!("MetricsMaxMetData_{}_2024-01-01.json", email());
    let clean = sanitise_json_source_name(&raw).unwrap();
    assert_eq!(clean, "MetricsMaxMetData_2024-01-01.json");
    assert!(!clean.contains('@'));
}

#[test]
fn only_real_dashed_dates_survive() {
    for token in ["2024-03-02", "1999-12-31"] {
        assert!(is_date_token(token), "{token}");
    }
    for token in [
        "20240302",
        "2024-3-02",
        "2024-03-0x",
        "1000001",
        "2024_03_02",
        "abcd-ef-gh",
    ] {
        assert!(!is_date_token(token), "{token}");
    }
}

#[test]
fn a_name_that_is_not_allowlisted_has_no_clean_name() {
    assert_eq!(sanitise_json_source_name("user_profile.json"), None);
}
