use super::*;
use crate::import::garmin_json::WorkoutStepKind;
use crate::import::garmin_json::test_support::{fixture, store, test_db};

const FILES: [&str; 4] = [
    "DI-Connect-Fitness/1000001_gear.json",
    "DI-Connect-Fitness/1000001_workout.json",
    "DI-Connect-Fitness/1000001_trainingPlan.json",
    "DI-Connect-Fitness/1000001_weekly_training_report.json",
];

fn seeded() -> (tempfile::TempDir, Connection) {
    let (dir, mut conn) = test_db();
    for file in FILES {
        store(&mut conn, &fixture(file));
    }
    (dir, conn)
}

#[test]
fn gear_lists_active_items_first_with_their_totals() {
    let (_dir, conn) = seeded();
    let gear = list_gear(&conn).unwrap();
    assert_eq!(gear.len(), 2);
    assert_eq!(gear[0].display_name.as_deref(), Some("Daily trainer"));
    assert!(!gear[0].retired);
    assert_eq!(gear[0].reported_distance_m, Some(412_345.6));
    assert_eq!(gear[0].reported_activities, Some(58));
    assert!(gear[1].retired);
    assert_eq!(gear[1].date_end.as_deref(), Some("2023-05-31"));
}

#[test]
fn workouts_come_back_with_their_typed_steps() {
    let (_dir, conn) = seeded();
    let workouts = list_imported_workouts(&conn, &BTreeSet::new()).unwrap();
    let names: Vec<_> = workouts.iter().map(|w| w.name.as_str()).collect();
    assert_eq!(names, ["5 x 1 km", "Easy spin"]);
    assert_eq!(workouts[0].steps.len(), 3);
    assert_eq!(workouts[0].steps[1].kind, WorkoutStepKind::Repeat);
    assert_eq!(workouts[0].steps[1].steps.len(), 2);
    assert_eq!(workouts[1].sport.as_deref(), Some("cycling"));
}

#[test]
fn deleted_workouts_are_left_out_of_the_list() {
    let (_dir, conn) = seeded();
    let all = list_imported_workouts(&conn, &BTreeSet::new()).unwrap();
    let hidden: BTreeSet<String> = [all[0].workout_key.clone()].into_iter().collect();
    let left = list_imported_workouts(&conn, &hidden).unwrap();
    let names: Vec<_> = left.iter().map(|w| w.name.as_str()).collect();
    assert_eq!(names, ["Easy spin"]);
}

#[test]
fn training_plans_come_back_with_dated_sessions_and_no_account_fields() {
    let (_dir, conn) = seeded();
    let plans = list_imported_training_plans(&conn).unwrap();
    assert_eq!(plans.len(), 1);
    assert_eq!(plans[0].name, "10k build");
    assert_eq!(plans[0].sessions.len(), 2);
    assert_eq!(plans[0].sessions[0].workout_key.as_deref(), Some("4000001"));
    let text = serde_json::to_string(&plans).unwrap();
    assert!(
        !text.contains("1000001") && !text.contains("owner"),
        "{text}"
    );
}

#[test]
fn weekly_reports_are_oldest_week_first() {
    let (_dir, conn) = seeded();
    let weeks = list_weekly_training_reports(&conn).unwrap();
    let starts: Vec<_> = weeks.iter().map(|w| w.week_start_date.as_str()).collect();
    assert_eq!(starts, ["2024-02-26", "2024-03-04"]);
    assert_eq!(weeks[0].calories, Some(3100));
    assert_eq!(weeks[1].distance_m, Some(36_500.5));
}

#[test]
fn lists_are_empty_for_a_profile_without_the_files() {
    let (_dir, conn) = test_db();
    assert!(list_gear(&conn).unwrap().is_empty());
    assert!(
        list_imported_workouts(&conn, &BTreeSet::new())
            .unwrap()
            .is_empty()
    );
    assert!(list_imported_training_plans(&conn).unwrap().is_empty());
    assert!(list_weekly_training_reports(&conn).unwrap().is_empty());
}

#[test]
fn profiles_never_see_each_others_rows() {
    let (_a, conn_a) = seeded();
    let (_b, conn_b) = test_db();
    assert_eq!(list_gear(&conn_a).unwrap().len(), 2);
    assert!(list_gear(&conn_b).unwrap().is_empty());
    assert!(list_imported_training_plans(&conn_b).unwrap().is_empty());
}

#[test]
fn damaged_stored_steps_are_reported_not_hidden() {
    let (_dir, conn) = seeded();
    conn.execute("UPDATE imported_workouts SET steps_json = 'not json'", [])
        .unwrap();
    let err = list_imported_workouts(&conn, &BTreeSet::new()).unwrap_err();
    assert_eq!(err.kind(), "json");
}
