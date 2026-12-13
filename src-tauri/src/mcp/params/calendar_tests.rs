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
        [
            "blocks",
            "clear_route",
            "id",
            "name",
            "notes",
            "profile_id",
            "route_id",
            "sport"
        ]
    );
    assert_eq!(
        property_names::<DeleteWorkoutInput>(),
        ["profile_id", "template_id"]
    );
    assert_eq!(
        property_names::<ScheduleWorkoutInput>(),
        [
            "clear_route",
            "date",
            "dates",
            "entry_id",
            "profile_id",
            "route_id",
            "template_id"
        ]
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
    assert_eq!((core.route_id, core.clear_route), (None, false));
}

#[test]
fn save_workout_input_passes_the_route_choice_through() {
    let mut payload = full_v2_workout_payload();
    payload["id"] = json!("tpl-1");
    payload["route_id"] = json!("r1");
    let linked: SaveWorkoutInput = serde_json::from_value(payload.clone()).unwrap();
    let core = linked.into_core();
    assert_eq!(core.id.as_deref(), Some("tpl-1"));
    assert_eq!(
        (core.route_id.as_deref(), core.clear_route),
        (Some("r1"), false)
    );

    payload["route_id"] = serde_json::Value::Null;
    payload["clear_route"] = json!(true);
    let cleared: SaveWorkoutInput = serde_json::from_value(payload.clone()).unwrap();
    let core = cleared.into_core();
    assert_eq!((core.route_id, core.clear_route), (None, true));

    payload["routeId"] = json!("r1");
    assert!(
        serde_json::from_value::<SaveWorkoutInput>(payload).is_err(),
        "camelCase routeId must not be silently dropped"
    );
}

#[test]
fn schedule_workout_input_handles_single_move_and_batch() {
    let single = ScheduleWorkoutInput {
        profile_id: "p".into(),
        template_id: "t1".into(),
        entry_id: None,
        date: Some("2026-06-10".into()),
        dates: None,
        route_id: None,
        clear_route: false,
    };
    assert_eq!(
        single.into_action(),
        Ok(ScheduleWorkoutAction::Single(SetCalendarEntryInput {
            id: None,
            template_id: "t1".into(),
            date: "2026-06-10".into(),
            route_id: None,
            clear_route: false,
        }))
    );

    let moved = ScheduleWorkoutInput {
        profile_id: "p".into(),
        template_id: "t1".into(),
        entry_id: Some("e1".into()),
        date: Some("2026-06-11".into()),
        dates: None,
        route_id: None,
        clear_route: false,
    };
    assert_eq!(
        moved.into_action(),
        Ok(ScheduleWorkoutAction::Single(SetCalendarEntryInput {
            id: Some("e1".into()),
            template_id: "t1".into(),
            date: "2026-06-11".into(),
            route_id: None,
            clear_route: false,
        }))
    );

    let batch = ScheduleWorkoutInput {
        profile_id: "p".into(),
        template_id: "t1".into(),
        entry_id: None,
        date: None,
        dates: Some(vec!["2026-06-10".into(), "2026-06-12".into()]),
        route_id: None,
        clear_route: false,
    };
    assert_eq!(
        batch.into_action(),
        Ok(ScheduleWorkoutAction::Batch {
            template_id: "t1".into(),
            dates: vec!["2026-06-10".into(), "2026-06-12".into()],
            route_id: None,
            clear_route: false,
        })
    );
}

#[test]
fn schedule_workout_input_rejects_mixed_or_missing_dates() {
    for bad in [
        ScheduleWorkoutInput {
            profile_id: "p".into(),
            template_id: "t1".into(),
            entry_id: None,
            date: None,
            dates: None,
            route_id: None,
            clear_route: false,
        },
        ScheduleWorkoutInput {
            profile_id: "p".into(),
            template_id: "t1".into(),
            entry_id: Some("e1".into()),
            date: None,
            dates: None,
            route_id: None,
            clear_route: false,
        },
        ScheduleWorkoutInput {
            profile_id: "p".into(),
            template_id: "t1".into(),
            entry_id: None,
            date: Some("2026-06-10".into()),
            dates: Some(vec!["2026-06-11".into()]),
            route_id: None,
            clear_route: false,
        },
        ScheduleWorkoutInput {
            profile_id: "p".into(),
            template_id: "t1".into(),
            entry_id: Some("e1".into()),
            date: None,
            dates: Some(vec!["2026-06-11".into()]),
            route_id: None,
            clear_route: false,
        },
    ] {
        assert!(bad.into_action().unwrap_err().contains("Do not mix them"));
    }
}

#[test]
fn schedule_workout_input_links_moves_and_clears_routes() {
    let input = |entry_id: Option<&str>, dates: bool, route_id: Option<&str>, clear_route| {
        ScheduleWorkoutInput {
            profile_id: "p".into(),
            template_id: "t1".into(),
            entry_id: entry_id.map(Into::into),
            date: (!dates).then(|| "2026-06-10".into()),
            dates: dates.then(|| vec!["2026-06-10".into(), "2026-06-12".into()]),
            route_id: route_id.map(Into::into),
            clear_route,
        }
    };
    assert_eq!(
        input(None, false, Some("r1"), false).into_action(),
        Ok(ScheduleWorkoutAction::Single(SetCalendarEntryInput {
            id: None,
            template_id: "t1".into(),
            date: "2026-06-10".into(),
            route_id: Some("r1".into()),
            clear_route: false,
        }))
    );
    assert_eq!(
        input(Some("e1"), false, None, true).into_action(),
        Ok(ScheduleWorkoutAction::Single(SetCalendarEntryInput {
            id: Some("e1".into()),
            template_id: "t1".into(),
            date: "2026-06-10".into(),
            route_id: None,
            clear_route: true,
        }))
    );
    assert_eq!(
        input(None, true, Some("r1"), false).into_action(),
        Ok(ScheduleWorkoutAction::Batch {
            template_id: "t1".into(),
            dates: vec!["2026-06-10".into(), "2026-06-12".into()],
            route_id: Some("r1".into()),
            clear_route: false,
        })
    );
    // A batch with clear_route skips the workout's default route (ADR-025).
    assert_eq!(
        input(None, true, None, true).into_action(),
        Ok(ScheduleWorkoutAction::Batch {
            template_id: "t1".into(),
            dates: vec!["2026-06-10".into(), "2026-06-12".into()],
            route_id: None,
            clear_route: true,
        })
    );
    for dates in [false, true] {
        assert_eq!(
            input(None, dates, Some("r1"), true).into_action(),
            Err("Give either `route_id` or `clear_route: true`, not both.".to_owned())
        );
    }
    let parsed: ScheduleWorkoutInput = serde_json::from_value(json!({
        "profile_id": "p", "template_id": "t", "date": "2026-06-01"
    }))
    .unwrap();
    assert_eq!((parsed.route_id, parsed.clear_route), (None, false));
    assert!(
        serde_json::from_value::<ScheduleWorkoutInput>(json!({
            "profile_id": "p", "template_id": "t", "date": "2026-06-01", "routeId": "r1"
        }))
        .is_err(),
        "camelCase routeId must not be silently dropped"
    );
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
