//! Write gating, calendar mutations, SQL read-only invariants and MCP audit log privacy
//! tests for [`AgentVault`].

use super::fixture::{Vault, sample_workout, workout_step};
use super::{DeletedWorkoutOutcome, ScheduleWorkoutAction, UnscheduledOutcome};
use crate::calendar::{
    SaveWorkoutTemplateInput, SavedWorkoutBlock, SavedWorkoutDuration, SavedWorkoutStepType,
    SavedWorkoutTarget, SetCalendarEntryInput, load_calendar,
};
use crate::domain::AgentAccess;
use crate::logging::LogLevel;
use crate::{Error, Result};

fn assert_writes_not_allowed<T: std::fmt::Debug>(result: Result<T>) {
    assert!(
        matches!(result, Err(Error::WritesNotAllowed)),
        "expected WritesNotAllowed, got {result:?}"
    );
}

#[test]
fn off_profile_refuses_all_write_tools_even_when_workout_writes_was_enabled() {
    let vault = Vault::new();
    let id = vault.profile("Hidden", AgentAccess::Stats);
    vault.enable_workout_writes(id);
    vault.store.set_agent_access(id, AgentAccess::Off).unwrap();
    let profile = id.to_string();

    assert!(matches!(
        vault
            .agent
            .save_workout(&profile, sample_workout("Easy Run", "running", "")),
        Err(Error::ProfileNotAvailable)
    ));
    assert!(matches!(
        vault.agent.delete_workout(&profile, "tpl-1"),
        Err(Error::ProfileNotAvailable)
    ));
    assert!(matches!(
        vault.agent.schedule_workout(
            &profile,
            ScheduleWorkoutAction::Single(SetCalendarEntryInput {
                id: None,
                template_id: "tpl-1".into(),
                date: "2026-07-01".into(),
                route_id: None,
                clear_route: false,
            }),
        ),
        Err(Error::ProfileNotAvailable)
    ));
    assert!(matches!(
        vault.agent.schedule_workout(
            &profile,
            ScheduleWorkoutAction::Batch {
                template_id: "tpl-1".into(),
                dates: vec!["2026-07-01".into()],
                route_id: None,
                clear_route: false,
            },
        ),
        Err(Error::ProfileNotAvailable)
    ));
    assert!(matches!(
        vault
            .agent
            .unschedule_workout(&profile, &["entry-1".into()]),
        Err(Error::ProfileNotAvailable)
    ));
    assert!(!vault.paths().training_calendar_file(id).exists());
}

#[test]
fn shared_profiles_with_workout_writes_off_return_writes_not_allowed_and_leave_disk_untouched() {
    for level in [AgentAccess::Stats, AgentAccess::StatsRoutes] {
        let vault = Vault::new();
        let id = vault.profile("Shared", level);
        let profile = id.to_string();

        let seeded = crate::calendar::save_workout_template(
            &vault.paths(),
            id,
            sample_workout("Existing", "running", ""),
            1_700_000_000,
        )
        .unwrap();
        let entry = crate::calendar::set_calendar_entry(
            &vault.paths(),
            id,
            SetCalendarEntryInput {
                id: None,
                template_id: seeded.id.clone(),
                date: "2026-07-10".into(),
                route_id: None,
                clear_route: false,
            },
        )
        .unwrap();
        let before = std::fs::read(vault.paths().training_calendar_file(id)).unwrap();

        assert_writes_not_allowed(
            vault
                .agent
                .save_workout(&profile, sample_workout("Blocked", "running", "")),
        );
        assert_writes_not_allowed(vault.agent.delete_workout(&profile, &seeded.id));
        assert_writes_not_allowed(vault.agent.schedule_workout(
            &profile,
            ScheduleWorkoutAction::Single(SetCalendarEntryInput {
                id: None,
                template_id: seeded.id.clone(),
                date: "2026-07-11".into(),
                route_id: None,
                clear_route: false,
            }),
        ));
        assert_writes_not_allowed(vault.agent.schedule_workout(
            &profile,
            ScheduleWorkoutAction::Batch {
                template_id: seeded.id.clone(),
                dates: vec!["2026-07-12".into(), "2026-07-13".into()],
                route_id: None,
                clear_route: false,
            },
        ));
        assert_writes_not_allowed(vault.agent.unschedule_workout(&profile, &[entry.id]));

        let after = std::fs::read(vault.paths().training_calendar_file(id)).unwrap();
        assert_eq!(before, after, "calendar file must stay untouched");
        assert!(
            vault
                .agent
                .app_logs(None, Some("mcp"), None)
                .unwrap()
                .entries
                .is_empty(),
            "refused writes must not emit success audit logs"
        );
    }
}

#[test]
fn save_workout_creates_and_updates_in_place_preserving_serial_and_bumping_time() {
    let vault = Vault::new();
    let id = vault.profile_without_db("Runner", AgentAccess::Stats);
    vault.enable_workout_writes(id);
    let profile = id.to_string();

    let created = vault
        .agent
        .save_workout(
            &profile,
            sample_workout("5x1k Tempo", "running", "Warm up well"),
        )
        .unwrap();
    assert_eq!(created.name, "5x1k Tempo");
    assert!(created.serial_number >= 1);
    assert!(created.time_created >= 1);
    assert!(created.updated_at > 1_700_000_000);

    let mut update = sample_workout("5x1k Revised", "running", "Updated cues");
    update.id = Some(created.id.clone());
    let updated = vault.agent.save_workout(&profile, update).unwrap();
    assert_eq!(updated.id, created.id);
    assert_eq!(updated.serial_number, created.serial_number);
    assert!(updated.time_created > created.time_created);
    assert_eq!(updated.name, "5x1k Revised");
}

#[test]
fn save_workout_rejects_invalid_workouts_without_changing_disk() {
    let vault = Vault::new();
    let id = vault.profile_without_db("Runner", AgentAccess::Stats);
    vault.enable_workout_writes(id);
    let profile = id.to_string();

    vault
        .agent
        .save_workout(&profile, sample_workout("Baseline", "running", ""))
        .unwrap();
    let snapshot = std::fs::read(vault.paths().training_calendar_file(id)).unwrap();

    let invalid_cases = [
        sample_workout(&"A".repeat(16), "running", ""),
        SaveWorkoutTemplateInput {
            id: None,
            name: "Too Many".into(),
            sport: "running".into(),
            notes: String::new(),
            blocks: (0..21)
                .map(|_| {
                    SavedWorkoutBlock::Step(workout_step(
                        SavedWorkoutStepType::Active,
                        SavedWorkoutDuration::Time { seconds: 60 },
                        SavedWorkoutTarget::Open,
                    ))
                })
                .collect(),
            route_id: None,
            clear_route: false,
        },
        SaveWorkoutTemplateInput {
            id: None,
            name: "Bad HR Target".into(),
            sport: "running".into(),
            notes: String::new(),
            blocks: vec![SavedWorkoutBlock::Step(workout_step(
                SavedWorkoutStepType::Active,
                SavedWorkoutDuration::Time { seconds: 300 },
                SavedWorkoutTarget::HeartRate {
                    low_bpm: 30,
                    high_bpm: 150,
                },
            ))],
            route_id: None,
            clear_route: false,
        },
        SaveWorkoutTemplateInput {
            id: None,
            name: "Bad HR Dur".into(),
            sport: "running".into(),
            notes: String::new(),
            blocks: vec![SavedWorkoutBlock::Step(workout_step(
                SavedWorkoutStepType::Active,
                SavedWorkoutDuration::HeartRateAbove { bpm: 250 },
                SavedWorkoutTarget::Open,
            ))],
            route_id: None,
            clear_route: false,
        },
    ];

    for bad in invalid_cases {
        assert!(matches!(
            vault.agent.save_workout(&profile, bad),
            Err(Error::InvalidInput(_))
        ));
    }
    assert_eq!(
        std::fs::read(vault.paths().training_calendar_file(id)).unwrap(),
        snapshot,
        "invalid workouts must leave training-calendar.json untouched"
    );
}

#[test]
fn schedule_workout_supports_single_create_move_and_atomic_batch() {
    let vault = Vault::new();
    let id = vault.profile_without_db("Cyclist", AgentAccess::StatsRoutes);
    vault.enable_workout_writes(id);
    let profile = id.to_string();

    let tpl = vault
        .agent
        .save_workout(&profile, sample_workout("Threshold", "cycling", ""))
        .unwrap();

    let created = vault
        .agent
        .schedule_workout(
            &profile,
            ScheduleWorkoutAction::Single(SetCalendarEntryInput {
                id: None,
                template_id: tpl.id.clone(),
                date: "2026-08-01".into(),
                route_id: None,
                clear_route: false,
            }),
        )
        .unwrap();
    assert_eq!(created.len(), 1);
    let entry_id = created[0].id.clone();

    let moved = vault
        .agent
        .schedule_workout(
            &profile,
            ScheduleWorkoutAction::Single(SetCalendarEntryInput {
                id: Some(entry_id.clone()),
                template_id: tpl.id.clone(),
                date: "2026-08-03".into(),
                route_id: None,
                clear_route: false,
            }),
        )
        .unwrap();
    assert_eq!(moved.len(), 1);
    assert_eq!(moved[0].id, entry_id);
    assert_eq!(moved[0].date, "2026-08-03");
    assert_eq!(load_calendar(&vault.paths(), id).unwrap().entries.len(), 1);

    let batch = vault
        .agent
        .schedule_workout(
            &profile,
            ScheduleWorkoutAction::Batch {
                template_id: tpl.id.clone(),
                dates: vec![
                    "2026-08-05".into(),
                    "2026-08-07".into(),
                    "2026-08-09".into(),
                    "2026-08-11".into(),
                ],
                route_id: None,
                clear_route: false,
            },
        )
        .unwrap();
    assert_eq!(batch.len(), 4);
    assert_eq!(load_calendar(&vault.paths(), id).unwrap().entries.len(), 5);

    let before_bad = std::fs::read(vault.paths().training_calendar_file(id)).unwrap();
    let bad_batch = vault.agent.schedule_workout(
        &profile,
        ScheduleWorkoutAction::Batch {
            template_id: tpl.id,
            dates: vec!["2026-08-15".into(), "2026-02-30".into()],
            route_id: None,
            clear_route: false,
        },
    );
    assert!(matches!(bad_batch, Err(Error::InvalidInput(_))));
    assert_eq!(
        std::fs::read(vault.paths().training_calendar_file(id)).unwrap(),
        before_bad
    );
}

#[test]
fn unschedule_workout_removes_single_or_batch_and_rejects_partial_unknown_atomically() {
    let vault = Vault::new();
    let id = vault.profile_without_db("Runner", AgentAccess::Stats);
    vault.enable_workout_writes(id);
    let profile = id.to_string();

    let tpl = vault
        .agent
        .save_workout(&profile, sample_workout("Intervals", "running", ""))
        .unwrap();
    let batch = vault
        .agent
        .schedule_workout(
            &profile,
            ScheduleWorkoutAction::Batch {
                template_id: tpl.id,
                dates: vec![
                    "2026-09-01".into(),
                    "2026-09-03".into(),
                    "2026-09-05".into(),
                    "2026-09-07".into(),
                ],
                route_id: None,
                clear_route: false,
            },
        )
        .unwrap();

    let single = vault
        .agent
        .unschedule_workout(&profile, std::slice::from_ref(&batch[0].id))
        .unwrap();
    assert_eq!(
        single,
        UnscheduledOutcome {
            removed_entry_count: 1
        }
    );

    let before_bad = std::fs::read(vault.paths().training_calendar_file(id)).unwrap();
    let partial = vault
        .agent
        .unschedule_workout(&profile, &[batch[1].id.clone(), "missing-entry-id".into()]);
    assert!(matches!(partial, Err(Error::NotFound(_))));
    assert_eq!(
        std::fs::read(vault.paths().training_calendar_file(id)).unwrap(),
        before_bad
    );

    let multi = vault
        .agent
        .unschedule_workout(&profile, &[batch[1].id.clone(), batch[2].id.clone()])
        .unwrap();
    assert_eq!(
        multi,
        UnscheduledOutcome {
            removed_entry_count: 2
        }
    );
    let left = load_calendar(&vault.paths(), id).unwrap().entries;
    assert_eq!(left, vec![batch[3].clone()]);
}

#[test]
fn delete_workout_removes_template_and_its_three_entries_only() {
    let vault = Vault::new();
    let id = vault.profile_without_db("Runner", AgentAccess::Stats);
    vault.enable_workout_writes(id);
    let profile = id.to_string();

    let tpl_a = vault
        .agent
        .save_workout(&profile, sample_workout("Delete Me", "running", ""))
        .unwrap();
    let tpl_b = vault
        .agent
        .save_workout(&profile, sample_workout("Keep Me", "running", ""))
        .unwrap();

    vault
        .agent
        .schedule_workout(
            &profile,
            ScheduleWorkoutAction::Batch {
                template_id: tpl_a.id.clone(),
                dates: vec![
                    "2026-10-01".into(),
                    "2026-10-03".into(),
                    "2026-10-05".into(),
                ],
                route_id: None,
                clear_route: false,
            },
        )
        .unwrap();
    let kept = vault
        .agent
        .schedule_workout(
            &profile,
            ScheduleWorkoutAction::Single(SetCalendarEntryInput {
                id: None,
                template_id: tpl_b.id.clone(),
                date: "2026-10-02".into(),
                route_id: None,
                clear_route: false,
            }),
        )
        .unwrap();

    let outcome = vault.agent.delete_workout(&profile, &tpl_a.id).unwrap();
    assert_eq!(
        outcome,
        DeletedWorkoutOutcome {
            deleted_template_id: tpl_a.id,
            removed_entry_count: 3,
        }
    );

    let remaining = load_calendar(&vault.paths(), id).unwrap();
    assert_eq!(remaining.templates.len(), 1);
    assert_eq!(remaining.templates[0].id, tpl_b.id);
    assert_eq!(remaining.entries, kept);
}

#[test]
fn run_sql_stays_read_only_even_when_workout_writes_are_enabled() {
    let vault = Vault::new();
    let id = vault.profile("A", AgentAccess::StatsRoutes);
    vault.enable_workout_writes(id);
    vault.seed_ride(id, 10);
    let profile = id.to_string();

    let err = vault
        .agent
        .run_sql(&profile, "DELETE FROM activities")
        .unwrap_err();
    assert!(matches!(err, Error::InvalidInput(_)), "{err:?}");
    assert!(err.to_string().contains("read-only"), "{err}");

    let count: i64 = vault
        .app_db(id)
        .query_row("SELECT count(*) FROM activities", [], |r| r.get(0))
        .unwrap();
    assert_eq!(count, 1);
}

fn run_all_audit_writes(vault: &Vault, profile: &str) -> Vec<String> {
    let tpl = vault
        .agent
        .save_workout(
            profile,
            sample_workout("TempoSecret12", "running", "DoNotLogNote99"),
        )
        .unwrap();
    let single = vault
        .agent
        .schedule_workout(
            profile,
            ScheduleWorkoutAction::Single(SetCalendarEntryInput {
                id: None,
                template_id: tpl.id.clone(),
                date: "2026-11-15".into(),
                route_id: None,
                clear_route: false,
            }),
        )
        .unwrap();
    let batch = vault
        .agent
        .schedule_workout(
            profile,
            ScheduleWorkoutAction::Batch {
                template_id: tpl.id.clone(),
                dates: vec![
                    "2026-11-17".into(),
                    "2026-11-19".into(),
                    "2026-11-21".into(),
                ],
                route_id: None,
                clear_route: false,
            },
        )
        .unwrap();
    vault
        .agent
        .unschedule_workout(profile, std::slice::from_ref(&single[0].id))
        .unwrap();
    vault.agent.delete_workout(profile, &tpl.id).unwrap();

    let mut ids = vec![tpl.id, single[0].id.clone()];
    ids.extend(batch.into_iter().map(|e| e.id));
    ids
}

#[test]
fn write_operations_emit_privacy_safe_mcp_audit_logs() {
    let vault = Vault::new();
    let id = vault.profile_without_db("SecretRunnerAlice", AgentAccess::Stats);
    vault.enable_workout_writes(id);
    let profile = id.to_string();
    let generated_ids = run_all_audit_writes(&vault, &profile);

    let logs = vault.agent.app_logs(None, Some("mcp"), None).unwrap();
    assert_eq!(logs.entries.len(), 5);
    assert!(
        logs.entries
            .iter()
            .all(|e| e.level == LogLevel::Info && e.target == "mcp")
    );
    let messages: Vec<&str> = logs.entries.iter().map(|e| e.message.as_str()).collect();
    assert_eq!(
        messages,
        [
            "Saved workout template",
            "Scheduled 1 calendar entry",
            "Scheduled 3 calendar entries",
            "Unscheduled 1 calendar entries",
            "Deleted workout template (removed 3 entries)",
        ]
    );
    let fields: Vec<Option<&str>> = logs.entries.iter().map(|e| e.fields.as_deref()).collect();
    assert_eq!(
        fields,
        [
            None,
            Some("{\"count\":1}"),
            Some("{\"count\":3}"),
            Some("{\"count\":1}"),
            Some("{\"removedEntries\":3}"),
        ]
    );

    let serialised = serde_json::to_string(&logs).unwrap();
    let home = vault.home.path().to_string_lossy();
    let mut secrets: Vec<&str> = vec![
        &profile,
        "SecretRunnerAlice",
        "TempoSecret12",
        "DoNotLogNote99",
        "2026-11-15",
        "2026-11-17",
        "2026-11-19",
        "2026-11-21",
        home.as_ref(),
    ];
    secrets.extend(generated_ids.iter().map(String::as_str));
    for secret in secrets {
        assert!(
            !serialised.contains(secret),
            "audit log leaked forbidden token {secret:?}: {serialised}"
        );
    }
}

#[test]
fn write_refuses_and_does_not_recreate_a_deleted_profile_folder() {
    let vault = Vault::new();
    let id = vault.profile_without_db("Runner", AgentAccess::Stats);
    vault.enable_workout_writes(id);
    let folder = vault.paths().profile_dir(id);
    std::fs::remove_dir_all(&folder).unwrap();

    let err = vault
        .agent
        .save_workout(&id.to_string(), sample_workout("Orphan", "running", ""))
        .unwrap_err();
    assert!(matches!(err, Error::ProfileNotAvailable), "{err:?}");
    assert!(!folder.exists(), "profile folder must not be recreated");
}

/// Saves a two-point "Park" route in the profile and returns it.
fn park_route(vault: &Vault, id: crate::Uuid) -> Result<crate::routes::SavedRoute> {
    let point = |lon: f64| crate::routes::RoutePointInput {
        lat: 0.0,
        lon,
        altitude_m: None,
    };
    crate::routes::save_route(
        &vault.paths(),
        id,
        crate::routes::SaveRouteInput {
            id: None,
            name: "Park".into(),
            sport: "walking".into(),
            notes: String::new(),
            source: crate::routes::RouteSource::Manual,
            waypoints: Vec::new(),
            points: vec![point(0.0), point(0.01)],
        },
        1_700_000_000,
    )
}

#[test]
fn save_workout_links_a_default_route_with_workout_writes_only() {
    let vault = Vault::new();
    let id = vault.profile("Shared", AgentAccess::Stats);
    let profile = id.to_string();
    let route = park_route(&vault, id).unwrap();
    let with_route = |route_id: Option<String>, clear_route: bool| SaveWorkoutTemplateInput {
        route_id,
        clear_route,
        ..sample_workout("Z2 Walk", "walking", "")
    };

    // Linking a route is a workout write: refused while workout writes are off.
    assert_writes_not_allowed(
        vault
            .agent
            .save_workout(&profile, with_route(Some(route.id.clone()), false)),
    );
    // Workout writes alone allow it; route writes stay off and routes.json is not touched.
    vault.enable_workout_writes(id);
    let routes_before = std::fs::read(vault.paths().routes_file(id)).unwrap();
    let saved = vault
        .agent
        .save_workout(&profile, with_route(Some(route.id.clone()), false))
        .unwrap();
    assert_eq!(saved.route_id.as_deref(), Some(route.id.as_str()));
    let entries = vault
        .agent
        .schedule_workout(
            &profile,
            ScheduleWorkoutAction::Batch {
                template_id: saved.id.clone(),
                dates: vec!["2026-12-20".into()],
                route_id: None,
                clear_route: false,
            },
        )
        .unwrap();
    assert_eq!(entries[0].route_id.as_deref(), Some(route.id.as_str()));
    assert!(matches!(
        vault
            .agent
            .save_workout(&profile, with_route(Some("missing".into()), false)),
        Err(Error::NotFound(_))
    ));
    let cleared = vault
        .agent
        .save_workout(
            &profile,
            SaveWorkoutTemplateInput {
                id: Some(saved.id.clone()),
                ..with_route(None, true)
            },
        )
        .unwrap();
    assert_eq!(cleared.route_id, None);
    assert_eq!(
        std::fs::read(vault.paths().routes_file(id)).unwrap(),
        routes_before
    );
    // At Stats only, the calendar shows the opaque route ID (as `list_routes` does), never
    // the route's name or points.
    let view = vault
        .agent
        .training_calendar(&profile, None, None, false)
        .unwrap();
    let text = serde_json::to_string(&view).unwrap();
    assert!(text.contains(&route.id));
    assert!(!text.contains("Park"));
}
