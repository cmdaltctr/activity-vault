//! Schema, parsing and unknown-field tests for the health MCP inputs.

use serde_json::json;

use super::*;
use crate::mcp::params::{assert_refuses_field, property_names, schema_denies_extra_fields};

fn range_input(range: &str) -> TrainingFitnessInput {
    TrainingFitnessInput {
        profile_id: String::new(),
        range: range.into(),
        start_date: None,
        end_date: "2024-03-02".into(),
        sport: None,
    }
}

fn steps_input(grouping: Option<&str>) -> StepsInput {
    StepsInput {
        profile_id: String::new(),
        range: "days7".into(),
        start_date: None,
        end_date: "2024-03-02".into(),
        grouping: grouping.map(str::to_owned),
    }
}

#[test]
fn only_the_training_tool_offers_a_sport() {
    assert_eq!(
        property_names::<SleepRangeInput>(),
        ["end_date", "profile_id", "range", "start_date"]
    );
    assert_eq!(
        property_names::<TrainingFitnessInput>(),
        ["end_date", "profile_id", "range", "sport", "start_date"]
    );
    assert_eq!(
        property_names::<HeartRateInput>(),
        ["end_date", "profile_id", "range", "start_date"]
    );
    assert_eq!(
        property_names::<AbnormalHrInput>(),
        ["end_date", "profile_id", "start_date"]
    );
    assert_eq!(
        property_names::<StepsInput>(),
        ["end_date", "grouping", "profile_id", "range", "start_date"]
    );
    assert_eq!(
        property_names::<PersonalRecordsInput>(),
        ["period", "profile_id", "reference_date", "sport_group"]
    );
    assert_eq!(
        property_names::<HydrationInput>(),
        ["end_date", "profile_id", "range", "start_date"]
    );
    assert_eq!(
        property_names::<FitnessLibraryInput>(),
        ["include", "profile_id"]
    );
}

#[test]
fn health_inputs_refuse_unknown_or_misnamed_fields() {
    let range = |extra: &str| json!({ "profile_id": "p", "range": "days7", "end_date": "2024-03-02", extra: "x" });
    assert_refuses_field::<SleepRangeInput>(range("startDate"), "startDate");
    assert_refuses_field::<TrainingFitnessInput>(range("sport_key"), "sport_key");
    assert_refuses_field::<HeartRateInput>(range("from"), "from");
    assert_refuses_field::<StepsInput>(range("group"), "group");
    assert_refuses_field::<HydrationInput>(range("to"), "to");
    assert_refuses_field::<AbnormalHrInput>(
        json!({ "profile_id": "p", "start_date": "a", "end_date": "b", "range": "all" }),
        "range",
    );
    assert_refuses_field::<PersonalRecordsInput>(
        json!({
            "profile_id": "p", "sport_group": "running", "period": "year1",
            "reference_date": "2024-03-02", "referenceDate": "2024-03-02"
        }),
        "referenceDate",
    );
    assert_refuses_field::<FitnessLibraryInput>(
        json!({ "profile_id": "p", "sections": ["gear"] }),
        "sections",
    );
    assert!(schema_denies_extra_fields::<SleepRangeInput>());
    assert!(schema_denies_extra_fields::<TrainingFitnessInput>());
    assert!(schema_denies_extra_fields::<HeartRateInput>());
    assert!(schema_denies_extra_fields::<AbnormalHrInput>());
    assert!(schema_denies_extra_fields::<StepsInput>());
    assert!(schema_denies_extra_fields::<PersonalRecordsInput>());
    assert!(schema_denies_extra_fields::<HydrationInput>());
    assert!(schema_denies_extra_fields::<FitnessLibraryInput>());
    let steps: StepsInput = serde_json::from_value(json!({
        "profile_id": "p", "range": "custom", "start_date": "2024-01-01",
        "end_date": "2024-03-02", "grouping": "weekly"
    }))
    .unwrap();
    assert_eq!(steps.grouping.as_deref(), Some("weekly"));
}

#[test]
fn range_input_names_each_health_range() {
    for (name, range) in [
        ("day1", HealthRange::Day1),
        ("days7", HealthRange::Days7),
        ("weeks4", HealthRange::Weeks4),
        ("year1", HealthRange::Year1),
        ("all", HealthRange::All),
        (" Custom ", HealthRange::Custom),
    ] {
        assert_eq!(range_input(name).parsed_range(), Ok(range));
    }
    let error = range_input("week").parsed_range().unwrap_err();
    assert!(error.starts_with("Unknown range"), "{error}");
    let sleep = SleepRangeInput {
        profile_id: String::new(),
        range: "Year1".into(),
        start_date: None,
        end_date: "2024-03-02".into(),
    };
    assert_eq!(sleep.parsed_range(), Ok(HealthRange::Year1));
}

#[test]
fn steps_grouping_resolves_auto_explicit_and_errors() {
    for (range, expected) in [
        (HealthRange::Day1, StepsGrouping::Daily),
        (HealthRange::Days7, StepsGrouping::Daily),
        (HealthRange::Weeks4, StepsGrouping::Daily),
        (HealthRange::Year1, StepsGrouping::Weekly),
        (HealthRange::All, StepsGrouping::Weekly),
        (HealthRange::Custom, StepsGrouping::Weekly),
    ] {
        assert_eq!(steps_input(None).parsed_grouping(range), Ok(expected));
        assert_eq!(
            steps_input(Some(" Auto ")).parsed_grouping(range),
            Ok(expected)
        );
    }
    assert_eq!(
        steps_input(Some("daily")).parsed_grouping(HealthRange::Year1),
        Ok(StepsGrouping::Daily)
    );
    assert_eq!(
        steps_input(Some("WEEKLY")).parsed_grouping(HealthRange::Days7),
        Ok(StepsGrouping::Weekly)
    );
    assert_eq!(
        steps_input(Some("monthly")).parsed_grouping(HealthRange::Days7),
        Ok(StepsGrouping::Monthly)
    );
    assert_eq!(
        steps_input(Some("hourly")).parsed_grouping(HealthRange::Days7),
        Err("Unknown grouping. Use auto, daily, weekly or monthly.".to_owned())
    );
}

#[test]
fn personal_records_parses_builtin_dynamic_and_periods() {
    let make = |sport_group: &str, period: &str| PersonalRecordsInput {
        profile_id: String::new(),
        sport_group: sport_group.into(),
        period: period.into(),
        reference_date: "2026-06-01".into(),
    };
    for (raw, expected) in [
        ("steps", RecordSportGroup::Steps),
        ("Running", RecordSportGroup::Running),
        ("cycling", RecordSportGroup::Cycling),
        ("pool_swimming", RecordSportGroup::PoolSwimming),
        ("strength", RecordSportGroup::Strength),
        ("yoga", RecordSportGroup::Yoga),
        (" Hiking ", RecordSportGroup::Sport("hiking".into())),
        // Any case reaches the query as `transition`, which has no records (design D2).
        ("Transition", RecordSportGroup::Sport("transition".into())),
    ] {
        assert_eq!(make(raw, "year1").parsed_sport_group(), Ok(expected));
    }
    assert!(make("   ", "year1").parsed_sport_group().is_err());

    for (raw, expected) in [
        ("weeks12", RecordPeriod::Weeks12),
        ("months6", RecordPeriod::Months6),
        ("YEAR1", RecordPeriod::Year1),
        (" all_time ", RecordPeriod::AllTime),
    ] {
        assert_eq!(make("running", raw).parsed_period(), Ok(expected));
    }
    assert_eq!(
        make("running", "month1").parsed_period(),
        Err("Unknown period. Use weeks12, months6, year1 or all_time.".to_owned())
    );
}

#[test]
fn fitness_library_include_parses_sections_and_rejects_empty_or_unknown() {
    let all = FitnessLibraryInput {
        profile_id: String::new(),
        include: None,
    };
    assert_eq!(all.parsed_include(), Ok(None));

    let selected = FitnessLibraryInput {
        profile_id: String::new(),
        include: Some(vec![
            "gear".into(),
            " Imported_Workouts ".into(),
            "training_plans".into(),
            "weekly_reports".into(),
        ]),
    };
    assert_eq!(
        selected.parsed_include(),
        Ok(Some(vec![
            FitnessLibrarySection::Gear,
            FitnessLibrarySection::ImportedWorkouts,
            FitnessLibrarySection::TrainingPlans,
            FitnessLibrarySection::WeeklyReports,
        ]))
    );

    let empty = FitnessLibraryInput {
        profile_id: String::new(),
        include: Some(vec![]),
    };
    assert_eq!(
        empty.parsed_include(),
        Err("Choose at least one fitness library section to include.".to_owned())
    );

    let unknown = FitnessLibraryInput {
        profile_id: String::new(),
        include: Some(vec!["shoes".into()]),
    };
    assert!(
        unknown
            .parsed_include()
            .unwrap_err()
            .starts_with("Unknown fitness library section")
    );
}
