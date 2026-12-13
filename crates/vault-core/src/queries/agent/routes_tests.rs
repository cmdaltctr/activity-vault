//! Permission, redaction, protection and audit tests for the agent route tools.

use uuid::Uuid;

use super::*;
use crate::calendar::{SetCalendarEntryInput, load_calendar, save_workout_template};
use crate::domain::AgentAccess;
use crate::queries::agent::ScheduleWorkoutAction;
use crate::queries::agent::fixture::{Vault, sample_workout};
use crate::routes::{RouteWaypoint, list_route_summaries};

fn pt(lat: f64, lon: f64) -> RoutePointInput {
    RoutePointInput {
        lat,
        lon,
        altitude_m: Some(10.0 + lon * 1000.0),
    }
}

fn owner_route(vault: &Vault, id: Uuid, name: &str, source: RouteSource, n: usize) -> SavedRoute {
    let points = (0..n).map(|i| pt(51.5, i as f64 * 1e-5)).collect();
    let input = SaveRouteInput {
        id: None,
        name: name.into(),
        sport: "walking".into(),
        notes: "Near the lake".into(),
        source,
        waypoints: Vec::new(),
        points,
    };
    crate::routes::save_route(&vault.paths(), id, input, 1_700_000_000).unwrap()
}

fn routes_bytes(vault: &Vault, id: Uuid) -> Option<Vec<u8>> {
    std::fs::read(vault.paths().routes_file(id)).ok()
}

fn waypoints() -> Vec<RouteWaypoint> {
    vec![
        RouteWaypoint {
            lat: 51.5,
            lon: -0.16,
        },
        RouteWaypoint {
            lat: 51.505,
            lon: -0.17,
        },
        RouteWaypoint {
            lat: 51.5,
            lon: -0.18,
        },
    ]
}

fn plan(save: bool) -> PlanRouteRequest {
    PlanRouteRequest {
        waypoints: waypoints(),
        sport: "walking".into(),
        hill_preference: HillPreference::Flat,
        save,
        id: None,
        name: Some("Park Loop 4k".into()),
        notes: Some("Hyde Park".into()),
    }
}

fn track() -> RoutedTrack {
    RoutedTrack {
        points: vec![pt(51.5, -0.16), pt(51.505, -0.17), pt(51.5, -0.18)],
        elevation_available: true,
    }
}

fn writer(level: AgentAccess) -> (Vault, Uuid, String) {
    let vault = Vault::new();
    let id = vault.profile("Shared", level);
    vault.store.set_agent_write_routes(id, true).unwrap();
    (vault, id, id.to_string())
}

fn create_input() -> AgentSaveRouteInput {
    AgentSaveRouteInput {
        id: None,
        name: Some("Agent Loop".into()),
        sport: Some("running".into()),
        notes: Some("Riverside".into()),
        points: Some(vec![pt(51.5, 0.0), pt(51.5, 0.001)]),
    }
}

#[test]
fn off_profiles_refuse_every_route_tool_even_with_route_writes_on() {
    let (vault, id, profile) = writer(AgentAccess::Stats);
    let route = owner_route(&vault, id, "Mine", RouteSource::Manual, 2);
    vault.store.set_agent_access(id, AgentAccess::Off).unwrap();
    let before = routes_bytes(&vault, id);

    let na = |r: Result<()>| assert!(matches!(r, Err(Error::ProfileNotAvailable)), "{r:?}");
    na(vault.agent.list_routes(&profile).map(|_| ()));
    na(vault.agent.get_route(&profile, &route.id).map(|_| ()));
    na(vault.agent.check_route_write_allowed(&profile));
    na(vault.agent.save_route(&profile, create_input()).map(|_| ()));
    na(vault.agent.delete_route(&profile, &route.id).map(|_| ()));
    na(vault
        .agent
        .prepare_plan_route(&profile, &plan(true))
        .map(|_| ()));
    na(vault
        .agent
        .finish_plan_route(&profile, plan(true), &track())
        .map(|_| ()));
    na(vault
        .agent
        .list_routes(&Uuid::new_v4().to_string())
        .map(|_| ()));
    assert_eq!(routes_bytes(&vault, id), before);
}

#[test]
fn route_writes_off_refuses_writes_and_network_tools_but_allows_reads() {
    for level in [AgentAccess::Stats, AgentAccess::StatsRoutes] {
        let vault = Vault::new();
        let id = vault.profile("Shared", level);
        vault.enable_workout_writes(id);
        let profile = id.to_string();
        let route = owner_route(&vault, id, "Mine", RouteSource::Routed, 2);
        let before = routes_bytes(&vault, id);

        let off = |r: Result<()>| assert!(matches!(r, Err(Error::RouteWritesNotAllowed)), "{r:?}");
        off(vault.agent.check_route_write_allowed(&profile));
        off(vault.agent.save_route(&profile, create_input()).map(|_| ()));
        off(vault.agent.delete_route(&profile, &route.id).map(|_| ()));
        off(vault
            .agent
            .prepare_plan_route(&profile, &plan(true))
            .map(|_| ()));
        off(vault
            .agent
            .finish_plan_route(&profile, plan(true), &track())
            .map(|_| ()));
        assert_eq!(routes_bytes(&vault, id), before);
        assert_eq!(vault.agent.list_routes(&profile).unwrap().len(), 1);
    }
}

#[test]
fn stats_only_lists_routes_without_names_notes_or_coordinates() {
    let (vault, id, profile) = writer(AgentAccess::Stats);
    owner_route(&vault, id, "Home Loop", RouteSource::Gpx, 3);
    owner_route(&vault, id, "Work Loop", RouteSource::Manual, 2);

    let listed = vault.agent.list_routes(&profile).unwrap();
    assert_eq!(listed.len(), 2);
    let text = serde_json::to_string(&listed).unwrap();
    for leak in [
        "Home Loop",
        "Near the lake",
        "lat",
        "lon",
        "bounds",
        "points",
        "\"name\"",
        "notes",
    ] {
        assert!(!text.contains(leak), "{leak} leaked: {text}");
    }
    assert_eq!(listed[0].point_count, 3);
    assert_eq!(listed[0].source, RouteSource::Gpx);

    vault
        .store
        .set_agent_access(id, AgentAccess::StatsRoutes)
        .unwrap();
    let named = vault.agent.list_routes(&profile).unwrap();
    assert_eq!(named[0].name.as_deref(), Some("Home Loop"));
    assert_eq!(named[0].notes.as_deref(), Some("Near the lake"));
    let text = serde_json::to_string(&named).unwrap();
    assert!(!text.contains("lat") && !text.contains("bounds"));
}

#[test]
fn get_route_is_refused_at_stats_and_thinned_at_stats_and_routes() {
    let (vault, id, profile) = writer(AgentAccess::Stats);
    let route = owner_route(&vault, id, "Long", RouteSource::Gpx, 2_500);
    assert!(matches!(
        vault.agent.get_route(&profile, &route.id),
        Err(Error::PositionsNotShared)
    ));

    vault
        .store
        .set_agent_access(id, AgentAccess::StatsRoutes)
        .unwrap();
    let got = vault.agent.get_route(&profile, &route.id).unwrap();
    assert_eq!(got.points.len(), AGENT_MAX_ROUTE_POINTS);
    assert_eq!(got.points.first(), route.points.first());
    assert_eq!(got.points.last(), route.points.last());
    assert_eq!(got.name, "Long");
    assert_eq!(got.bounds, route.bounds);
    assert!(matches!(
        vault.agent.get_route(&profile, "missing"),
        Err(Error::NotFound(_))
    ));
}

#[test]
fn save_route_creates_manual_routes_and_needs_name_sport_and_points() {
    let (vault, id, profile) = writer(AgentAccess::Stats);
    let created = vault.agent.save_route(&profile, create_input()).unwrap();
    assert_eq!(created.source, RouteSource::Manual);
    assert_eq!(created.name, None, "no name at stats");
    assert_eq!(created.notes, None);
    assert_eq!(created.sport, "running");
    let stored = crate::routes::get_route(&vault.paths(), id, &created.id).unwrap();
    assert_eq!(stored.name, "Agent Loop");
    assert_eq!(stored.notes, "Riverside");

    for missing in [
        AgentSaveRouteInput {
            name: None,
            ..create_input()
        },
        AgentSaveRouteInput {
            sport: None,
            ..create_input()
        },
        AgentSaveRouteInput {
            points: None,
            ..create_input()
        },
    ] {
        assert!(matches!(
            vault.agent.save_route(&profile, missing),
            Err(Error::InvalidInput(m)) if m.contains("Give a name")
        ));
    }
}

#[test]
fn save_route_changes_agent_routes_and_refuses_invalid_changes() {
    let (vault, id, profile) = writer(AgentAccess::Stats);
    // Metadata-only change keeps the geometry and source.
    let routed = owner_route(&vault, id, "Snapped", RouteSource::Routed, 3);
    vault
        .store
        .set_agent_access(id, AgentAccess::StatsRoutes)
        .unwrap();
    let renamed = vault
        .agent
        .save_route(
            &profile,
            AgentSaveRouteInput {
                id: Some(routed.id.clone()),
                name: Some("Renamed".into()),
                notes: Some(String::new()),
                ..AgentSaveRouteInput::default()
            },
        )
        .unwrap();
    assert_eq!(renamed.name.as_deref(), Some("Renamed"));
    assert_eq!(renamed.notes.as_deref(), Some(""));
    assert_eq!(renamed.source, RouteSource::Routed);
    assert_eq!(renamed.point_count, 3);
    assert_eq!(renamed.sport, "walking");

    // New points make it a manual route without builder waypoints.
    let moved = vault
        .agent
        .save_route(
            &profile,
            AgentSaveRouteInput {
                id: Some(routed.id.clone()),
                sport: Some("cycling".into()),
                points: Some(vec![pt(51.0, 0.0), pt(51.0, 0.01), pt(51.0, 0.02)]),
                ..AgentSaveRouteInput::default()
            },
        )
        .unwrap();
    assert_eq!(moved.source, RouteSource::Manual);
    assert_eq!(moved.sport, "cycling");
    assert_eq!(moved.name.as_deref(), Some("Renamed"));
    let stored = crate::routes::get_route(&vault.paths(), id, &routed.id).unwrap();
    assert!(stored.waypoints.is_empty());
    assert_eq!(stored.points[0].lat, 51.0);

    let invalid = [
        AgentSaveRouteInput {
            name: Some("x".repeat(16)),
            ..AgentSaveRouteInput::default()
        },
        AgentSaveRouteInput {
            sport: Some("yoga".into()),
            ..AgentSaveRouteInput::default()
        },
        AgentSaveRouteInput {
            notes: Some("x".repeat(513)),
            ..AgentSaveRouteInput::default()
        },
        AgentSaveRouteInput {
            points: Some(vec![pt(51.0, 0.0)]),
            ..AgentSaveRouteInput::default()
        },
    ];
    let before = routes_bytes(&vault, id);
    for mut case in invalid {
        case.id = Some(routed.id.clone());
        assert!(matches!(
            vault.agent.save_route(&profile, case),
            Err(Error::InvalidInput(_))
        ));
    }
    let unknown = AgentSaveRouteInput {
        id: Some("missing".into()),
        ..AgentSaveRouteInput::default()
    };
    assert!(matches!(
        vault.agent.save_route(&profile, unknown),
        Err(Error::NotFound(_))
    ));
    assert_eq!(routes_bytes(&vault, id), before);
}

#[test]
fn owner_imported_routes_are_protected_from_every_agent_write() {
    let (vault, id, profile) = writer(AgentAccess::StatsRoutes);
    for source in [RouteSource::Gpx, RouteSource::Activity] {
        let route = owner_route(&vault, id, "Owner", source, 2);
        let before = routes_bytes(&vault, id);
        let protected = |r: Result<()>| {
            assert!(
                matches!(&r, Err(Error::InvalidInput(m)) if m == "Owner-imported routes can only be changed in Activity Vault."),
                "{r:?}"
            );
        };
        let change = AgentSaveRouteInput {
            id: Some(route.id.clone()),
            name: Some("Hijack".into()),
            ..AgentSaveRouteInput::default()
        };
        protected(vault.agent.save_route(&profile, change).map(|_| ()));
        protected(vault.agent.delete_route(&profile, &route.id).map(|_| ()));
        let replace = PlanRouteRequest {
            id: Some(route.id.clone()),
            ..plan(true)
        };
        protected(
            vault
                .agent
                .prepare_plan_route(&profile, &replace)
                .map(|_| ()),
        );
        protected(
            vault
                .agent
                .finish_plan_route(&profile, replace, &track())
                .map(|_| ()),
        );
        assert_eq!(routes_bytes(&vault, id), before);
    }
}

#[test]
fn delete_route_unlinks_calendar_entries_even_with_workout_writes_off() {
    let (vault, id, profile) = writer(AgentAccess::Stats);
    let route = owner_route(&vault, id, "Linked", RouteSource::Routed, 2);
    let paths = vault.paths();
    let template =
        save_workout_template(&paths, id, sample_workout("Z2 Walk", "walking", ""), 1).unwrap();
    for date in ["2026-12-15", "2026-12-17"] {
        crate::calendar::set_calendar_entry(
            &paths,
            id,
            SetCalendarEntryInput {
                id: None,
                template_id: template.id.clone(),
                date: date.into(),
                route_id: Some(route.id.clone()),
                clear_route: false,
            },
        )
        .unwrap();
    }

    let outcome = vault.agent.delete_route(&profile, &route.id).unwrap();
    assert_eq!(
        serde_json::to_value(&outcome).unwrap(),
        serde_json::json!({ "deletedRouteId": route.id, "unlinkedEntryCount": 2 })
    );
    assert!(list_route_summaries(&paths, id).unwrap().is_empty());
    let entries = load_calendar(&paths, id).unwrap().entries;
    assert_eq!(entries.len(), 2);
    assert!(entries.iter().all(|e| e.route_id.is_none()));
    assert!(matches!(
        vault.agent.delete_route(&profile, &route.id),
        Err(Error::NotFound(_))
    ));
}

#[test]
fn plan_route_checks_inputs_before_the_network_and_returns_the_request_body() {
    let (vault, id, profile) = writer(AgentAccess::Stats);
    let body = vault
        .agent
        .prepare_plan_route(&profile, &plan(true))
        .unwrap();
    assert_eq!(body["costing"], "pedestrian");
    assert_eq!(body["costing_options"]["pedestrian"]["use_hills"], 0.0);
    assert_eq!(body["locations"][1]["type"], "via");
    assert_eq!(body["locations"].as_array().unwrap().len(), 3);

    let bad = [
        PlanRouteRequest {
            waypoints: waypoints()[..1].to_vec(),
            ..plan(true)
        },
        PlanRouteRequest {
            sport: "swimming".into(),
            ..plan(true)
        },
        PlanRouteRequest {
            name: Some("Café".into()),
            ..plan(true)
        },
        PlanRouteRequest {
            notes: Some("x".repeat(513)),
            ..plan(true)
        },
        PlanRouteRequest {
            id: Some("any".into()),
            ..plan(false)
        },
    ];
    for request in bad {
        assert!(matches!(
            vault.agent.prepare_plan_route(&profile, &request),
            Err(Error::InvalidInput(_))
        ));
        assert!(matches!(
            vault.agent.finish_plan_route(&profile, request, &track()),
            Err(Error::InvalidInput(_))
        ));
    }
    let unknown = PlanRouteRequest {
        id: Some("missing".into()),
        ..plan(true)
    };
    assert!(matches!(
        vault.agent.prepare_plan_route(&profile, &unknown),
        Err(Error::NotFound(_))
    ));
    assert!(routes_bytes(&vault, id).is_none());
}

#[test]
fn plan_route_at_stats_saves_and_hides_names_notes_and_bounds() {
    let (vault, id, profile) = writer(AgentAccess::Stats);
    let preview = vault
        .agent
        .finish_plan_route(&profile, plan(false), &track())
        .unwrap();
    assert!(preview.id.is_none());
    assert!(routes_bytes(&vault, id).is_none(), "preview writes nothing");

    let saved = vault
        .agent
        .finish_plan_route(&profile, plan(true), &track())
        .unwrap();
    let value = serde_json::to_value(&saved).unwrap();
    let mut keys: Vec<&str> = value
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    keys.sort_unstable();
    assert_eq!(
        keys,
        [
            "ascentM",
            "descentM",
            "distanceM",
            "elevationAvailable",
            "estimatedTimeS",
            "id",
            "pointCount",
            "source",
            "sport"
        ]
    );
    assert_eq!(value["source"], "routed");
    assert_eq!(saved.point_count, 3);
    assert_eq!(saved.distance_m, preview.distance_m);
    assert_eq!(
        saved.estimated_time_s,
        crate::routes::estimated_time_s(saved.distance_m, "walking")
    );
    assert!(saved.elevation_available);
    let stored =
        crate::routes::get_route(&vault.paths(), id, saved.id.as_deref().unwrap()).unwrap();
    assert_eq!(stored.name, "Park Loop 4k");
    assert_eq!(stored.notes, "Hyde Park");
    assert_eq!(stored.source, RouteSource::Routed);
    assert_eq!(stored.waypoints, waypoints());

    let unnamed = PlanRouteRequest {
        name: None,
        notes: None,
        ..plan(true)
    };
    let default = vault
        .agent
        .finish_plan_route(&profile, unnamed, &track())
        .unwrap();
    let stored =
        crate::routes::get_route(&vault.paths(), id, default.id.as_deref().unwrap()).unwrap();
    assert_eq!(stored.name, DEFAULT_PLANNED_ROUTE_NAME);
    assert_eq!(stored.notes, "");
}

#[test]
fn plan_route_at_stats_and_routes_shows_names_and_bounds_and_can_replace() {
    let (vault, id, profile) = writer(AgentAccess::StatsRoutes);
    let preview = vault
        .agent
        .finish_plan_route(&profile, plan(false), &track())
        .unwrap();
    assert_eq!(preview.name.as_deref(), Some("Park Loop 4k"));
    assert_eq!(preview.notes.as_deref(), Some("Hyde Park"));
    assert!(preview.bounds.is_some());
    let padded = PlanRouteRequest {
        name: Some("  Park Loop 4k  ".into()),
        ..plan(false)
    };
    let echoed = vault.agent.finish_plan_route(&profile, padded, &track());
    assert_eq!(echoed.unwrap().name.as_deref(), Some("Park Loop 4k"));

    let target = owner_route(&vault, id, "Old", RouteSource::Manual, 2);
    let replace = PlanRouteRequest {
        id: Some(target.id.clone()),
        name: None,
        notes: None,
        sport: "hiking".into(),
        ..plan(true)
    };
    let replaced = vault
        .agent
        .finish_plan_route(&profile, replace, &track())
        .unwrap();
    assert_eq!(replaced.id.as_deref(), Some(target.id.as_str()));
    assert_eq!(replaced.name.as_deref(), Some("Old"));
    assert_eq!(replaced.notes.as_deref(), Some("Near the lake"));
    let stored = crate::routes::get_route(&vault.paths(), id, &target.id).unwrap();
    assert_eq!(stored.source, RouteSource::Routed);
    assert_eq!(stored.sport, "hiking");
    assert_eq!(stored.points.len(), 3);
    assert_eq!(stored.waypoints, waypoints());

    let renamed = PlanRouteRequest {
        id: Some(target.id.clone()),
        ..plan(true)
    };
    vault
        .agent
        .finish_plan_route(&profile, renamed, &track())
        .unwrap();
    let stored = crate::routes::get_route(&vault.paths(), id, &target.id).unwrap();
    assert_eq!(stored.name, "Park Loop 4k");
    assert_eq!(stored.notes, "Hyde Park");
    assert_eq!(list_route_summaries(&vault.paths(), id).unwrap().len(), 1);
}

#[test]
fn removed_profile_folder_is_not_recreated_by_route_writes() {
    let (vault, id, profile) = writer(AgentAccess::Stats);
    std::fs::remove_dir_all(vault.paths().profile_dir(id)).unwrap();
    let na = |r: Result<()>| assert!(matches!(r, Err(Error::ProfileNotAvailable)), "{r:?}");
    na(vault.agent.save_route(&profile, create_input()).map(|_| ()));
    na(vault.agent.delete_route(&profile, "x").map(|_| ()));
    na(vault
        .agent
        .finish_plan_route(&profile, plan(true), &track())
        .map(|_| ()));
    na(vault.agent.check_route_write_allowed(&profile));
    assert!(!vault.paths().profile_dir(id).exists());
}

#[test]
fn schedule_workout_links_validates_and_keeps_routes() {
    let vault = Vault::new();
    let id = vault.profile("Shared", AgentAccess::Stats);
    vault.enable_workout_writes(id);
    let profile = id.to_string();
    let route = owner_route(&vault, id, "Park", RouteSource::Gpx, 2);
    let template = vault
        .agent
        .save_workout(&profile, sample_workout("Z2 Walk", "walking", ""))
        .unwrap();
    let single = |id: Option<String>, route_id: Option<String>, clear_route: bool| {
        ScheduleWorkoutAction::Single(SetCalendarEntryInput {
            id,
            template_id: template.id.clone(),
            date: "2026-12-15".into(),
            route_id,
            clear_route,
        })
    };

    let linked = vault
        .agent
        .schedule_workout(&profile, single(None, Some(route.id.clone()), false))
        .unwrap();
    assert_eq!(linked[0].route_id.as_deref(), Some(route.id.as_str()));
    let moved = vault
        .agent
        .schedule_workout(&profile, single(Some(linked[0].id.clone()), None, false))
        .unwrap();
    assert_eq!(moved[0].route_id.as_deref(), Some(route.id.as_str()));
    let batch = vault
        .agent
        .schedule_workout(
            &profile,
            ScheduleWorkoutAction::Batch {
                template_id: template.id.clone(),
                dates: vec!["2026-12-20".into(), "2026-12-21".into()],
                route_id: Some(route.id.clone()),
                clear_route: false,
            },
        )
        .unwrap();
    assert!(
        batch
            .iter()
            .all(|e| e.route_id.as_deref() == Some(route.id.as_str()))
    );

    let before = std::fs::read(vault.paths().training_calendar_file(id)).unwrap();
    assert!(matches!(
        vault
            .agent
            .schedule_workout(&profile, single(None, Some("missing".into()), false)),
        Err(Error::NotFound(_))
    ));
    assert!(matches!(
        vault
            .agent
            .schedule_workout(&profile, single(None, Some(route.id.clone()), true)),
        Err(Error::InvalidInput(_))
    ));
    assert_eq!(
        std::fs::read(vault.paths().training_calendar_file(id)).unwrap(),
        before
    );
    let cleared = vault
        .agent
        .schedule_workout(&profile, single(Some(linked[0].id.clone()), None, true))
        .unwrap();
    assert_eq!(cleared[0].route_id, None);
}

#[test]
fn route_audit_entries_hold_only_the_operation_and_a_count() {
    let (vault, id, profile) = writer(AgentAccess::StatsRoutes);
    let created = vault.agent.save_route(&profile, create_input()).unwrap();
    vault
        .agent
        .finish_plan_route(&profile, plan(true), &track())
        .unwrap();
    vault
        .agent
        .finish_plan_route(&profile, plan(false), &track())
        .unwrap();
    vault.agent.delete_route(&profile, &created.id).unwrap();

    let logs = vault.agent.app_logs(None, Some("mcp"), None).unwrap();
    let messages: Vec<&str> = logs.entries.iter().map(|e| e.message.as_str()).collect();
    assert_eq!(
        messages,
        [
            "Saved route",
            "Planned and saved route",
            "Planned route without saving",
            "Deleted route (unlinked 0 calendar entries)"
        ]
    );
    let text = serde_json::to_string(&logs).unwrap();
    for leak in [
        "Agent Loop",
        "Riverside",
        "Park Loop",
        "Hyde Park",
        "51.5",
        created.id.as_str(),
        &id.to_string(),
        "routes.json",
    ] {
        assert!(!text.contains(leak), "{leak} leaked into the audit log");
    }
}
