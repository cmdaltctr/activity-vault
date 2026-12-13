//! Workout templates with a default saved route (ADR-025): set/clear rules, schedule-time
//! copy into new calendar entries, unlink on route delete, and profile isolation.

use std::fs;

use vault_core::calendar::{
    CalendarEntry, SaveWorkoutTemplateInput, SavedWorkoutBlock, SavedWorkoutDuration,
    SavedWorkoutStep, SavedWorkoutStepType, SavedWorkoutTarget, SavedWorkoutTemplate,
    SetCalendarEntryInput, add_calendar_entries_with_route, load_calendar, save_workout_template,
    set_calendar_entry,
};
use vault_core::paths::VaultPaths;
use vault_core::profiles::ProfileStore;
use vault_core::routes::{RoutePointInput, RouteSource, SaveRouteInput, delete_route, save_route};
use vault_core::{Error, Uuid};

const NOW: i64 = 1_700_000_000;

struct Setup {
    _dir: tempfile::TempDir,
    paths: VaultPaths,
    profile: Uuid,
    other: Uuid,
}

fn setup() -> Result<Setup, Error> {
    let dir = tempfile::tempdir()?;
    let paths = VaultPaths::new(dir.path());
    let store = ProfileStore::with_zone_source(paths.clone(), || "Europe/London".into());
    let profile = store.create("A", "blue")?.id;
    let other = store.create("B", "green")?.id;
    Ok(Setup {
        _dir: dir,
        paths,
        profile,
        other,
    })
}

fn route(s: &Setup, profile: Uuid, name: &str) -> Result<String, Error> {
    let point = |lon: f64| RoutePointInput {
        lat: 0.0,
        lon,
        altitude_m: None,
    };
    save_route(
        &s.paths,
        profile,
        SaveRouteInput {
            id: None,
            name: name.into(),
            sport: "walking".into(),
            notes: String::new(),
            source: RouteSource::Manual,
            waypoints: Vec::new(),
            points: vec![point(0.0), point(0.01)],
        },
        NOW,
    )
    .map(|route| route.id)
}

fn input(id: Option<&str>, route_id: Option<&str>, clear_route: bool) -> SaveWorkoutTemplateInput {
    SaveWorkoutTemplateInput {
        id: id.map(str::to_owned),
        name: "Z2 Walk".into(),
        sport: "walking".into(),
        notes: String::new(),
        blocks: vec![SavedWorkoutBlock::Step(SavedWorkoutStep {
            step_type: SavedWorkoutStepType::Active,
            notes: String::new(),
            duration: SavedWorkoutDuration::Time { seconds: 1800 },
            target: SavedWorkoutTarget::Open,
        })],
        route_id: route_id.map(str::to_owned),
        clear_route,
    }
}

fn save(
    s: &Setup,
    id: Option<&str>,
    route_id: Option<&str>,
    clear_route: bool,
    now: i64,
) -> Result<SavedWorkoutTemplate, Error> {
    save_workout_template(&s.paths, s.profile, input(id, route_id, clear_route), now)
}

fn schedule(
    s: &Setup,
    template: &str,
    id: Option<&str>,
    route_id: Option<&str>,
    clear_route: bool,
) -> Result<CalendarEntry, Error> {
    set_calendar_entry(
        &s.paths,
        s.profile,
        SetCalendarEntryInput {
            id: id.map(str::to_owned),
            template_id: template.into(),
            date: "2026-12-15".into(),
            route_id: route_id.map(str::to_owned),
            clear_route,
        },
    )
}

fn calendar_bytes(s: &Setup) -> std::io::Result<Vec<u8>> {
    fs::read(s.paths.training_calendar_file(s.profile))
}

#[test]
fn template_route_follows_the_set_keep_clear_rule() {
    let s = setup().unwrap();
    let park = route(&s, s.profile, "Park").unwrap();
    let hill = route(&s, s.profile, "Hill").unwrap();

    assert_eq!(save(&s, None, None, false, NOW).unwrap().route_id, None);
    // clear_route on create simply creates a template with no route.
    assert_eq!(save(&s, None, None, true, NOW).unwrap().route_id, None);
    let linked = save(&s, None, Some(&park), false, NOW).unwrap();
    assert_eq!(linked.route_id.as_deref(), Some(park.as_str()));

    // An update without route_id or clear_route keeps the route and changes nothing else.
    let kept = save(&s, Some(&linked.id), None, false, NOW + 10).unwrap();
    assert_eq!(kept, linked);
    // A new route replaces it and bumps updated_at, but not the FIT time_created.
    let moved = save(&s, Some(&linked.id), Some(&hill), false, NOW + 20).unwrap();
    assert_eq!(moved.route_id.as_deref(), Some(hill.as_str()));
    assert_eq!(moved.updated_at, NOW + 20);
    assert_eq!(moved.time_created, linked.time_created);
    let cleared = save(&s, Some(&linked.id), None, true, NOW + 30).unwrap();
    assert_eq!(cleared.route_id, None);
    assert_eq!(cleared.updated_at, NOW + 30);
    // Clearing an absent route is a no-op that keeps updated_at.
    let again = save(&s, Some(&linked.id), None, true, NOW + 40).unwrap();
    assert_eq!(again, cleared);

    let stored = load_calendar(&s.paths, s.profile).unwrap();
    assert_eq!(stored.templates[2], cleared);
}

#[test]
fn both_arguments_unknown_or_foreign_routes_write_nothing() {
    let s = setup().unwrap();
    let park = route(&s, s.profile, "Park").unwrap();
    let foreign = route(&s, s.other, "Elsewhere").unwrap();
    let template = save(&s, None, Some(&park), false, NOW).unwrap();
    let before = calendar_bytes(&s).unwrap();

    for id in [None, Some(template.id.as_str())] {
        assert!(matches!(
            save(&s, id, Some(&park), true, NOW + 1),
            Err(Error::InvalidInput(m)) if m.contains("not both")
        ));
        assert!(matches!(
            save(&s, id, Some("missing-route"), false, NOW + 1),
            Err(Error::NotFound(m)) if m.contains("saved route")
        ));
        // Profile isolation: another profile's route is unknown here.
        assert!(matches!(
            save(&s, id, Some(&foreign), false, NOW + 1),
            Err(Error::NotFound(_))
        ));
    }
    assert_eq!(calendar_bytes(&s).unwrap(), before);
    assert!(
        load_calendar(&s.paths, s.other)
            .unwrap()
            .templates
            .is_empty()
    );
}

#[test]
fn new_entries_copy_the_default_route_unless_the_caller_chooses() {
    let s = setup().unwrap();
    let park = route(&s, s.profile, "Park").unwrap();
    let hill = route(&s, s.profile, "Hill").unwrap();
    let template = save(&s, None, Some(&park), false, NOW).unwrap();

    let inherited = schedule(&s, &template.id, None, None, false).unwrap();
    assert_eq!(inherited.route_id.as_deref(), Some(park.as_str()));
    let overridden = schedule(&s, &template.id, None, Some(&hill), false).unwrap();
    assert_eq!(overridden.route_id.as_deref(), Some(hill.as_str()));
    let without = schedule(&s, &template.id, None, None, true).unwrap();
    assert_eq!(without.route_id, None);

    // A move never re-copies the default: an entry cleared on purpose stays clear.
    let moved = schedule(&s, &template.id, Some(&without.id), None, false).unwrap();
    assert_eq!(moved.route_id, None);

    // Copy at schedule time: editing the template later leaves existing entries alone.
    save(&s, Some(&template.id), Some(&hill), false, NOW + 5).unwrap();
    let entries = load_calendar(&s.paths, s.profile).unwrap().entries;
    assert_eq!(entries[0].route_id.as_deref(), Some(park.as_str()));
    let later = schedule(&s, &template.id, None, None, false).unwrap();
    assert_eq!(later.route_id.as_deref(), Some(hill.as_str()));
}

#[test]
fn batches_copy_link_or_skip_the_default_route() {
    let s = setup().unwrap();
    let park = route(&s, s.profile, "Park").unwrap();
    let hill = route(&s, s.profile, "Hill").unwrap();
    let template = save(&s, None, Some(&park), false, NOW).unwrap();
    let dates = ["2026-12-20".to_owned(), "2026-12-21".to_owned()];
    let batch = |route_id: Option<&str>, clear_route: bool| {
        add_calendar_entries_with_route(
            &s.paths,
            s.profile,
            &template.id,
            &dates,
            route_id,
            clear_route,
        )
    };
    let links = |entries: Vec<CalendarEntry>| -> Vec<Option<String>> {
        entries.into_iter().map(|e| e.route_id).collect()
    };

    assert_eq!(
        links(batch(None, false).unwrap()),
        [Some(park.clone()), Some(park)]
    );
    assert_eq!(
        links(batch(Some(&hill), false).unwrap()),
        [Some(hill.clone()), Some(hill.clone())]
    );
    assert_eq!(links(batch(None, true).unwrap()), [None, None]);

    let before = calendar_bytes(&s).unwrap();
    assert!(matches!(
        batch(Some(&hill), true),
        Err(Error::InvalidInput(_))
    ));
    assert_eq!(calendar_bytes(&s).unwrap(), before);
}

#[test]
fn deleting_a_route_clears_template_defaults_and_entries() {
    let s = setup().unwrap();
    let park = route(&s, s.profile, "Park").unwrap();
    let hill = route(&s, s.profile, "Hill").unwrap();
    let on_park = save(&s, None, Some(&park), false, NOW).unwrap();
    let on_hill = save(&s, None, Some(&hill), false, NOW).unwrap();
    schedule(&s, &on_park.id, None, None, false).unwrap();

    // The count is the unlinked calendar entries only; the template is unlinked too.
    assert_eq!(delete_route(&s.paths, s.profile, &park).unwrap(), 1);
    let calendar = load_calendar(&s.paths, s.profile).unwrap();
    assert_eq!(calendar.templates[0].route_id, None);
    assert_eq!(
        calendar.templates[1].route_id.as_deref(),
        Some(hill.as_str())
    );
    assert_eq!(calendar.entries[0].route_id, None);
    assert_eq!(calendar.templates[1], on_hill);

    // A template-only link is still cleared (the file is written with no entry change).
    assert_eq!(delete_route(&s.paths, s.profile, &hill).unwrap(), 0);
    let calendar = load_calendar(&s.paths, s.profile).unwrap();
    assert!(calendar.templates.iter().all(|t| t.route_id.is_none()));
}

#[test]
fn a_dangling_default_is_no_route_and_old_files_load_unchanged() {
    let s = setup().unwrap();
    let template = save(&s, None, None, false, NOW).unwrap();
    let path = s.paths.training_calendar_file(s.profile);

    // A version 2 file from before ADR-025 has no routeId key and none is written back.
    let text = fs::read_to_string(&path).unwrap();
    assert!(!text.contains("routeId"));
    assert_eq!(
        load_calendar(&s.paths, s.profile).unwrap().templates[0],
        template
    );

    // A default left dangling by a crash schedules with no route instead of failing.
    let dangling = text.replace("\"updatedAt\"", "\"routeId\":\"gone-route\",\"updatedAt\"");
    fs::write(&path, dangling).unwrap();
    let loaded = load_calendar(&s.paths, s.profile).unwrap();
    assert_eq!(loaded.templates[0].route_id.as_deref(), Some("gone-route"));
    let entry = schedule(&s, &template.id, None, None, false).unwrap();
    assert_eq!(entry.route_id, None);
    let batch = add_calendar_entries_with_route(
        &s.paths,
        s.profile,
        &template.id,
        &["2026-12-22".into()],
        None,
        false,
    )
    .unwrap();
    assert_eq!(batch[0].route_id, None);
}
