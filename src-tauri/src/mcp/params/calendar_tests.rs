//! Schema and conversion tests for training-calendar MCP inputs.

use serde_json::json;
use vault_core::calendar::{
    SavedWorkoutBlock, SavedWorkoutDuration, SavedWorkoutStep, SavedWorkoutStepType,
    SavedWorkoutTarget, SetCalendarEntryInput,
};
use vault_core::queries::agent::ScheduleWorkoutAction;

use super::*;
use crate::mcp::params::property_names;

#[test]
fn calendar_input_schemas_expose_expected_fields() {
    assert_eq!(
        property_names::<TrainingCalendarInput>(),
        ["from", "include_activities", "profile_id", "to"]
    );
    assert_eq!(
        property_names::<SaveWorkoutInput>(),
        ["blocks", "id", "name", "notes", "profile_id", "sport"]
    );
    assert_eq!(
        property_names::<DeleteWorkoutInput>(),
        ["profile_id", "template_id"]
    );
    assert_eq!(
        property_names::<ScheduleWorkoutInput>(),
        ["date", "dates", "entry_id", "profile_id", "template_id"]
    );
    assert_eq!(
        property_names::<UnscheduleWorkoutInput>(),
        ["entry_id", "entry_ids", "profile_id"]
    );
}

fn full_v2_workout_payload() -> serde_json::Value {
    json!({
        "profile_id": "prof-1",
        "name": "5x1km",
        "sport": "running",
        "blocks": [
            {
                "kind": "step",
                "stepType": "warmup",
                "duration": { "kind": "time", "seconds": 600 },
                "target": { "kind": "heart_rate_zone", "zone": 2 }
            },
            {
                "kind": "repeat",
                "repeatCount": 5,
                "steps": [
                    {
                        "stepType": "active",
                        "notes": "Steady",
                        "duration": { "kind": "distance", "metres": 1000 },
                        "target": {
                            "kind": "pace",
                            "fastSecondsPerKm": 240,
                            "slowSecondsPerKm": 255
                        }
                    },
                    {
                        "stepType": "recovery",
                        "duration": { "kind": "heart_rate_below", "bpm": 135 },
                        "target": { "kind": "open" }
                    }
                ]
            },
            {
                "kind": "step",
                "stepType": "rest",
                "duration": { "kind": "calories", "kcal": 50 },
                "target": { "kind": "cadence", "low": 170, "high": 185 }
            },
            {
                "kind": "step",
                "stepType": "other",
                "duration": { "kind": "heart_rate_above", "bpm": 150 },
                "target": { "kind": "heart_rate", "lowBpm": 145, "highBpm": 160 }
            },
            {
                "kind": "step",
                "stepType": "cooldown",
                "duration": { "kind": "open" },
                "target": { "kind": "open" }
            }
        ]
    })
}

fn expected_v2_blocks() -> Vec<SavedWorkoutBlock> {
    vec![
        SavedWorkoutBlock::Step(SavedWorkoutStep {
            step_type: SavedWorkoutStepType::Warmup,
            notes: String::new(),
            duration: SavedWorkoutDuration::Time { seconds: 600 },
            target: SavedWorkoutTarget::HeartRateZone { zone: 2 },
        }),
        SavedWorkoutBlock::Repeat {
            repeat_count: 5,
            steps: vec![
                SavedWorkoutStep {
                    step_type: SavedWorkoutStepType::Active,
                    notes: "Steady".into(),
                    duration: SavedWorkoutDuration::Distance { metres: 1000 },
                    target: SavedWorkoutTarget::Pace {
                        fast_seconds_per_km: 240,
                        slow_seconds_per_km: 255,
                    },
                },
                SavedWorkoutStep {
                    step_type: SavedWorkoutStepType::Recovery,
                    notes: String::new(),
                    duration: SavedWorkoutDuration::HeartRateBelow { bpm: 135 },
                    target: SavedWorkoutTarget::Open,
                },
            ],
        },
        SavedWorkoutBlock::Step(SavedWorkoutStep {
            step_type: SavedWorkoutStepType::Rest,
            notes: String::new(),
            duration: SavedWorkoutDuration::Calories { kcal: 50 },
            target: SavedWorkoutTarget::Cadence {
                low: 170,
                high: 185,
            },
        }),
        SavedWorkoutBlock::Step(SavedWorkoutStep {
            step_type: SavedWorkoutStepType::Other,
            notes: String::new(),
            duration: SavedWorkoutDuration::HeartRateAbove { bpm: 150 },
            target: SavedWorkoutTarget::HeartRate {
                low_bpm: 145,
                high_bpm: 160,
            },
        }),
        SavedWorkoutBlock::Step(SavedWorkoutStep {
            step_type: SavedWorkoutStepType::Cooldown,
            notes: String::new(),
            duration: SavedWorkoutDuration::Open,
            target: SavedWorkoutTarget::Open,
        }),
    ]
}

#[test]
fn save_workout_input_deserialises_v2_blocks_and_defaults_notes() {
    let input: SaveWorkoutInput = serde_json::from_value(full_v2_workout_payload()).unwrap();
    let core = input.into_core();
    assert_eq!(core.id, None);
    assert_eq!(core.name, "5x1km");
    assert_eq!(core.sport, "running");
    assert_eq!(core.notes, "");
    assert_eq!(core.blocks, expected_v2_blocks());
}

#[test]
fn schedule_workout_input_handles_single_move_batch_and_rejects_mixed() {
    let single = ScheduleWorkoutInput {
        profile_id: "p".into(),
        template_id: "t1".into(),
        entry_id: None,
        date: Some("2026-06-10".into()),
        dates: None,
    };
    assert_eq!(
        single.into_action(),
        Ok(ScheduleWorkoutAction::Single(SetCalendarEntryInput {
            id: None,
            template_id: "t1".into(),
            date: "2026-06-10".into(),
        }))
    );

    let moved = ScheduleWorkoutInput {
        profile_id: "p".into(),
        template_id: "t1".into(),
        entry_id: Some("e1".into()),
        date: Some("2026-06-11".into()),
        dates: None,
    };
    assert_eq!(
        moved.into_action(),
        Ok(ScheduleWorkoutAction::Single(SetCalendarEntryInput {
            id: Some("e1".into()),
            template_id: "t1".into(),
            date: "2026-06-11".into(),
        }))
    );

    let batch = ScheduleWorkoutInput {
        profile_id: "p".into(),
        template_id: "t1".into(),
        entry_id: None,
        date: None,
        dates: Some(vec!["2026-06-10".into(), "2026-06-12".into()]),
    };
    assert_eq!(
        batch.into_action(),
        Ok(ScheduleWorkoutAction::Batch {
            template_id: "t1".into(),
            dates: vec!["2026-06-10".into(), "2026-06-12".into()],
        })
    );

    for bad in [
        ScheduleWorkoutInput {
            profile_id: "p".into(),
            template_id: "t1".into(),
            entry_id: None,
            date: None,
            dates: None,
        },
        ScheduleWorkoutInput {
            profile_id: "p".into(),
            template_id: "t1".into(),
            entry_id: Some("e1".into()),
            date: None,
            dates: None,
        },
        ScheduleWorkoutInput {
            profile_id: "p".into(),
            template_id: "t1".into(),
            entry_id: None,
            date: Some("2026-06-10".into()),
            dates: Some(vec!["2026-06-11".into()]),
        },
        ScheduleWorkoutInput {
            profile_id: "p".into(),
            template_id: "t1".into(),
            entry_id: Some("e1".into()),
            date: None,
            dates: Some(vec!["2026-06-11".into()]),
        },
    ] {
        assert!(bad.into_action().unwrap_err().contains("Do not mix them"));
    }
}

#[test]
fn unschedule_workout_input_handles_single_batch_and_rejects_mixed() {
    let one = UnscheduleWorkoutInput {
        profile_id: "p".into(),
        entry_id: Some("e1".into()),
        entry_ids: None,
    };
    assert_eq!(one.into_entry_ids(), Ok(vec!["e1".to_owned()]));

    let many = UnscheduleWorkoutInput {
        profile_id: "p".into(),
        entry_id: None,
        entry_ids: Some(vec!["e1".into(), "e2".into()]),
    };
    assert_eq!(
        many.into_entry_ids(),
        Ok(vec!["e1".to_owned(), "e2".to_owned()])
    );

    for bad in [
        UnscheduleWorkoutInput {
            profile_id: "p".into(),
            entry_id: None,
            entry_ids: None,
        },
        UnscheduleWorkoutInput {
            profile_id: "p".into(),
            entry_id: Some("e1".into()),
            entry_ids: Some(vec!["e2".into()]),
        },
    ] {
        assert!(
            bad.into_entry_ids()
                .unwrap_err()
                .contains("Do not mix them")
        );
    }
}

#[test]
fn training_calendar_input_defaults_include_activities_to_false() {
    let input: TrainingCalendarInput =
        serde_json::from_value(json!({ "profile_id": "p" })).unwrap();
    assert!(!input.include_activities);
    assert_eq!(input.from, None);
    assert_eq!(input.to, None);
}

#[test]
fn save_workout_schema_documents_camel_case_nested_fields_and_optional_notes() {
    let schema = serde_json::to_value(rmcp::schemars::schema_for!(SaveWorkoutInput)).unwrap();
    let text = schema.to_string();
    for expected in [
        "stepType",
        "repeatCount",
        "fastSecondsPerKm",
        "slowSecondsPerKm",
        "lowBpm",
        "highBpm",
        "heart_rate_zone",
        "heart_rate_above",
        "heart_rate_below",
    ] {
        assert!(text.contains(expected), "schema missing {expected}: {text}");
    }
    let required: Vec<&str> = schema["required"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(serde_json::Value::as_str)
        .collect();
    assert!(required.contains(&"profile_id"));
    assert!(required.contains(&"name"));
    assert!(required.contains(&"sport"));
    assert!(required.contains(&"blocks"));
    assert!(!required.contains(&"id"));
    assert!(!required.contains(&"notes"));
}

#[test]
fn calendar_inputs_reject_unknown_or_camel_case_top_level_fields() {
    assert!(
        serde_json::from_value::<ScheduleWorkoutInput>(json!({
            "profile_id": "p",
            "template_id": "t",
            "date": "2026-06-01",
            "entryId": "e1",
        }))
        .is_err(),
        "camelCase entryId must not be silently dropped"
    );
    assert!(
        serde_json::from_value::<TrainingCalendarInput>(json!({
            "profile_id": "p",
            "includeActivities": true,
        }))
        .is_err(),
        "camelCase includeActivities must not be silently ignored"
    );
    assert!(
        serde_json::from_value::<UnscheduleWorkoutInput>(json!({
            "profile_id": "p",
            "entryIds": ["e1"],
        }))
        .is_err(),
        "camelCase entryIds must not be silently ignored"
    );
}
