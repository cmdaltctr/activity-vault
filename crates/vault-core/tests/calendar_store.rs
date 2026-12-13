//! Integration tests for profile-scoped training calendar storage (design D1 to D3, ADR-019).

use std::fs;

use vault_core::archive::sha256_hex;
use vault_core::calendar::{
    FIT_EPOCH_UNIX_S, FORMAT_VERSION, MAX_WORKOUT_NOTES_CHARS, SaveWorkoutTemplateInput,
    SavedWorkoutBlock, SavedWorkoutDuration, SavedWorkoutStep, SavedWorkoutStepType,
    SavedWorkoutTarget, SetCalendarEntryInput, TrainingCalendar, delete_calendar_entry,
    delete_workout_template, load_calendar, save_workout_template, set_calendar_entry,
};
use vault_core::db::open_app;
use vault_core::domain::{ParsedActivity, Streams};
use vault_core::import::rebuild::{begin_rebuild, commit_rebuild, insert_rebuilt};
use vault_core::import::save::{SaveOutcome, SourceFile, save_activity};
use vault_core::paths::VaultPaths;
use vault_core::profiles::ProfileStore;
use vault_core::queries::{ActivityFilter, list_activities};
use vault_core::{Error, Uuid};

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

fn sample_blocks() -> Vec<SavedWorkoutBlock> {
    vec![
        SavedWorkoutBlock::Step(step(
            SavedWorkoutStepType::Warmup,
            SavedWorkoutDuration::Time { seconds: 600 },
            SavedWorkoutTarget::Open,
        )),
        SavedWorkoutBlock::Repeat {
            repeat_count: 4,
            steps: vec![
                step(
                    SavedWorkoutStepType::Active,
                    SavedWorkoutDuration::Distance { metres: 400 },
                    SavedWorkoutTarget::HeartRate {
                        low_bpm: 155,
                        high_bpm: 175,
                    },
                ),
                step(
                    SavedWorkoutStepType::Recovery,
                    SavedWorkoutDuration::Time { seconds: 90 },
                    SavedWorkoutTarget::HeartRateZone { zone: 1 },
                ),
            ],
        },
    ]
}

fn single_run_input(id: Option<String>, name: &str, sport: &str) -> SaveWorkoutTemplateInput {
    SaveWorkoutTemplateInput {
        id,
        name: name.into(),
        sport: sport.into(),
        notes: "Steady effort".into(),
        blocks: sample_blocks(),
        route_id: None,
        clear_route: false,
    }
}

/// An unlinked calendar entry input.
fn entry_input(id: Option<&str>, template_id: &str, date: &str) -> SetCalendarEntryInput {
    SetCalendarEntryInput {
        id: id.map(str::to_owned),
        template_id: template_id.to_owned(),
        date: date.to_owned(),
        route_id: None,
        clear_route: false,
    }
}

fn temp_paths() -> std::io::Result<(tempfile::TempDir, VaultPaths)> {
    let dir = tempfile::tempdir()?;
    let paths = VaultPaths::new(dir.path());
    Ok((dir, paths))
}

fn minimal_parsed_activity() -> ParsedActivity {
    ParsedActivity {
        device_serial: 1001,
        device_product: Some("fenix3_hr".into()),
        time_created: 1_700_000_000,
        session_index: 0,
        multisport: None,
        sport: "running".into(),
        sub_sport: None,
        start_time_utc: 1_700_000_000,
        utc_offset_s: 0,
        offset_estimated: false,
        distance: Some(5_000.0),
        elapsed_time: Some(1_500.0),
        moving_time: Some(1_490.0),
        timer_time: Some(1_490.0),
        ascent: Some(40.0),
        descent: Some(38.0),
        min_altitude: Some(10.0),
        max_altitude: Some(50.0),
        avg_heart_rate: Some(152),
        max_heart_rate: Some(174),
        calories: Some(380),
        avg_speed: Some(3.35),
        max_speed: Some(4.1),
        avg_cadence: Some(174),
        max_cadence: Some(182),
        steps: Some(4_300),
        avg_power: None,
        max_power: None,
        aerobic_training_effect: None,
        anaerobic_training_effect: None,
        hr_zones: None,
        best_efforts: Vec::new(),
        pool_length: None,
        num_lengths: None,
        laps: Vec::new(),
        streams: Streams::default(),
    }
}

#[test]
fn template_and_entry_crud_and_cascade_delete() {
    let (_dir, paths) = temp_paths().unwrap();
    let profile_id = Uuid::new_v4();

    let empty = load_calendar(&paths, profile_id).unwrap();
    assert_eq!(empty, TrainingCalendar::default());
    assert_eq!(empty.version, FORMAT_VERSION);

    let t1 = save_workout_template(
        &paths,
        profile_id,
        single_run_input(None, "  4x400 Run  ", "running"),
        1_700_000_000,
    )
    .unwrap();
    assert_eq!(t1.name, "4x400 Run");
    assert!(t1.serial_number >= 1);
    assert_eq!(t1.time_created, (1_700_000_000 - FIT_EPOCH_UNIX_S) as u32);
    assert_eq!(t1.updated_at, 1_700_000_000);

    let t2 = save_workout_template(
        &paths,
        profile_id,
        single_run_input(None, "Easy Spin", "cycling"),
        1_700_000_100,
    )
    .unwrap();
    assert_ne!(t1.id, t2.id);
    assert_ne!(t1.serial_number, t2.serial_number);

    let e1 =
        set_calendar_entry(&paths, profile_id, entry_input(None, &t1.id, "2026-12-08")).unwrap();
    let e2 =
        set_calendar_entry(&paths, profile_id, entry_input(None, &t1.id, "2026-12-10")).unwrap();
    let e3 =
        set_calendar_entry(&paths, profile_id, entry_input(None, &t2.id, "2026-12-12")).unwrap();

    let moved = set_calendar_entry(
        &paths,
        profile_id,
        entry_input(Some(&e1.id), &t1.id, "2026-12-09"),
    )
    .unwrap();
    assert_eq!(moved.id, e1.id);
    assert_eq!(moved.date, "2026-12-09");

    delete_calendar_entry(&paths, profile_id, &e2.id).unwrap();
    assert_eq!(
        load_calendar(&paths, profile_id).unwrap().entries,
        vec![moved, e3.clone()]
    );

    delete_workout_template(&paths, profile_id, &t1.id).unwrap();
    let after = load_calendar(&paths, profile_id).unwrap();
    assert_eq!(after.templates, vec![t2]);
    assert_eq!(after.entries, vec![e3]);
}

#[test]
fn editing_template_bumps_time_created_and_keeps_serial_number() {
    let (_dir, paths) = temp_paths().unwrap();
    let profile_id = Uuid::new_v4();

    let created = save_workout_template(
        &paths,
        profile_id,
        single_run_input(None, "Intervals", "running"),
        1_700_000_000,
    )
    .unwrap();

    let unchanged = save_workout_template(
        &paths,
        profile_id,
        single_run_input(Some(created.id.clone()), "Intervals", "running"),
        1_700_000_050,
    )
    .unwrap();
    assert_eq!(unchanged.serial_number, created.serial_number);
    assert_eq!(unchanged.time_created, created.time_created);

    let bumped_same_sec = save_workout_template(
        &paths,
        profile_id,
        single_run_input(Some(created.id.clone()), "Intervals v2", "running"),
        1_700_000_000,
    )
    .unwrap();
    assert_eq!(bumped_same_sec.serial_number, created.serial_number);
    assert_eq!(bumped_same_sec.time_created, created.time_created + 1);

    let bumped_later = save_workout_template(
        &paths,
        profile_id,
        single_run_input(Some(created.id.clone()), "Intervals v2", "cycling"),
        1_700_000_500,
    )
    .unwrap();
    assert_eq!(bumped_later.serial_number, created.serial_number);
    assert_eq!(
        bumped_later.time_created,
        (1_700_000_500 - FIT_EPOCH_UNIX_S) as u32
    );
    assert_eq!(bumped_later.updated_at, 1_700_000_500);

    let mut notes_input = single_run_input(Some(created.id.clone()), "Intervals v2", "cycling");
    notes_input.notes = "New notes".into();
    let bumped_notes =
        save_workout_template(&paths, profile_id, notes_input, 1_700_000_500).unwrap();
    assert_eq!(bumped_notes.notes, "New notes");
    assert_eq!(bumped_notes.serial_number, created.serial_number);
    assert_eq!(bumped_notes.time_created, bumped_later.time_created + 1);

    let mut blocks_input = single_run_input(Some(created.id.clone()), "Intervals v2", "cycling");
    blocks_input.notes = "New notes".into();
    blocks_input.blocks.truncate(1);
    let bumped_blocks =
        save_workout_template(&paths, profile_id, blocks_input, 1_700_000_500).unwrap();
    assert_eq!(bumped_blocks.blocks, sample_blocks()[..1]);
    assert_eq!(bumped_blocks.time_created, bumped_notes.time_created + 1);
    assert_eq!(
        load_calendar(&paths, profile_id).unwrap().templates,
        vec![bumped_blocks]
    );
}

#[test]
fn invalid_notes_or_steps_are_refused_without_writing() {
    let (_dir, paths) = temp_paths().unwrap();
    let profile_id = Uuid::new_v4();
    let file = paths.training_calendar_file(profile_id);

    let mut long_notes = single_run_input(None, "Run", "running");
    long_notes.notes = "n".repeat(MAX_WORKOUT_NOTES_CHARS + 1);
    assert!(matches!(
        save_workout_template(&paths, profile_id, long_notes, 1_700_000_000),
        Err(Error::InvalidInput(m)) if m.contains("Workout notes")
    ));

    let mut bad_zone = single_run_input(None, "Run", "running");
    bad_zone.blocks = vec![SavedWorkoutBlock::Step(step(
        SavedWorkoutStepType::Active,
        SavedWorkoutDuration::Open,
        SavedWorkoutTarget::HeartRateZone { zone: 6 },
    ))];
    assert!(matches!(
        save_workout_template(&paths, profile_id, bad_zone, 1_700_000_000),
        Err(Error::InvalidInput(m)) if m.contains("Heart rate zone")
    ));
    assert!(!file.exists());
}

#[test]
fn version_1_calendar_upgrades_on_load_and_is_written_as_version_2_on_next_save() {
    let (_dir, paths) = temp_paths().unwrap();
    let profile_id = Uuid::new_v4();
    let file = paths.training_calendar_file(profile_id);
    fs::create_dir_all(file.parent().unwrap()).unwrap();
    let v1 = r#"{"version":1,"templates":[{"id":"tpl-1","name":"4x400","sport":"running","blocks":[{"kind":"step","label":"Warm up","intensity":"warmup","duration":{"kind":"time","seconds":600},"target":{"kind":"open"}},{"kind":"repeat","repeatCount":4,"work":{"duration":{"kind":"distance","metres":400},"target":{"kind":"heart_rate","lowBpm":155,"highBpm":175}},"rest":{"duration":{"kind":"time","seconds":90},"target":{"kind":"open"}}},{"kind":"step","label":"Cool down","intensity":"cooldown","duration":{"kind":"open"},"target":{"kind":"open"}}],"serialNumber":123456789,"timeCreated":1100000000,"updatedAt":1731000000}],"entries":[{"id":"ent-1","templateId":"tpl-1","date":"2026-12-07"}]}"#;
    fs::write(&file, v1).unwrap();

    let loaded = load_calendar(&paths, profile_id).unwrap();
    assert_eq!(fs::read_to_string(&file).unwrap(), v1);
    let template = &loaded.templates[0];
    assert_eq!(template.serial_number, 123_456_789);
    assert_eq!(template.time_created, 1_100_000_000);
    assert_eq!(template.notes, "");
    assert_eq!(
        template.blocks,
        vec![
            SavedWorkoutBlock::Step(step(
                SavedWorkoutStepType::Warmup,
                SavedWorkoutDuration::Time { seconds: 600 },
                SavedWorkoutTarget::Open,
            )),
            SavedWorkoutBlock::Repeat {
                repeat_count: 4,
                steps: vec![
                    step(
                        SavedWorkoutStepType::Active,
                        SavedWorkoutDuration::Distance { metres: 400 },
                        SavedWorkoutTarget::HeartRate {
                            low_bpm: 155,
                            high_bpm: 175,
                        },
                    ),
                    step(
                        SavedWorkoutStepType::Rest,
                        SavedWorkoutDuration::Time { seconds: 90 },
                        SavedWorkoutTarget::Open,
                    ),
                ],
            },
            SavedWorkoutBlock::Step(step(
                SavedWorkoutStepType::Cooldown,
                SavedWorkoutDuration::Open,
                SavedWorkoutTarget::Open,
            )),
        ]
    );

    // Any save writes version 2 and keeps the FIT identity that pairs watch schedules.
    set_calendar_entry(
        &paths,
        profile_id,
        SetCalendarEntryInput {
            id: None,
            template_id: "tpl-1".into(),
            date: "2026-12-14".into(),
            route_id: None,
            clear_route: false,
        },
    )
    .unwrap();
    let on_disk: serde_json::Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    assert_eq!(on_disk["version"], 2);
    let after = load_calendar(&paths, profile_id).unwrap();
    assert_eq!(after.templates, loaded.templates);
    assert_eq!(after.entries.len(), 2);
}

#[test]
fn newer_calendar_is_refused_and_never_overwritten() {
    let (_dir, paths) = temp_paths().unwrap();
    let profile_id = Uuid::new_v4();
    let file = paths.training_calendar_file(profile_id);
    fs::create_dir_all(file.parent().unwrap()).unwrap();
    let v3 = r#"{"version":3,"templates":[],"entries":[]}"#;
    fs::write(&file, v3).unwrap();

    assert!(matches!(
        load_calendar(&paths, profile_id),
        Err(Error::InvalidInput(m)) if m.contains("Update Activity Vault")
    ));
    assert!(matches!(
        save_workout_template(
            &paths,
            profile_id,
            single_run_input(None, "New", "running"),
            1_700_000_100,
        ),
        Err(Error::InvalidInput(_))
    ));
    assert_eq!(fs::read_to_string(&file).unwrap(), v3);
}

#[test]
fn missing_ids_and_invalid_dates_are_refused() {
    let (_dir, paths) = temp_paths().unwrap();
    let profile_id = Uuid::new_v4();

    assert!(matches!(
        save_workout_template(
            &paths,
            profile_id,
            single_run_input(Some("missing".into()), "Run", "running"),
            1_700_000_000,
        ),
        Err(Error::NotFound(_))
    ));
    assert!(matches!(
        delete_workout_template(&paths, profile_id, "missing"),
        Err(Error::NotFound(_))
    ));
    assert!(matches!(
        set_calendar_entry(
            &paths,
            profile_id,
            SetCalendarEntryInput {
                id: None,
                template_id: "missing".into(),
                date: "2026-12-08".into(),
                route_id: None,
                clear_route: false,
            },
        ),
        Err(Error::NotFound(_))
    ));
    assert!(matches!(
        delete_calendar_entry(&paths, profile_id, "missing"),
        Err(Error::NotFound(_))
    ));

    let t = save_workout_template(
        &paths,
        profile_id,
        single_run_input(None, "Run", "running"),
        1_700_000_000,
    )
    .unwrap();
    for bad_date in ["2026-02-29", "2026-13-01", "12-08-2026", ""] {
        let entry = SetCalendarEntryInput {
            id: None,
            template_id: t.id.clone(),
            date: bad_date.into(),
            route_id: None,
            clear_route: false,
        };
        assert!(
            matches!(
                set_calendar_entry(&paths, profile_id, entry),
                Err(Error::InvalidInput(_))
            ),
            "{bad_date}"
        );
    }

    let missing_entry = SetCalendarEntryInput {
        id: Some("no-such-entry".into()),
        template_id: t.id,
        date: "2026-12-08".into(),
        route_id: None,
        clear_route: false,
    };
    assert!(matches!(
        set_calendar_entry(&paths, profile_id, missing_entry),
        Err(Error::NotFound(_))
    ));
}

#[test]
fn corrupt_json_is_refused_and_never_overwritten() {
    let (_dir, paths) = temp_paths().unwrap();
    let profile_id = Uuid::new_v4();
    let file = paths.training_calendar_file(profile_id);
    fs::create_dir_all(file.parent().unwrap()).unwrap();
    fs::write(&file, "{corrupt json").unwrap();

    assert!(matches!(
        load_calendar(&paths, profile_id),
        Err(Error::Json(_))
    ));
    assert!(matches!(
        save_workout_template(
            &paths,
            profile_id,
            single_run_input(None, "New", "running"),
            1_700_000_100,
        ),
        Err(Error::Json(_))
    ));
    assert_eq!(fs::read_to_string(&file).unwrap(), "{corrupt json");
}

#[test]
fn profiles_are_isolated_and_calendar_survives_database_rebuild() {
    let (_dir, paths) = temp_paths().unwrap();
    let store = ProfileStore::with_zone_source(paths.clone(), || "Europe/London".into());
    let profile_a = store.create("Alex", "blue").unwrap();
    let profile_b = store.create("Sam", "teal").unwrap();

    let bytes = b"synthetic-fit-bytes-for-rebuild";
    let sha = sha256_hex(bytes);
    let parsed = minimal_parsed_activity();
    {
        let mut conn = open_app(&paths.database(profile_a.id)).unwrap();
        let outcome = save_activity(
            &mut conn,
            &paths.archive_dir(profile_a.id),
            &SourceFile {
                sha256: &sha,
                source_name: "run.fit",
                bytes,
            },
            std::slice::from_ref(&parsed),
        )
        .unwrap();
        assert_eq!(outcome, SaveOutcome::Imported);
    }

    let tpl_a = save_workout_template(
        &paths,
        profile_a.id,
        single_run_input(None, "Threshold 20m", "running"),
        1_700_000_000,
    )
    .unwrap();
    let entry_a = set_calendar_entry(
        &paths,
        profile_a.id,
        SetCalendarEntryInput {
            id: None,
            template_id: tpl_a.id.clone(),
            date: "2026-12-15".into(),
            route_id: None,
            clear_route: false,
        },
    )
    .unwrap();

    assert_eq!(
        load_calendar(&paths, profile_b.id).unwrap(),
        TrainingCalendar::default()
    );

    let mut session = begin_rebuild(&paths, profile_a.id).unwrap();
    assert_eq!(session.hashes(), std::slice::from_ref(&sha));
    assert_eq!(session.read_file(&sha).unwrap(), bytes);
    assert_eq!(
        insert_rebuilt(&mut session, &sha, std::slice::from_ref(&parsed)).unwrap(),
        SaveOutcome::Imported
    );
    assert_eq!(commit_rebuild(session).unwrap().activities_stored, 1);

    let conn = open_app(&paths.database(profile_a.id)).unwrap();
    assert_eq!(
        list_activities(&conn, &ActivityFilter::default())
            .unwrap()
            .len(),
        1
    );
    let reloaded = load_calendar(&paths, profile_a.id).unwrap();
    assert_eq!(reloaded.templates, vec![tpl_a]);
    assert_eq!(reloaded.entries, vec![entry_a]);
    assert_eq!(
        load_calendar(&paths, profile_b.id).unwrap(),
        TrainingCalendar::default()
    );
}
