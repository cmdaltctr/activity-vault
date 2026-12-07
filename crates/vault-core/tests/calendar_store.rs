//! Integration tests for profile-scoped training calendar storage (task 2.1, design D1, D2).

use std::fs;

use vault_core::archive::sha256_hex;
use vault_core::calendar::{
    FIT_EPOCH_UNIX_S, FORMAT_VERSION, SaveWorkoutTemplateInput, SavedWorkoutBlock,
    SavedWorkoutDuration, SavedWorkoutIntensity, SavedWorkoutInterval, SavedWorkoutTarget,
    SetCalendarEntryInput, TrainingCalendar, delete_calendar_entry, delete_workout_template,
    load_calendar, save_workout_template, set_calendar_entry,
};
use vault_core::db::open_app;
use vault_core::domain::{ParsedActivity, Streams};
use vault_core::import::rebuild::{begin_rebuild, commit_rebuild, insert_rebuilt};
use vault_core::import::save::{SaveOutcome, SourceFile, save_activity};
use vault_core::paths::VaultPaths;
use vault_core::profiles::ProfileStore;
use vault_core::queries::{ActivityFilter, list_activities};
use vault_core::{Error, Uuid};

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
                    low_bpm: 155,
                    high_bpm: 175,
                },
            },
            rest: SavedWorkoutInterval {
                duration: SavedWorkoutDuration::Time { seconds: 90 },
                target: SavedWorkoutTarget::Open,
            },
        },
    ]
}

fn single_run_input(id: Option<String>, name: &str, sport: &str) -> SaveWorkoutTemplateInput {
    SaveWorkoutTemplateInput {
        id,
        name: name.into(),
        sport: sport.into(),
        blocks: sample_blocks(),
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

    let e1 = set_calendar_entry(
        &paths,
        profile_id,
        SetCalendarEntryInput {
            id: None,
            template_id: t1.id.clone(),
            date: "2026-12-08".into(),
        },
    )
    .unwrap();
    let e2 = set_calendar_entry(
        &paths,
        profile_id,
        SetCalendarEntryInput {
            id: None,
            template_id: t1.id.clone(),
            date: "2026-12-10".into(),
        },
    )
    .unwrap();
    let e3 = set_calendar_entry(
        &paths,
        profile_id,
        SetCalendarEntryInput {
            id: None,
            template_id: t2.id.clone(),
            date: "2026-12-12".into(),
        },
    )
    .unwrap();

    let moved = set_calendar_entry(
        &paths,
        profile_id,
        SetCalendarEntryInput {
            id: Some(e1.id.clone()),
            template_id: t1.id.clone(),
            date: "2026-12-09".into(),
        },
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
            &parsed,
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
        insert_rebuilt(&mut session, &sha, &parsed).unwrap(),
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
