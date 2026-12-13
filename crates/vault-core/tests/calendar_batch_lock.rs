//! Integration tests for cross-process calendar locking, unique temp saves and batch ops.

use std::collections::BTreeSet;
use std::fs;
use std::path::Path;
use std::sync::{Arc, Barrier};
use std::thread;

use vault_core::calendar::{
    MAX_BATCH_CALENDAR_OPS, SaveWorkoutTemplateInput, SavedWorkoutBlock, SavedWorkoutDuration,
    SavedWorkoutStep, SavedWorkoutStepType, SavedWorkoutTarget, SetCalendarEntryInput,
    add_calendar_entries, delete_calendar_entries, delete_workout_template_counting, load_calendar,
    save_workout_template, set_calendar_entry,
};
use vault_core::paths::VaultPaths;
use vault_core::{Error, Uuid};

fn temp_paths() -> std::io::Result<(tempfile::TempDir, VaultPaths)> {
    let dir = tempfile::tempdir()?;
    let paths = VaultPaths::new(dir.path());
    Ok((dir, paths))
}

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

fn dates_for_range(count: usize) -> Vec<String> {
    (0..count)
        .map(|i| {
            let month = (i / 28) + 1;
            let day = (i % 28) + 1;
            format!("2026-{month:02}-{day:02}")
        })
        .collect()
}

fn leftover_tmp_files(dir: &Path) -> std::io::Result<Vec<String>> {
    let mut found = Vec::new();
    for entry in fs::read_dir(dir)? {
        let name = entry?.file_name().to_string_lossy().into_owned();
        if name.ends_with(".tmp") {
            found.push(name);
        }
    }
    Ok(found)
}

#[test]
fn delete_workout_template_counting_removes_calendar_entries_and_handles_missing() {
    let (_dir, paths) = temp_paths().unwrap();
    let profile_id = Uuid::new_v4();

    assert!(matches!(
        delete_workout_template_counting(&paths, profile_id, "missing"),
        Err(Error::NotFound(_))
    ));

    let unscheduled =
        save_workout_template(&paths, profile_id, run_input("Solo"), 1_700_000_000).unwrap();
    assert_eq!(
        delete_workout_template_counting(&paths, profile_id, &unscheduled.id).unwrap(),
        0
    );
    assert!(
        load_calendar(&paths, profile_id)
            .unwrap()
            .templates
            .is_empty()
    );

    let t1 = save_workout_template(&paths, profile_id, run_input("Tempo"), 1_700_000_010).unwrap();
    let t2 = save_workout_template(&paths, profile_id, run_input("Easy"), 1_700_000_020).unwrap();
    add_calendar_entries(
        &paths,
        profile_id,
        &t1.id,
        &[
            "2026-12-01".into(),
            "2026-12-03".into(),
            "2026-12-05".into(),
        ],
    )
    .unwrap();
    let kept = add_calendar_entries(
        &paths,
        profile_id,
        &t2.id,
        &["2026-12-02".into(), "2026-12-04".into()],
    )
    .unwrap();

    let removed = delete_workout_template_counting(&paths, profile_id, &t1.id).unwrap();
    assert_eq!(removed, 3);

    let after = load_calendar(&paths, profile_id).unwrap();
    assert_eq!(after.templates, vec![t2]);
    assert_eq!(after.entries, kept);

    assert!(matches!(
        delete_workout_template_counting(&paths, profile_id, &t1.id),
        Err(Error::NotFound(_))
    ));
}

#[test]
fn add_calendar_entries_batches_and_enforces_all_or_nothing_and_bounds() {
    let (_dir, paths) = temp_paths().unwrap();
    let profile_id = Uuid::new_v4();
    let calendar_file = paths.training_calendar_file(profile_id);

    // 0 and 61 dates are rejected before touching disk.
    assert!(matches!(
        add_calendar_entries(&paths, profile_id, "any", &[]),
        Err(Error::InvalidInput(_))
    ));
    assert!(matches!(
        add_calendar_entries(
            &paths,
            profile_id,
            "any",
            &dates_for_range(MAX_BATCH_CALENDAR_OPS + 1),
        ),
        Err(Error::InvalidInput(_))
    ));
    assert!(!calendar_file.exists());

    // Unknown template is rejected with NotFound.
    assert!(matches!(
        add_calendar_entries(&paths, profile_id, "missing", &["2026-12-08".into()]),
        Err(Error::NotFound(_))
    ));

    let t =
        save_workout_template(&paths, profile_id, run_input("Intervals"), 1_700_000_000).unwrap();

    // Partial invalid date fails all-or-nothing and adds 0 entries.
    assert!(matches!(
        add_calendar_entries(
            &paths,
            profile_id,
            &t.id,
            &[
                "2026-12-08".into(),
                "2026-02-29".into(),
                "2026-12-10".into(),
            ],
        ),
        Err(Error::InvalidInput(_))
    ));
    assert!(
        load_calendar(&paths, profile_id)
            .unwrap()
            .entries
            .is_empty()
    );

    // Single-date batch (lower bound = 1) succeeds.
    let single = add_calendar_entries(&paths, profile_id, &t.id, &["2026-12-07".into()]).unwrap();
    assert_eq!(single.len(), 1);
    assert_eq!(single[0].date, "2026-12-07");

    // Valid multi-date batch preserves order and assigns unique IDs.
    let batch_dates = vec![
        "2026-12-08".to_owned(),
        "2026-12-10".to_owned(),
        "2026-12-12".to_owned(),
    ];
    let created = add_calendar_entries(&paths, profile_id, &t.id, &batch_dates).unwrap();
    assert_eq!(created.len(), 3);
    assert_eq!(
        created.iter().map(|e| e.date.clone()).collect::<Vec<_>>(),
        batch_dates
    );
    assert!(created.iter().all(|e| e.template_id == t.id));
    let unique_ids: BTreeSet<&str> = created.iter().map(|e| e.id.as_str()).collect();
    assert_eq!(unique_ids.len(), 3);
    let mut expected_entries = single;
    expected_entries.extend(created);
    assert_eq!(
        load_calendar(&paths, profile_id).unwrap().entries,
        expected_entries
    );

    // Exact upper bound (60 dates) succeeds.
    let max_dates = dates_for_range(MAX_BATCH_CALENDAR_OPS);
    let max_created = add_calendar_entries(&paths, profile_id, &t.id, &max_dates).unwrap();
    assert_eq!(max_created.len(), MAX_BATCH_CALENDAR_OPS);
    assert_eq!(
        max_created
            .iter()
            .map(|e| e.date.clone())
            .collect::<Vec<_>>(),
        max_dates
    );
    assert_eq!(
        load_calendar(&paths, profile_id).unwrap().entries.len(),
        4 + MAX_BATCH_CALENDAR_OPS
    );
}

#[test]
fn delete_calendar_entries_batches_and_enforces_all_or_nothing_and_bounds() {
    let (_dir, paths) = temp_paths().unwrap();
    let profile_id = Uuid::new_v4();

    assert!(matches!(
        delete_calendar_entries(&paths, profile_id, &[]),
        Err(Error::InvalidInput(_))
    ));
    let too_many: Vec<String> = (0..=MAX_BATCH_CALENDAR_OPS)
        .map(|i| format!("id-{i}"))
        .collect();
    assert!(matches!(
        delete_calendar_entries(&paths, profile_id, &too_many),
        Err(Error::InvalidInput(_))
    ));

    let t =
        save_workout_template(&paths, profile_id, run_input("Long Run"), 1_700_000_000).unwrap();
    let entries = add_calendar_entries(
        &paths,
        profile_id,
        &t.id,
        &[
            "2026-12-01".into(),
            "2026-12-02".into(),
            "2026-12-03".into(),
            "2026-12-04".into(),
            "2026-12-05".into(),
        ],
    )
    .unwrap();

    // One valid ID + one unknown ID fails all-or-nothing and removes 0 entries.
    assert!(matches!(
        delete_calendar_entries(
            &paths,
            profile_id,
            &[entries[0].id.clone(), "missing-id".into()],
        ),
        Err(Error::NotFound(_))
    ));
    assert_eq!(load_calendar(&paths, profile_id).unwrap().entries, entries);

    // Duplicate valid IDs remove cleanly and report the true number of removed entries (5 -> 3).
    let removed = delete_calendar_entries(
        &paths,
        profile_id,
        &[
            entries[0].id.clone(),
            entries[0].id.clone(),
            entries[2].id.clone(),
        ],
    )
    .unwrap();
    assert_eq!(removed, 2);
    assert_eq!(
        load_calendar(&paths, profile_id).unwrap().entries,
        vec![entries[1].clone(), entries[3].clone(), entries[4].clone()]
    );

    // Single-ID batch (lower bound = 1) succeeds.
    assert_eq!(
        delete_calendar_entries(&paths, profile_id, std::slice::from_ref(&entries[4].id)).unwrap(),
        1
    );
    assert_eq!(
        load_calendar(&paths, profile_id).unwrap().entries,
        vec![entries[1].clone(), entries[3].clone()]
    );

    // Exact upper bound (60 IDs) succeeds.
    let sixty = add_calendar_entries(
        &paths,
        profile_id,
        &t.id,
        &dates_for_range(MAX_BATCH_CALENDAR_OPS),
    )
    .unwrap();
    let sixty_ids: Vec<String> = sixty.iter().map(|e| e.id.clone()).collect();
    let removed_sixty = delete_calendar_entries(&paths, profile_id, &sixty_ids).unwrap();
    assert_eq!(removed_sixty, MAX_BATCH_CALENDAR_OPS);
    assert_eq!(
        load_calendar(&paths, profile_id).unwrap().entries,
        vec![entries[1].clone(), entries[3].clone()]
    );
}

fn run_concurrent_create_round(
    paths: &VaultPaths,
    profile_id: Uuid,
    thread_count: usize,
) -> (BTreeSet<String>, BTreeSet<String>, Vec<Vec<String>>) {
    let barrier = Arc::new(Barrier::new(thread_count));
    let handles: Vec<_> = (0..thread_count)
        .map(|idx| {
            let paths = paths.clone();
            let barrier = Arc::clone(&barrier);
            thread::spawn(move || -> vault_core::Result<(Vec<String>, Vec<String>)> {
                barrier.wait();
                let mut template_ids = Vec::new();
                let mut entry_ids = Vec::new();

                for k in 0..3 {
                    let name = format!("T{idx}W{k}");
                    let saved = save_workout_template(
                        &paths,
                        profile_id,
                        run_input(&name),
                        1_700_000_000 + (idx as i64) * 10 + k as i64,
                    )?;
                    template_ids.push(saved.id);
                }

                let batch = add_calendar_entries(
                    &paths,
                    profile_id,
                    &template_ids[0],
                    &[
                        format!("2026-01-{:02}", idx + 1),
                        format!("2026-02-{:02}", idx + 1),
                    ],
                )?;
                entry_ids.extend(batch.into_iter().map(|e| e.id));

                let single = set_calendar_entry(
                    &paths,
                    profile_id,
                    SetCalendarEntryInput {
                        id: None,
                        template_id: template_ids[1].clone(),
                        date: format!("2026-03-{:02}", idx + 1),
                        route_id: None,
                        clear_route: false,
                    },
                )?;
                entry_ids.push(single.id);

                Ok((template_ids, entry_ids))
            })
        })
        .collect();

    let mut expected_templates = BTreeSet::new();
    let mut expected_entries = BTreeSet::new();
    let mut per_thread_entries = Vec::new();
    for handle in handles {
        let Ok(Ok((tids, eids))) = handle.join() else {
            panic!("concurrent worker failed");
        };
        expected_templates.extend(tids);
        expected_entries.extend(eids.iter().cloned());
        per_thread_entries.push(eids);
    }
    (expected_templates, expected_entries, per_thread_entries)
}

#[test]
fn calendar_concurrent_writes_across_threads_lose_no_updates_and_leave_no_tmp_files() {
    let (_dir, paths) = temp_paths().unwrap();
    let profile_id = Uuid::new_v4();
    let thread_count = 8usize;

    let (mut expected_templates, expected_entries, per_thread_entries) =
        run_concurrent_create_round(&paths, profile_id, thread_count);

    let cal = load_calendar(&paths, profile_id).unwrap();
    let actual_templates: BTreeSet<String> = cal.templates.iter().map(|t| t.id.clone()).collect();
    let actual_entries: BTreeSet<String> = cal.entries.iter().map(|e| e.id.clone()).collect();
    assert_eq!(actual_templates, expected_templates);
    assert_eq!(actual_entries, expected_entries);
    assert_eq!(cal.templates.len(), thread_count * 3);
    assert_eq!(cal.entries.len(), thread_count * 3);

    let profile_dir = paths
        .training_calendar_file(profile_id)
        .parent()
        .unwrap()
        .to_path_buf();
    assert!(leftover_tmp_files(&profile_dir).unwrap().is_empty());
    assert!(profile_dir.join("training-calendar.lock").exists());

    // Now race batch deletions and new template saves concurrently.
    let barrier = Arc::new(Barrier::new(thread_count));
    let handles: Vec<_> = per_thread_entries
        .into_iter()
        .enumerate()
        .map(|(idx, eids)| {
            let paths = paths.clone();
            let barrier = Arc::clone(&barrier);
            thread::spawn(move || {
                barrier.wait();
                let removed = delete_calendar_entries(&paths, profile_id, &eids).unwrap();
                assert_eq!(removed, 3);
                save_workout_template(
                    &paths,
                    profile_id,
                    run_input(&format!("Post{idx}")),
                    1_700_010_000 + idx as i64,
                )
                .unwrap()
                .id
            })
        })
        .collect();

    for handle in handles {
        expected_templates.insert(handle.join().unwrap());
    }

    let after = load_calendar(&paths, profile_id).unwrap();
    let after_templates: BTreeSet<String> = after.templates.iter().map(|t| t.id.clone()).collect();
    assert_eq!(after_templates, expected_templates);
    assert!(after.entries.is_empty());
    assert!(leftover_tmp_files(&profile_dir).unwrap().is_empty());
}
