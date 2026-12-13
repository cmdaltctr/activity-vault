//! Tests that deleting a workout template remembers its FIT serial number (ADR-027).

use super::*;
use crate::calendar::model::MAX_DELETED_SERIAL_NUMBERS;

fn run_input(name: &str) -> SaveWorkoutTemplateInput {
    SaveWorkoutTemplateInput {
        id: None,
        name: name.into(),
        sport: "running".into(),
        notes: String::new(),
        blocks: vec![SavedWorkoutBlock::Step(SavedWorkoutStep {
            step_type: SavedWorkoutStepType::Active,
            notes: String::new(),
            duration: SavedWorkoutDuration::Time { seconds: 600 },
            target: SavedWorkoutTarget::Open,
        })],
        route_id: None,
        clear_route: false,
    }
}

#[test]
fn deleting_a_template_remembers_its_serial_and_keeps_it_across_saves() {
    let dir = tempfile::tempdir().unwrap();
    let paths = VaultPaths::new(dir.path());
    let profile_id = Uuid::new_v4();
    let gone = save_workout_template(&paths, profile_id, run_input("Gone"), 1_800_000_000).unwrap();
    let kept = save_workout_template(&paths, profile_id, run_input("Kept"), 1_800_000_000).unwrap();
    assert!(
        load_calendar(&paths, profile_id)
            .unwrap()
            .deleted_serial_numbers
            .is_empty()
    );

    delete_workout_template(&paths, profile_id, &gone.id).unwrap();
    let calendar = load_calendar(&paths, profile_id).unwrap();
    assert_eq!(calendar.deleted_serial_numbers, vec![gone.serial_number]);
    assert_eq!(calendar.templates, vec![kept.clone()]);

    // Later writes of the calendar keep the list.
    save_workout_template(&paths, profile_id, run_input("New"), 1_800_000_100).unwrap();
    delete_workout_template_counting(&paths, profile_id, &kept.id).unwrap();
    let calendar = load_calendar(&paths, profile_id).unwrap();
    assert_eq!(
        calendar.deleted_serial_numbers,
        vec![gone.serial_number, kept.serial_number]
    );

    // A failed delete changes nothing.
    assert!(matches!(
        delete_workout_template(&paths, profile_id, &gone.id),
        Err(Error::NotFound(_))
    ));
    assert_eq!(load_calendar(&paths, profile_id).unwrap(), calendar);
}

#[test]
fn remembered_serials_are_unique_and_bounded_oldest_first() {
    let mut calendar = TrainingCalendar::default();
    calendar.remember_deleted_serial(5);
    calendar.remember_deleted_serial(5);
    assert_eq!(calendar.deleted_serial_numbers, vec![5]);

    let limit = u32::try_from(MAX_DELETED_SERIAL_NUMBERS).unwrap();
    for serial in 6..5 + limit {
        calendar.remember_deleted_serial(serial);
    }
    assert_eq!(
        calendar.deleted_serial_numbers.len(),
        MAX_DELETED_SERIAL_NUMBERS
    );
    assert_eq!(calendar.deleted_serial_numbers.first(), Some(&5));

    calendar.remember_deleted_serial(5 + limit);
    assert_eq!(
        calendar.deleted_serial_numbers.len(),
        MAX_DELETED_SERIAL_NUMBERS
    );
    assert_eq!(calendar.deleted_serial_numbers.first(), Some(&6));
    assert_eq!(calendar.deleted_serial_numbers.last(), Some(&(5 + limit)));
}
