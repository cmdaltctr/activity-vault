//! Read-parity tests for health, personal records, monthly distance, fitness library and
//! training calendar agent queries.

use std::collections::BTreeSet;

use super::fixture::{Vault, sample_workout, seed_json};
use super::{FitnessLibrarySection, ScheduleWorkoutAction};
use crate::Error;
use crate::calendar::SetCalendarEntryInput;
use crate::domain::AgentAccess;
use crate::hidden_workouts::hide_workouts;
use crate::queries::test_support::{Seed, insert, utc};
use crate::queries::{
    HealthRange, RecordPeriod, RecordSportGroup, StepsGrouping, get_heart_rate_summary,
    get_hydration_summary, get_personal_records, get_steps_summary, list_abnormal_hr_events,
    list_calendar_activities, list_gear, list_imported_training_plans, list_imported_workouts,
    list_weekly_training_reports, monthly_distance,
};

const LIBRARY_FILES: [&str; 4] = [
    "DI-Connect-Fitness/1000001_gear.json",
    "DI-Connect-Fitness/1000001_workout.json",
    "DI-Connect-Fitness/1000001_trainingPlan.json",
    "DI-Connect-Fitness/1000001_weekly_training_report.json",
];

#[test]
fn heart_rate_and_steps_summaries_match_app_at_stats() {
    let vault = Vault::new();
    let id = vault.profile("A", AgentAccess::Stats);
    let app = vault.app_db(id);
    app.execute(
        "INSERT INTO monitoring_days (local_date, steps, distance_m, resting_hr, min_hr, max_hr) \
         VALUES ('2026-03-06', 8200, 6100.0, 50, 48, 142), \
                ('2026-03-07', 10500, 7900.0, 52, 49, 154)",
        [],
    )
    .unwrap();
    app.execute(
        "INSERT INTO monitoring_hr_samples (local_date, minute_of_day, heart_rate) \
         VALUES ('2026-03-07', 480, 58), ('2026-03-07', 720, 96)",
        [],
    )
    .unwrap();
    app.execute(
        "INSERT INTO monitoring_step_buckets (local_date, hour_of_day, steps) \
         VALUES ('2026-03-07', 8, 3200), ('2026-03-07', 12, 4100)",
        [],
    )
    .unwrap();

    let profile = id.to_string();
    for range in [HealthRange::Day1, HealthRange::Days7, HealthRange::All] {
        let hr = vault
            .agent
            .heart_rate_summary(&profile, range, None, "2026-03-07")
            .unwrap();
        assert_eq!(
            hr,
            get_heart_rate_summary(&app, range, None, "2026-03-07").unwrap()
        );
        assert!(!hr.points.is_empty());

        let steps = vault
            .agent
            .steps_summary(&profile, range, None, "2026-03-07", StepsGrouping::Daily)
            .unwrap();
        assert_eq!(
            steps,
            get_steps_summary(&app, range, None, "2026-03-07", StepsGrouping::Daily).unwrap()
        );
        assert!(steps.total_steps > 0);
    }
}

#[test]
fn abnormal_hr_events_match_app_and_omit_device_serial() {
    let vault = Vault::new();
    let id = vault.profile("A", AgentAccess::Stats);
    seed_json(
        &vault,
        id,
        &["DI-Connect-Wellness/1000001_AbnormalHrEvents.json"],
    );
    let app = vault.app_db(id);
    let profile = id.to_string();

    let events = vault
        .agent
        .abnormal_hr_events(&profile, "2024-03-01", "2024-03-31")
        .unwrap();
    assert_eq!(events.len(), 2);
    assert_eq!(
        events,
        list_abnormal_hr_events(&app, "2024-03-01", "2024-03-31").unwrap()
    );

    let text = serde_json::to_string(&events).unwrap();
    assert!(!text.contains("3999000001"), "device serial leaked: {text}");
    assert!(!text.contains("1000001"), "account id leaked: {text}");
}

#[test]
fn personal_records_match_app_including_dynamic_extra_tabs() {
    let vault = Vault::new();
    let id = vault.profile("A", AgentAccess::Stats);
    let app = vault.app_db(id);

    let mut run = Seed::new("running", utc("2024-05-10 07:00"), 0);
    run.distance = Some(5200.0);
    run.moving = Some(1400.0);
    let run_id = insert(&app, &run);
    app.execute(
        "INSERT INTO activity_efforts (activity_id, sport_group, category, duration_s, distance_m, value) \
         VALUES (?1, 'running', '5k', 1320.0, 5000.0, 1320.0)",
        [run_id],
    )
    .unwrap();

    let mut hike = Seed::new("hiking", utc("2024-05-12 09:00"), 0);
    hike.distance = Some(12_400.0);
    hike.moving = Some(10_800.0);
    hike.ascent = Some(640.0);
    insert(&app, &hike);

    let profile = id.to_string();
    let running = vault
        .agent
        .personal_records(
            &profile,
            RecordSportGroup::Running,
            RecordPeriod::AllTime,
            "2024-06-01",
        )
        .unwrap();
    assert_eq!(
        running,
        get_personal_records(
            &app,
            RecordSportGroup::Running,
            RecordPeriod::AllTime,
            "2024-06-01",
        )
        .unwrap()
    );
    assert!(running.tab_counts.running > 0);
    assert_eq!(running.extra_tabs.len(), 1);
    assert_eq!(running.extra_tabs[0].sport, "hiking");

    let hiking = vault
        .agent
        .personal_records(
            &profile,
            RecordSportGroup::Sport("hiking".into()),
            RecordPeriod::AllTime,
            "2024-06-01",
        )
        .unwrap();
    assert_eq!(
        hiking,
        get_personal_records(
            &app,
            RecordSportGroup::Sport("hiking".into()),
            RecordPeriod::AllTime,
            "2024-06-01",
        )
        .unwrap()
    );
    assert!(hiking.records.iter().any(|r| r.value.is_some()));
}

#[test]
fn hydration_summary_and_monthly_distance_match_app_at_stats() {
    let vault = Vault::new();
    let id = vault.profile("A", AgentAccess::Stats);
    seed_json(
        &vault,
        id,
        &[
            "DI-Connect-Aggregator/HydrationLogFile_2024-03-01_2024-03-05.json",
            "DI-Connect-Aggregator/HydrationLogFile_2024-03-03_2024-03-07.json",
        ],
    );
    let app = vault.app_db(id);
    insert(&app, &Seed::new("running", utc("2024-02-15 08:00"), 0));
    insert(&app, &Seed::new("cycling", utc("2024-03-10 08:00"), 0));
    let mut yoga = Seed::new("yoga", utc("2024-03-11 08:00"), 0);
    yoga.distance = None;
    insert(&app, &yoga);

    let profile = id.to_string();
    let hydration = vault
        .agent
        .hydration_summary(&profile, HealthRange::Weeks4, None, "2024-03-07")
        .unwrap();
    assert!(hydration.has_data);
    assert!(hydration.days > 0);
    assert_eq!(
        hydration,
        get_hydration_summary(&app, HealthRange::Weeks4, None, "2024-03-07").unwrap()
    );

    let monthly = vault.agent.monthly_distance(&profile, 2024).unwrap();
    assert_eq!(monthly, monthly_distance(&app, 2024).unwrap());
    assert_eq!(monthly.len(), 2);
}

#[test]
fn fitness_library_supports_all_and_partial_sections_hidden_workouts_and_empty_error() {
    let vault = Vault::new();
    let id = vault.profile("A", AgentAccess::Stats);
    seed_json(&vault, id, &LIBRARY_FILES);
    let app = vault.app_db(id);
    let profile = id.to_string();

    let full = vault.agent.fitness_library(&profile, None).unwrap();
    assert_eq!(full.gear.as_ref().unwrap(), &list_gear(&app).unwrap());
    assert_eq!(
        full.imported_workouts.as_ref().unwrap(),
        &list_imported_workouts(&app, &BTreeSet::new()).unwrap()
    );
    assert_eq!(
        full.training_plans.as_ref().unwrap(),
        &list_imported_training_plans(&app).unwrap()
    );
    assert_eq!(
        full.weekly_reports.as_ref().unwrap(),
        &list_weekly_training_reports(&app).unwrap()
    );
    assert_eq!(full.imported_workouts.as_ref().unwrap().len(), 2);

    // Partial include omits unrequested sections from JSON.
    let subset = vault
        .agent
        .fitness_library(
            &profile,
            Some(&[
                FitnessLibrarySection::Gear,
                FitnessLibrarySection::ImportedWorkouts,
            ]),
        )
        .unwrap();
    assert!(subset.gear.is_some());
    assert!(subset.imported_workouts.is_some());
    assert!(subset.training_plans.is_none());
    assert!(subset.weekly_reports.is_none());

    let json = serde_json::to_value(&subset).unwrap();
    let obj = json.as_object().unwrap();
    assert!(obj.contains_key("gear"));
    assert!(obj.contains_key("importedWorkouts"));
    assert!(!obj.contains_key("trainingPlans"));
    assert!(!obj.contains_key("weeklyReports"));

    // Hidden imported workouts are filtered out.
    let first_key = full.imported_workouts.as_ref().unwrap()[0]
        .workout_key
        .clone();
    hide_workouts(&vault.paths(), id, std::slice::from_ref(&first_key)).unwrap();
    let filtered = vault
        .agent
        .fitness_library(&profile, Some(&[FitnessLibrarySection::ImportedWorkouts]))
        .unwrap();
    let workouts = filtered.imported_workouts.unwrap();
    assert_eq!(workouts.len(), 1);
    assert_ne!(workouts[0].workout_key, first_key);

    // Empty include list is refused.
    let empty = vault.agent.fitness_library(&profile, Some(&[]));
    assert!(matches!(empty, Err(Error::InvalidInput(_))), "{empty:?}");
}

#[test]
fn training_calendar_reads_without_db_filters_dates_and_validates_inputs() {
    let vault = Vault::new();
    let id = vault.profile_without_db("A", AgentAccess::Stats);
    vault.enable_workout_writes(id);
    let profile = id.to_string();

    // Empty calendar works with no database file and creates none.
    let empty = vault
        .agent
        .training_calendar(&profile, None, None, false)
        .unwrap();
    assert!(empty.templates.is_empty());
    assert!(empty.entries.is_empty());
    assert!(empty.activities.is_none());
    assert!(!vault.paths().database(id).exists());
    let empty_json = serde_json::to_value(&empty).unwrap();
    assert!(!empty_json.as_object().unwrap().contains_key("activities"));

    let tpl = vault
        .agent
        .save_workout(
            &profile,
            sample_workout("Intervals", "running", "Keep steady"),
        )
        .unwrap();
    vault
        .agent
        .schedule_workout(
            &profile,
            ScheduleWorkoutAction::Batch {
                template_id: tpl.id.clone(),
                dates: vec![
                    "2026-05-01".into(),
                    "2026-05-10".into(),
                    "2026-05-20".into(),
                ],
                route_id: None,
                clear_route: false,
            },
        )
        .unwrap();

    // Inclusive date filtering with from, to, or both — still never opens activities.db.
    let mid = vault
        .agent
        .training_calendar(&profile, Some("2026-05-05"), Some("2026-05-15"), false)
        .unwrap();
    assert_eq!(mid.templates.len(), 1);
    assert_eq!(mid.entries.len(), 1);
    assert_eq!(mid.entries[0].date, "2026-05-10");
    assert!(mid.activities.is_none());
    assert!(!vault.paths().database(id).exists());

    let single_day = vault
        .agent
        .training_calendar(&profile, Some("2026-05-10"), Some("2026-05-10"), false)
        .unwrap();
    assert_eq!(single_day.entries.len(), 1);
    assert_eq!(single_day.entries[0].date, "2026-05-10");

    let from_only = vault
        .agent
        .training_calendar(&profile, Some("2026-05-10"), None, false)
        .unwrap();
    let from_dates: Vec<&str> = from_only.entries.iter().map(|e| e.date.as_str()).collect();
    assert_eq!(from_dates, ["2026-05-10", "2026-05-20"]);

    let to_only = vault
        .agent
        .training_calendar(&profile, None, Some("2026-05-10"), false)
        .unwrap();
    let to_dates: Vec<&str> = to_only.entries.iter().map(|e| e.date.as_str()).collect();
    assert_eq!(to_dates, ["2026-05-01", "2026-05-10"]);
}

#[test]
fn training_calendar_rejects_invalid_date_and_activity_filters() {
    let vault = Vault::new();
    let id = vault.profile_without_db("NoDb", AgentAccess::Stats);
    let profile = id.to_string();

    for bad in [
        vault
            .agent
            .training_calendar(&profile, Some("2026-05-20"), Some("2026-05-01"), false),
        vault
            .agent
            .training_calendar(&profile, Some("2026-02-30"), None, false),
        vault
            .agent
            .training_calendar(&profile, None, Some("not-a-date"), false),
        vault.agent.training_calendar(&profile, None, None, true),
        vault
            .agent
            .training_calendar(&profile, Some("2026-05-01"), None, true),
        vault
            .agent
            .training_calendar(&profile, None, Some("2026-05-20"), true),
    ] {
        assert!(matches!(bad, Err(Error::InvalidInput(_))), "{bad:?}");
    }
}

#[test]
fn training_calendar_includes_completed_activities_without_gps() {
    let vault = Vault::new();
    let id = vault.profile("A", AgentAccess::Stats);
    vault.enable_workout_writes(id);
    vault.seed_ride(id, 25);
    let profile = id.to_string();

    let tpl = vault
        .agent
        .save_workout(&profile, sample_workout("Recovery Spin", "cycling", ""))
        .unwrap();
    vault
        .agent
        .schedule_workout(
            &profile,
            ScheduleWorkoutAction::Single(SetCalendarEntryInput {
                id: None,
                template_id: tpl.id,
                date: "2019-06-02".into(),
                route_id: None,
                clear_route: false,
            }),
        )
        .unwrap();

    let view = vault
        .agent
        .training_calendar(&profile, Some("2019-06-01"), Some("2019-06-07"), true)
        .unwrap();
    let app = vault.app_db(id);
    assert_eq!(view.entries.len(), 1);
    assert_eq!(
        view.activities.as_ref().unwrap(),
        &list_calendar_activities(&app, "2019-06-01", "2019-06-07").unwrap()
    );
    assert_eq!(view.activities.as_ref().unwrap().len(), 1);

    let json = serde_json::to_string(&view.activities).unwrap();
    for forbidden in ["lat", "lon", "minLat", "maxLat", "minLon", "maxLon"] {
        assert!(!json.contains(forbidden), "GPS field {forbidden} in {json}");
    }
}
