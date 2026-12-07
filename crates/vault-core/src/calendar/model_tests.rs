//! Unit tests for training calendar model and validation (task 2.1).

use super::*;
use crate::queries::period::parse_local_date;

fn sample_blocks() -> Vec<SavedWorkoutBlock> {
    vec![
        SavedWorkoutBlock::Step {
            label: "Warm up".into(),
            intensity: SavedWorkoutIntensity::Warmup,
            duration: SavedWorkoutDuration::Time { seconds: 600 },
            target: SavedWorkoutTarget::Open,
        },
        SavedWorkoutBlock::Repeat {
            repeat_count: 4,
            work: SavedWorkoutInterval {
                duration: SavedWorkoutDuration::Distance { metres: 400 },
                target: SavedWorkoutTarget::HeartRate {
                    low_bpm: 150,
                    high_bpm: 170,
                },
            },
            rest: SavedWorkoutInterval {
                duration: SavedWorkoutDuration::Time { seconds: 120 },
                target: SavedWorkoutTarget::Pace {
                    fast_seconds_per_km: 260,
                    slow_seconds_per_km: 300,
                },
            },
        },
    ]
}

fn single_step(
    duration: SavedWorkoutDuration,
    target: SavedWorkoutTarget,
) -> Vec<SavedWorkoutBlock> {
    vec![SavedWorkoutBlock::Step {
        label: "S".into(),
        intensity: SavedWorkoutIntensity::Active,
        duration,
        target,
    }]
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
fn sport_and_step_count_validation_rejects_invalid_inputs() {
    for sport in VALID_WORKOUT_SPORTS {
        assert!(validate_sport(sport).is_ok(), "{sport}");
    }
    for bad in ["", "Running", "trail_running", "yoga"] {
        assert_eq!(validate_sport(bad).unwrap_err().kind(), "invalid_input");
    }

    assert!(validate_blocks(&sample_blocks()).is_ok());
    assert_eq!(count_workout_steps(&sample_blocks()), 4);
    assert_eq!(validate_blocks(&[]).unwrap_err().kind(), "invalid_input");

    // 7 repeat blocks = 21 FIT steps (> MAX_WORKOUT_STEPS of 20).
    let repeat = sample_blocks()[1].clone();
    let too_many = vec![repeat.clone(); 7];
    assert_eq!(count_workout_steps(&too_many), 21);
    assert_eq!(
        validate_blocks(&too_many).unwrap_err().kind(),
        "invalid_input"
    );

    // 6 repeat blocks + 2 steps = 20 FIT steps (exact boundary allowed).
    let mut exact = vec![repeat; 6];
    exact.push(sample_blocks()[0].clone());
    exact.push(sample_blocks()[0].clone());
    assert_eq!(count_workout_steps(&exact), 20);
    assert!(validate_blocks(&exact).is_ok());
}

#[test]
fn step_duration_and_target_bounds_are_checked() {
    let invalid_cases = [
        single_step(
            SavedWorkoutDuration::Time { seconds: 0 },
            SavedWorkoutTarget::Open,
        ),
        single_step(
            SavedWorkoutDuration::Distance { metres: 0 },
            SavedWorkoutTarget::Open,
        ),
        single_step(
            SavedWorkoutDuration::Open,
            SavedWorkoutTarget::HeartRate {
                low_bpm: 39,
                high_bpm: 150,
            },
        ),
        single_step(
            SavedWorkoutDuration::Open,
            SavedWorkoutTarget::HeartRate {
                low_bpm: 170,
                high_bpm: 150,
            },
        ),
        single_step(
            SavedWorkoutDuration::Open,
            SavedWorkoutTarget::HeartRate {
                low_bpm: 150,
                high_bpm: 241,
            },
        ),
        single_step(
            SavedWorkoutDuration::Open,
            SavedWorkoutTarget::Pace {
                fast_seconds_per_km: 59,
                slow_seconds_per_km: 300,
            },
        ),
        single_step(
            SavedWorkoutDuration::Open,
            SavedWorkoutTarget::Pace {
                fast_seconds_per_km: 310,
                slow_seconds_per_km: 300,
            },
        ),
    ];
    for blocks in invalid_cases {
        assert_eq!(
            validate_blocks(&blocks).unwrap_err().kind(),
            "invalid_input"
        );
    }

    let zero_repeat = [SavedWorkoutBlock::Repeat {
        repeat_count: 0,
        work: SavedWorkoutInterval {
            duration: SavedWorkoutDuration::Time { seconds: 60 },
            target: SavedWorkoutTarget::Open,
        },
        rest: SavedWorkoutInterval {
            duration: SavedWorkoutDuration::Time { seconds: 60 },
            target: SavedWorkoutTarget::Open,
        },
    }];
    assert_eq!(
        validate_blocks(&zero_repeat).unwrap_err().kind(),
        "invalid_input"
    );
}

#[test]
fn exact_inclusive_step_boundaries_are_accepted() {
    let valid_boundaries = [
        single_step(
            SavedWorkoutDuration::Time { seconds: 1 },
            SavedWorkoutTarget::HeartRate {
                low_bpm: 150,
                high_bpm: 150,
            },
        ),
        single_step(
            SavedWorkoutDuration::Distance { metres: 1 },
            SavedWorkoutTarget::Pace {
                fast_seconds_per_km: 60,
                slow_seconds_per_km: 60,
            },
        ),
    ];
    for blocks in valid_boundaries {
        assert!(validate_blocks(&blocks).is_ok());
    }
}

#[test]
fn json_and_typescript_shapes_match_workout_ts() {
    let blocks = sample_blocks();
    let json = serde_json::to_value(&blocks).unwrap();
    assert_eq!(
        json,
        serde_json::json!([
            {
                "kind": "step",
                "label": "Warm up",
                "intensity": "warmup",
                "duration": { "kind": "time", "seconds": 600 },
                "target": { "kind": "open" }
            },
            {
                "kind": "repeat",
                "repeatCount": 4,
                "work": {
                    "duration": { "kind": "distance", "metres": 400 },
                    "target": { "kind": "heart_rate", "lowBpm": 150, "highBpm": 170 }
                },
                "rest": {
                    "duration": { "kind": "time", "seconds": 120 },
                    "target": {
                        "kind": "pace",
                        "fastSecondsPerKm": 260,
                        "slowSecondsPerKm": 300
                    }
                }
            }
        ])
    );

    let cfg = ts_rs::Config::default();
    let template_decl = SavedWorkoutTemplate::decl(&cfg);
    assert!(!template_decl.contains("bigint"), "{template_decl}");
    assert!(
        template_decl.contains("updatedAt: number"),
        "{template_decl}"
    );
    let target_decl = SavedWorkoutTarget::decl(&cfg);
    assert!(target_decl.contains("lowBpm"), "{target_decl}");
    assert!(target_decl.contains("fastSecondsPerKm"), "{target_decl}");
    let block_decl = SavedWorkoutBlock::decl(&cfg);
    assert!(block_decl.contains("repeatCount"), "{block_decl}");
}
