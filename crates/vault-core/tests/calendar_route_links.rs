//! Calendar entries linked to saved routes (saved-routes design D2, D5).

use std::fs;

use vault_core::calendar::{
    CalendarEntry, SaveWorkoutTemplateInput, SavedWorkoutBlock, SavedWorkoutDuration,
    SavedWorkoutStep, SavedWorkoutStepType, SavedWorkoutTarget, SetCalendarEntryInput,
    add_calendar_entries_with_route, load_calendar, save_workout_template, set_calendar_entry,
};
use vault_core::paths::VaultPaths;
use vault_core::profiles::ProfileStore;
use vault_core::routes::{RoutePointInput, RouteSource, SaveRouteInput, delete_route, save_route};
use vault_core::{Error, Uuid};

struct Setup {
    _dir: tempfile::TempDir,
    paths: VaultPaths,
    profile: Uuid,
    template: String,
}

fn setup() -> Result<Setup, Error> {
    let dir = tempfile::tempdir()?;
    let paths = VaultPaths::new(dir.path());
    let store = ProfileStore::with_zone_source(paths.clone(), || "Europe/London".into());
    let profile = store.create("A", "blue")?.id;
    let template = save_workout_template(
        &paths,
        profile,
        SaveWorkoutTemplateInput {
            id: None,
            name: "Z2 Walk".into(),
            sport: "walking".into(),
            notes: String::new(),
            blocks: vec![SavedWorkoutBlock::Step(SavedWorkoutStep {
                step_type: SavedWorkoutStepType::Active,
                notes: String::new(),
                duration: SavedWorkoutDuration::Time { seconds: 1800 },
                target: SavedWorkoutTarget::Open,
            })],
            route_id: None,
            clear_route: false,
        },
        1_700_000_000,
    )?
    .id;
    Ok(Setup {
        _dir: dir,
        paths,
        profile,
        template,
    })
}

fn route(s: &Setup, name: &str) -> Result<String, Error> {
    let point = |lon: f64| RoutePointInput {
        lat: 0.0,
        lon,
        altitude_m: None,
    };
    save_route(
        &s.paths,
        s.profile,
        SaveRouteInput {
            id: None,
            name: name.into(),
            sport: "walking".into(),
            notes: String::new(),
            source: RouteSource::Manual,
            waypoints: Vec::new(),
            points: vec![point(0.0), point(0.01)],
        },
        1_700_000_000,
    )
    .map(|r| r.id)
}

fn set(
    s: &Setup,
    id: Option<&str>,
    date: &str,
    route_id: Option<&str>,
    clear_route: bool,
) -> Result<CalendarEntry, Error> {
    set_calendar_entry(
        &s.paths,
        s.profile,
        SetCalendarEntryInput {
            id: id.map(str::to_owned),
            template_id: s.template.clone(),
            date: date.into(),
            route_id: route_id.map(str::to_owned),
            clear_route,
        },
    )
}

#[test]
fn route_link_follows_the_four_case_rule() {
    let s = setup().unwrap();
    let park = route(&s, "Park Loop 4k").unwrap();
    let hill = route(&s, "Hill Reps").unwrap();

    // Create without a route: no link. Create with a route: linked.
    let plain = set(&s, None, "2026-12-14", None, false).unwrap();
    assert_eq!(plain.route_id, None);
    let linked = set(&s, None, "2026-12-15", Some(&park), false).unwrap();
    assert_eq!(linked.route_id.as_deref(), Some(park.as_str()));
    // clear_route on create simply creates an unlinked entry.
    assert_eq!(
        set(&s, None, "2026-12-16", None, true).unwrap().route_id,
        None
    );

    // Move without route_id or clear_route keeps the link.
    let moved = set(&s, Some(&linked.id), "2026-12-18", None, false).unwrap();
    assert_eq!(moved.date, "2026-12-18");
    assert_eq!(moved.route_id.as_deref(), Some(park.as_str()));
    // A new route_id replaces it; clear_route removes it.
    let relinked = set(&s, Some(&linked.id), "2026-12-18", Some(&hill), false).unwrap();
    assert_eq!(relinked.route_id.as_deref(), Some(hill.as_str()));
    let cleared = set(&s, Some(&linked.id), "2026-12-19", None, true).unwrap();
    assert_eq!(cleared.route_id, None);
    // Linking an unlinked entry on a move works too.
    let late = set(&s, Some(&plain.id), "2026-12-20", Some(&park), false).unwrap();
    assert_eq!(late.route_id.as_deref(), Some(park.as_str()));

    let on_disk = load_calendar(&s.paths, s.profile).unwrap();
    assert_eq!(on_disk.entries.len(), 3);
    assert_eq!(on_disk.entries[1], cleared);
    assert_eq!(on_disk.entries[0], late);
}

#[test]
fn both_route_arguments_or_an_unknown_route_write_nothing() {
    let s = setup().unwrap();
    let park = route(&s, "Park").unwrap();
    let entry = set(&s, None, "2026-12-15", Some(&park), false).unwrap();
    let before = fs::read(s.paths.training_calendar_file(s.profile)).unwrap();

    assert!(matches!(
        set(&s, None, "2026-12-16", Some(&park), true),
        Err(Error::InvalidInput(m)) if m.contains("not both")
    ));
    assert!(matches!(
        set(&s, Some(&entry.id), "2026-12-16", Some(&park), true),
        Err(Error::InvalidInput(_))
    ));
    for id in [None, Some(entry.id.as_str())] {
        assert!(matches!(
            set(&s, id, "2026-12-16", Some("missing-route"), false),
            Err(Error::NotFound(m)) if m.contains("saved route")
        ));
    }
    assert!(matches!(
        add_calendar_entries_with_route(
            &s.paths,
            s.profile,
            &s.template,
            &["2026-12-20".into(), "2026-12-21".into()],
            Some("missing-route"),
            false,
        ),
        Err(Error::NotFound(_))
    ));
    assert_eq!(
        fs::read(s.paths.training_calendar_file(s.profile)).unwrap(),
        before
    );
}

#[test]
fn batch_entries_link_the_route_and_delete_unlinks_them() {
    let s = setup().unwrap();
    let park = route(&s, "Park").unwrap();
    let batch = add_calendar_entries_with_route(
        &s.paths,
        s.profile,
        &s.template,
        &["2026-12-20".into(), "2026-12-21".into()],
        Some(&park),
        false,
    )
    .unwrap();
    assert!(
        batch
            .iter()
            .all(|e| e.route_id.as_deref() == Some(park.as_str()))
    );

    assert_eq!(delete_route(&s.paths, s.profile, &park).unwrap(), 2);
    let entries = load_calendar(&s.paths, s.profile).unwrap().entries;
    assert_eq!(entries.len(), 2);
    assert!(entries.iter().all(|e| e.route_id.is_none()));
    assert!(matches!(
        set(&s, None, "2026-12-22", Some(&park), false),
        Err(Error::NotFound(_))
    ));
}

#[test]
fn legacy_entries_without_route_id_load_and_are_written_without_it() {
    let s = setup().unwrap();
    let path = s.paths.training_calendar_file(s.profile);
    let mut value: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    value["entries"] = serde_json::json!([
        { "id": "e1", "templateId": s.template, "date": "2026-12-01" }
    ]);
    fs::write(&path, value.to_string()).unwrap();

    let calendar = load_calendar(&s.paths, s.profile).unwrap();
    assert_eq!(calendar.entries[0].route_id, None);
    let moved = set(&s, Some("e1"), "2026-12-02", None, false).unwrap();
    assert_eq!(moved.route_id, None);
    let on_disk: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    assert_eq!(on_disk["version"], 2);
    assert!(on_disk["entries"][0].get("routeId").is_none());

    let park = route(&s, "Park").unwrap();
    set(&s, Some("e1"), "2026-12-02", Some(&park), false).unwrap();
    let on_disk: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    assert_eq!(on_disk["entries"][0]["routeId"], park.as_str());
}

#[test]
fn deleting_an_unlinked_route_leaves_the_calendar_file_alone() {
    let s = setup().unwrap();
    let park = route(&s, "Park").unwrap();
    let path = s.paths.training_calendar_file(s.profile);
    fs::remove_file(&path).unwrap();

    assert_eq!(delete_route(&s.paths, s.profile, &park).unwrap(), 0);
    assert!(!path.exists());
}
