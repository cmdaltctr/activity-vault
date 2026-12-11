//! Unit tests for the training calendar model and validation (design D1, ADR-019).

use super::*;
use crate::queries::period::parse_local_date;

fn step(
    step_type: SavedWorkoutStepType,
    duration: SavedWorkoutDuration,
    target: SavedWorkoutTarget,
) -> SavedWorkoutStep {
    SavedWorkoutStep {
        step_type,
        notes: String::new(),
        duration,
        target,
    }
}

fn run_step() -> SavedWorkoutStep {
    step(
        SavedWorkoutStepType::Active,
        SavedWorkoutDuration::Time { seconds: 60 },
        SavedWorkoutTarget::Open,
    )
}

fn active(duration: SavedWorkoutDuration, target: SavedWorkoutTarget) -> Vec<SavedWorkoutBlock> {
    vec![SavedWorkoutBlock::Step(step(
        SavedWorkoutStepType::Active,
        duration,
        target,
    ))]
}

fn with_duration(duration: SavedWorkoutDuration) -> Vec<SavedWorkoutBlock> {
    active(duration, SavedWorkoutTarget::Open)
}

fn with_target(target: SavedWorkoutTarget) -> Vec<SavedWorkoutBlock> {
    active(SavedWorkoutDuration::Open, target)
}

fn repeat(repeat_count: u16, steps: Vec<SavedWorkoutStep>) -> Vec<SavedWorkoutBlock> {
    vec![SavedWorkoutBlock::Repeat {
        repeat_count,
        steps,
    }]
}

/// Asserts the blocks are refused with a message containing `needle`.
fn assert_refused(blocks: &[SavedWorkoutBlock], needle: &str) {
    match validate_blocks(blocks) {
        Err(Error::InvalidInput(message)) => {
            assert!(message.contains(needle), "{message:?} lacks {needle:?}");
        }
        other => panic!("expected invalid input with {needle:?}, got {other:?} for {blocks:?}"),
    }
}

fn assert_accepted(blocks: &[SavedWorkoutBlock]) {
    if let Err(err) = validate_blocks(blocks) {
        panic!("expected {blocks:?} to be valid, got {err:?}");
    }
}

fn sample_blocks() -> Vec<SavedWorkoutBlock> {
    vec![
        SavedWorkoutBlock::Step(SavedWorkoutStep {
            step_type: SavedWorkoutStepType::Warmup,
            notes: "Easy".into(),
            duration: SavedWorkoutDuration::Open,
            target: SavedWorkoutTarget::HeartRateZone { zone: 2 },
        }),
        SavedWorkoutBlock::Repeat {
            repeat_count: 4,
            steps: vec![
                step(
                    SavedWorkoutStepType::Active,
                    SavedWorkoutDuration::Distance { metres: 400 },
                    SavedWorkoutTarget::Pace {
                        fast_seconds_per_km: 240,
                        slow_seconds_per_km: 255,
                    },
                ),
                step(
                    SavedWorkoutStepType::Recovery,
                    SavedWorkoutDuration::HeartRateBelow { bpm: 120 },
                    SavedWorkoutTarget::Cadence {
                        low: 160,
                        high: 170,
                    },
                ),
                step(
                    SavedWorkoutStepType::Rest,
                    SavedWorkoutDuration::Time { seconds: 30 },
                    SavedWorkoutTarget::HeartRate {
                        low_bpm: 100,
                        high_bpm: 130,
                    },
                ),
            ],
        },
        SavedWorkoutBlock::Step(step(
            SavedWorkoutStepType::Cooldown,
            SavedWorkoutDuration::Calories { kcal: 50 },
            SavedWorkoutTarget::Open,
        )),
        SavedWorkoutBlock::Step(step(
            SavedWorkoutStepType::Other,
            SavedWorkoutDuration::HeartRateAbove { bpm: 150 },
            SavedWorkoutTarget::Open,
        )),
    ]
}

#[test]
fn fit_epoch_constant_matches_1989_12_31_utc() {
    assert_eq!(FIT_EPOCH_UNIX_S, parse_local_date("1989-12-31").unwrap());
    assert_eq!(unix_to_fit_seconds(FIT_EPOCH_UNIX_S + 100), 100);
    assert_eq!(unix_to_fit_seconds(0), 1);
}

#[test]
fn name_validation_matches_watch_name_rules() {
    assert_eq!(clean_workout_name("  4x400  ").unwrap(), "4x400");
    assert_eq!(
        clean_workout_name("123456789012345").unwrap(),
        "123456789012345"
    );
    for bad in ["", "   ", "1234567890123456", "Café", "Run\nFast"] {
        assert_eq!(
            clean_workout_name(bad).unwrap_err().kind(),
            "invalid_input",
            "{bad:?}"
        );
    }
}

#[test]
fn sport_validation_rejects_unknown_sports() {
    for sport in VALID_WORKOUT_SPORTS {
        assert!(validate_sport(sport).is_ok(), "{sport}");
    }
    for bad in ["", "Running", "trail_running", "yoga"] {
        assert_eq!(validate_sport(bad).unwrap_err().kind(), "invalid_input");
    }
}

#[test]
fn fit_step_count_is_one_per_step_and_steps_plus_one_per_repeat() {
    assert_eq!(count_workout_steps(&[]), 0);
    assert_eq!(
        count_workout_steps(&with_duration(SavedWorkoutDuration::Open)),
        1
    );
    assert_eq!(count_workout_steps(&repeat(2, vec![run_step()])), 2);
    assert_eq!(count_workout_steps(&repeat(2, vec![run_step(); 3])), 4);
    // Warm-up, repeat of 3 (4 FIT steps), cool-down, other.
    assert_eq!(count_workout_steps(&sample_blocks()), 7);
    assert_accepted(&sample_blocks());
}

#[test]
fn workout_needs_between_1_and_20_fit_steps() {
    assert_refused(&[], "at least one workout step");

    // A repeat of 18 steps is 19 FIT steps; one more step makes exactly 20.
    let mut exact = repeat(2, vec![run_step(); 18]);
    exact.push(SavedWorkoutBlock::Step(run_step()));
    assert_eq!(count_workout_steps(&exact), 20);
    assert_accepted(&exact);

    let mut too_many = exact.clone();
    too_many.push(SavedWorkoutBlock::Step(run_step()));
    assert_eq!(count_workout_steps(&too_many), 21);
    assert_refused(&too_many, "at most 20 FIT steps");

    let too_big_repeat = repeat(2, vec![run_step(); 20]);
    assert_refused(&too_big_repeat, "at most 20 FIT steps");
}

#[test]
fn time_duration_is_1_second_to_24_hours() {
    for seconds in [1, 86_400] {
        assert_accepted(&with_duration(SavedWorkoutDuration::Time { seconds }));
    }
    for seconds in [0, 86_401] {
        assert_refused(
            &with_duration(SavedWorkoutDuration::Time { seconds }),
            "Step time",
        );
    }
}

#[test]
fn distance_duration_is_1_metre_to_1000_km() {
    for metres in [1, 1_000_000] {
        assert_accepted(&with_duration(SavedWorkoutDuration::Distance { metres }));
    }
    for metres in [0, 1_000_001] {
        assert_refused(
            &with_duration(SavedWorkoutDuration::Distance { metres }),
            "Step distance",
        );
    }
}

#[test]
fn calories_duration_is_1_to_9999_kcal() {
    for kcal in [1, 9_999] {
        assert_accepted(&with_duration(SavedWorkoutDuration::Calories { kcal }));
    }
    for kcal in [0, 10_000] {
        assert_refused(
            &with_duration(SavedWorkoutDuration::Calories { kcal }),
            "Step calories",
        );
    }
}

#[test]
fn heart_rate_durations_are_40_to_240_bpm() {
    for bpm in [40, 240] {
        assert_accepted(&with_duration(SavedWorkoutDuration::HeartRateAbove { bpm }));
        assert_accepted(&with_duration(SavedWorkoutDuration::HeartRateBelow { bpm }));
    }
    for bpm in [0, 39, 241] {
        assert_refused(
            &with_duration(SavedWorkoutDuration::HeartRateAbove { bpm }),
            "Step heart rate",
        );
        assert_refused(
            &with_duration(SavedWorkoutDuration::HeartRateBelow { bpm }),
            "Step heart rate",
        );
    }
}

#[test]
fn open_duration_and_open_target_are_always_valid() {
    assert_accepted(&active(
        SavedWorkoutDuration::Open,
        SavedWorkoutTarget::Open,
    ));
}

#[test]
fn pace_target_is_60_to_3600_seconds_per_km_fast_first() {
    let pace = |fast, slow| {
        with_target(SavedWorkoutTarget::Pace {
            fast_seconds_per_km: fast,
            slow_seconds_per_km: slow,
        })
    };
    for (fast, slow) in [(60, 60), (60, 3_600), (3_600, 3_600)] {
        assert_accepted(&pace(fast, slow));
    }
    for (fast, slow) in [(59, 300), (310, 300), (300, 3_601), (0, 0)] {
        assert_refused(&pace(fast, slow), "Pace target");
    }
}

#[test]
fn cadence_target_is_1_to_300_low_first() {
    let cadence = |low, high| with_target(SavedWorkoutTarget::Cadence { low, high });
    for (low, high) in [(1, 1), (1, 300), (300, 300)] {
        assert_accepted(&cadence(low, high));
    }
    for (low, high) in [(0, 10), (20, 10), (10, 301)] {
        assert_refused(&cadence(low, high), "Cadence target");
    }
}

#[test]
fn heart_rate_zone_target_is_zone_1_to_5() {
    for zone in 1..=5 {
        assert_accepted(&with_target(SavedWorkoutTarget::HeartRateZone { zone }));
    }
    for zone in [0, 6] {
        assert_refused(
            &with_target(SavedWorkoutTarget::HeartRateZone { zone }),
            "Heart rate zone",
        );
    }
}

#[test]
fn custom_heart_rate_target_is_40_to_240_bpm_low_first() {
    let hr = |low_bpm, high_bpm| with_target(SavedWorkoutTarget::HeartRate { low_bpm, high_bpm });
    for (low, high) in [(40, 40), (40, 240), (240, 240)] {
        assert_accepted(&hr(low, high));
    }
    for (low, high) in [(39, 150), (170, 150), (150, 241)] {
        assert_refused(&hr(low, high), "Heart rate target");
    }
}

#[test]
fn repeat_count_is_1_to_99() {
    for count in [1, MAX_REPEAT_COUNT] {
        assert_accepted(&repeat(count, vec![run_step()]));
    }
    for count in [0, MAX_REPEAT_COUNT + 1] {
        assert_refused(&repeat(count, vec![run_step()]), "Repeat count");
    }
}

#[test]
fn repeat_needs_a_step_and_checks_every_child_step() {
    assert_refused(&repeat(2, Vec::new()), "at least one step");

    let mut bad_child = run_step();
    bad_child.duration = SavedWorkoutDuration::Time { seconds: 0 };
    assert_refused(&repeat(2, vec![run_step(), bad_child]), "Step time");

    let mut bad_target = run_step();
    bad_target.target = SavedWorkoutTarget::HeartRateZone { zone: 9 };
    assert_refused(&repeat(2, vec![bad_target, run_step()]), "Heart rate zone");

    let mut long_notes = run_step();
    long_notes.notes = "n".repeat(MAX_STEP_NOTES_CHARS + 1);
    assert_refused(&repeat(2, vec![long_notes]), "Step notes");
}

#[test]
fn step_notes_hold_at_most_200_characters() {
    // Multi-byte characters count once each, not per UTF-8 byte.
    let mut ok = run_step();
    ok.notes = "é".repeat(MAX_STEP_NOTES_CHARS);
    assert_accepted(&[SavedWorkoutBlock::Step(ok)]);

    let mut long = run_step();
    long.notes = "é".repeat(MAX_STEP_NOTES_CHARS + 1);
    assert_refused(&[SavedWorkoutBlock::Step(long)], "Step notes");
}

#[test]
fn workout_notes_hold_at_most_512_characters() {
    assert!(validate_workout_notes("").is_ok());
    assert!(validate_workout_notes(&"é".repeat(MAX_WORKOUT_NOTES_CHARS)).is_ok());
    match validate_workout_notes(&"é".repeat(MAX_WORKOUT_NOTES_CHARS + 1)) {
        Err(Error::InvalidInput(message)) => assert!(message.contains("Workout notes")),
        other => panic!("expected invalid input, got {other:?}"),
    }
}

#[test]
fn json_shape_matches_workout_ts() {
    let json = serde_json::to_value(sample_blocks()).unwrap();
    let expected = serde_json::json!([
        {
            "kind": "step",
            "stepType": "warmup",
            "notes": "Easy",
            "duration": { "kind": "open" },
            "target": { "kind": "heart_rate_zone", "zone": 2 }
        },
        {
            "kind": "repeat",
            "repeatCount": 4,
            "steps": [
                {
                    "stepType": "active",
                    "notes": "",
                    "duration": { "kind": "distance", "metres": 400 },
                    "target": { "kind": "pace", "fastSecondsPerKm": 240, "slowSecondsPerKm": 255 }
                },
                {
                    "stepType": "recovery",
                    "notes": "",
                    "duration": { "kind": "heart_rate_below", "bpm": 120 },
                    "target": { "kind": "cadence", "low": 160, "high": 170 }
                },
                {
                    "stepType": "rest",
                    "notes": "",
                    "duration": { "kind": "time", "seconds": 30 },
                    "target": { "kind": "heart_rate", "lowBpm": 100, "highBpm": 130 }
                }
            ]
        },
        {
            "kind": "step",
            "stepType": "cooldown",
            "notes": "",
            "duration": { "kind": "calories", "kcal": 50 },
            "target": { "kind": "open" }
        },
        {
            "kind": "step",
            "stepType": "other",
            "notes": "",
            "duration": { "kind": "heart_rate_above", "bpm": 150 },
            "target": { "kind": "open" }
        }
    ]);
    assert_eq!(json, expected);
    let back: Vec<SavedWorkoutBlock> = serde_json::from_value(expected).unwrap();
    assert_eq!(back, sample_blocks());
}

#[test]
fn template_notes_default_to_empty_when_missing() {
    let input: SaveWorkoutTemplateInput = serde_json::from_value(serde_json::json!({
        "name": "Run",
        "sport": "running",
        "blocks": []
    }))
    .unwrap();
    assert_eq!(input.notes, "");
    let template: SavedWorkoutTemplate = serde_json::from_value(serde_json::json!({
        "id": "t",
        "name": "Run",
        "sport": "running",
        "blocks": [],
        "serialNumber": 1,
        "timeCreated": 1,
        "updatedAt": 1
    }))
    .unwrap();
    assert_eq!(template.notes, "");
}

#[test]
fn typescript_declarations_match_workout_ts() {
    let cfg = ts_rs::Config::default();
    let template = SavedWorkoutTemplate::decl(&cfg);
    assert!(!template.contains("bigint"), "{template}");
    assert!(template.contains("updatedAt: number"), "{template}");
    assert!(template.contains("notes: string"), "{template}");
    let input = SaveWorkoutTemplateInput::decl(&cfg);
    assert!(input.contains("notes: string"), "{input}");

    let block = SavedWorkoutBlock::decl(&cfg);
    assert!(
        block.contains(r#"{ "kind": "step" } & SavedWorkoutStep"#),
        "{block}"
    );
    assert!(block.contains("steps: Array<SavedWorkoutStep>"), "{block}");
    let step = SavedWorkoutStep::decl(&cfg);
    assert!(step.contains("stepType: SavedWorkoutStepType"), "{step}");
    let target = SavedWorkoutTarget::decl(&cfg);
    assert!(target.contains("lowBpm"), "{target}");
    assert!(target.contains("fastSecondsPerKm"), "{target}");
}
