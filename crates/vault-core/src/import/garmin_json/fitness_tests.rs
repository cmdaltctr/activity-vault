use serde_json::json;

use super::*;
use crate::import::garmin_json::test_support::{
    dump, fixture, store, store_in_order, table_lacks, test_db,
};

const GEAR: &str = "DI-Connect-Fitness/1000001_gear.json";
const WORKOUT: &str = "DI-Connect-Fitness/1000001_workout.json";
const PLAN: &str = "DI-Connect-Fitness/1000001_trainingPlan.json";
const WEEKLY: &str = "DI-Connect-Fitness/1000001_weekly_training_report.json";

fn value(file: &str) -> Value {
    serde_json::from_slice(&fixture(file)).unwrap()
}

fn bytes(value: &Value) -> Vec<u8> {
    serde_json::to_vec(value).unwrap()
}

#[test]
fn gear_keeps_names_dates_and_reported_totals() {
    let gear = parse_gear(&value(GEAR));
    assert_eq!(gear.len(), 2);
    assert_eq!(gear[0].gear_key, "00000000-0000-4000-8000-000000000001");
    assert_eq!(gear[0].display_name.as_deref(), Some("Daily trainer"));
    assert_eq!(gear[0].date_begin.as_deref(), Some("2023-06-01"));
    assert_eq!(gear[0].date_end, None);
    assert_eq!(gear[0].max_distance_m, Some(800_000.0));
    assert_eq!(gear[0].reported_distance_m, Some(412_345.6));
    assert_eq!(gear[0].reported_activities, Some(58));
    assert_eq!(gear[1].date_end.as_deref(), Some("2023-05-31"));
    assert_eq!(gear[1].max_distance_m, None);
}

#[test]
fn gear_without_uuid_uses_its_number_or_a_stable_hash() {
    let gear = parse_gear(&json!([
        { "gearPk": 7, "displayName": "A" },
        { "gearTypeName": "Shoes", "displayName": "B", "dateBegin": "2024-01-01" },
        { "gearMakeName": "Nameless" },
    ]));
    assert_eq!(gear.len(), 2);
    assert_eq!(gear[0].gear_key, "7");
    assert!(gear[1].gear_key.starts_with("h:"));
    let again = parse_gear(&json!([
        { "gearTypeName": "Shoes", "displayName": "B", "dateBegin": "2024-01-01" }
    ]));
    assert_eq!(again[0].gear_key, gear[1].gear_key);
}

#[test]
fn workouts_keep_ordered_steps_and_nested_repeats() {
    let workouts = parse_workouts(&value(WORKOUT));
    assert_eq!(workouts.len(), 2);
    let intervals = &workouts[0];
    assert_eq!(intervals.workout_key, "4000001");
    assert_eq!(intervals.sport.as_deref(), Some("running"));
    assert_eq!(intervals.estimated_duration_s, Some(3300.0));
    let kinds: Vec<_> = intervals.steps.iter().map(|s| s.kind).collect();
    assert_eq!(
        kinds,
        [
            WorkoutStepKind::Step,
            WorkoutStepKind::Repeat,
            WorkoutStepKind::Step
        ]
    );
    let repeat = &intervals.steps[1];
    assert_eq!(repeat.iterations, Some(5));
    assert_eq!(repeat.steps.len(), 2);
    assert_eq!(repeat.steps[0].target_type.as_deref(), Some("pace.zone"));
    assert_eq!(repeat.steps[0].target_low, Some(4.0));
    assert_eq!(repeat.steps[1].target_high, Some(140.0));
    assert_eq!(
        intervals.steps[2].end_condition.as_deref(),
        Some("lap.button")
    );
    assert_eq!(intervals.steps[2].end_value, None);
}

#[test]
fn steps_are_sorted_by_order_and_repeats_stop_at_the_depth_limit() {
    let mut nested = json!({ "type": "ExecutableStepDTO", "stepOrder": 1 });
    for _ in 0..6 {
        nested = json!({ "type": "RepeatGroupDTO", "stepOrder": 1, "numberOfIterations": 2,
                         "workoutSteps": [nested] });
    }
    let workouts = parse_workouts(&json!([{
        "workoutName": "Deep",
        "workoutSegments": [{ "workoutSteps": [
            { "type": "ExecutableStepDTO", "stepOrder": 2, "stepType": { "stepTypeKey": "cooldown" } },
            nested,
        ]}]
    }]));
    let steps = &workouts[0].steps;
    assert_eq!(steps[1].step_type.as_deref(), Some("cooldown"));
    let mut depth = 0;
    let mut step = &steps[0];
    while let Some(inner) = step.steps.first() {
        depth += 1;
        step = inner;
    }
    assert_eq!(depth, MAX_STEP_DEPTH);
    assert!(workouts[0].workout_key.starts_with("h:"));
}

#[test]
fn plans_keep_dated_sessions_linked_to_workouts() {
    let plans = parse_plans(&value(PLAN));
    assert_eq!(plans.len(), 1);
    let plan = &plans[0];
    assert_eq!(plan.plan_key, "5000001");
    assert_eq!(plan.sport.as_deref(), Some("running"));
    assert_eq!(plan.status.as_deref(), Some("Scheduled"));
    assert_eq!(
        plan.sessions,
        [
            PlanSession {
                date: "2024-03-05".into(),
                title: Some("5 x 1 km".into()),
                sport: Some("running".into()),
                workout_key: Some("4000001".into()),
            },
            PlanSession {
                date: "2024-03-07".into(),
                title: Some("Easy run".into()),
                sport: Some("running".into()),
                workout_key: None,
            },
        ]
    );
}

#[test]
fn weekly_reports_keep_numbers_but_never_identifiers() {
    let weeks = parse_weekly_reports(&value(WEEKLY));
    assert_eq!(weeks.len(), 2);
    assert_eq!(weeks[0].week_start_date, "2024-02-26");
    assert_eq!(weeks[0].activity_count, Some(5));
    assert_eq!(weeks[0].calories, Some(3100));
    assert_eq!(
        weeks[0]
            .summary
            .keys()
            .map(String::as_str)
            .collect::<Vec<_>>(),
        ["averageHeartRate", "totalAscent"]
    );
    assert!(weeks[1].summary.is_empty());
    let odd = parse_weekly_reports(&json!([
        { "weekStartDate": "2024-03-04", "ownerId": 9, "deviceId": 3, "someName": 1, "label": "x" }
    ]));
    assert!(odd[0].summary.is_empty());
}

#[test]
fn weekly_report_summaries_keep_only_known_metrics() {
    let weeks = parse_weekly_reports(&json!([{
        "weekStartDate": "2024-03-04",
        "accountNumber": 987_654,
        "deviceSerial": 3_912_345_678_u64,
        "serialNumber": 5,
        "latitude": 51.5,
        "longitude": -0.1,
        "averageStrideLength": 1.15,
        "maxHeartRate": 181,
        "totalAscent": 350.0,
        "averageHeartRate": "142",
        "trainingLoad": f64::NAN.to_string()
    }]));
    assert_eq!(
        weeks[0]
            .summary
            .iter()
            .map(|(k, v)| (k.as_str(), *v))
            .collect::<Vec<_>>(),
        [
            ("averageStrideLength", 1.15),
            ("maxHeartRate", 181.0),
            ("totalAscent", 350.0)
        ]
    );
}

#[test]
fn account_fields_never_reach_the_fitness_tables() {
    let (_dir, mut conn) = test_db();
    for file in [GEAR, WORKOUT, PLAN, WEEKLY] {
        store(&mut conn, &fixture(file));
    }
    for table in [
        "gear",
        "imported_workouts",
        "imported_training_plans",
        "weekly_training_reports",
    ] {
        assert!(table_lacks(&conn, table, "1000001"), "{table}");
        assert!(table_lacks(&conn, table, "owner"), "{table}");
        assert!(table_lacks(&conn, table, "author"), "{table}");
    }
    assert_eq!(dump(&conn, "imported_workouts").len(), 2);
}

#[test]
fn stored_steps_and_sessions_read_back_as_typed_json() {
    let (_dir, mut conn) = test_db();
    store(&mut conn, &fixture(WORKOUT));
    store(&mut conn, &fixture(PLAN));
    let steps: String = conn
        .query_row(
            "SELECT steps_json FROM imported_workouts WHERE workout_key = '4000001'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    let steps: Vec<GarminWorkoutStep> = serde_json::from_str(&steps).unwrap();
    assert_eq!(steps, parse_workouts(&value(WORKOUT))[0].steps);
    let sessions: String = conn
        .query_row(
            "SELECT sessions_json FROM imported_training_plans",
            [],
            |r| r.get(0),
        )
        .unwrap();
    let sessions: Vec<PlanSession> = serde_json::from_str(&sessions).unwrap();
    assert_eq!(sessions.len(), 2);
}

#[test]
fn retired_gear_and_higher_totals_win_in_any_order() {
    let active = bytes(&json!([{ "gear": [
        { "uuid": "g1", "displayName": "Shoe", "totalDistance": 900.0, "totalActivities": 9 }
    ]}]));
    let retired = bytes(&json!([{ "gear": [
        { "uuid": "g1", "displayName": "Shoe", "dateEnd": "2024-01-01", "totalDistance": 100.0 }
    ]}]));
    let forward = store_in_order(&[&active, &retired], &["gear"]);
    let backward = store_in_order(&[&retired, &active], &["gear"]);
    assert_eq!(forward, backward);
    assert!(forward[0][0].contains("2024-01-01"), "{:?}", forward[0]);
    let low = bytes(&json!([{ "gear": [{ "uuid": "g1", "totalDistance": 100.0 }] }]));
    let rows = store_in_order(&[&active, &low], &["gear"]);
    assert!(rows[0][0].contains("|900|"), "{:?}", rows[0]);
}

#[test]
fn the_latest_workout_and_the_fuller_plan_and_week_win_in_any_order() {
    let old = bytes(&json!({ "workoutList": [
        { "workoutId": 1, "workoutName": "Old", "updatedDate": "2024-01-01T00:00:00.0" }
    ]}));
    let new = bytes(&json!({ "workoutList": [
        { "workoutId": 1, "workoutName": "New", "updatedDate": "2024-02-01T00:00:00.0" }
    ]}));
    let short = bytes(&json!({ "trainingPlanList": [
        { "trainingPlanId": 2, "name": "Short", "taskList": [{ "calendarDate": "2024-03-01" }] }
    ]}));
    let long = bytes(&json!({ "trainingPlanList": [
        { "trainingPlanId": 2, "name": "Long",
          "taskList": [{ "calendarDate": "2024-03-01" }, { "calendarDate": "2024-03-02" }] }
    ]}));
    let thin = bytes(&json!({ "weeklyTrainingReportExport": [
        { "weekStartDate": "2024-03-04", "activityCount": 1 }
    ]}));
    let full = bytes(&json!({ "weeklyTrainingReportExport": [
        { "weekStartDate": "2024-03-04", "activityCount": 2, "totalDistance": 10.0 }
    ]}));
    let tables = [
        "imported_workouts",
        "imported_training_plans",
        "weekly_training_reports",
    ];
    let forward = store_in_order(&[&old, &new, &short, &long, &thin, &full], &tables);
    let backward = store_in_order(&[&full, &thin, &long, &short, &new, &old], &tables);
    assert_eq!(forward, backward);
    assert!(forward[0][0].contains("|New|"), "{:?}", forward[0]);
    assert!(forward[1][0].contains("|Long|"), "{:?}", forward[1]);
    assert!(forward[2][0].contains("|2|"), "{:?}", forward[2]);
}
