//! Storage, CRUD, import and calendar-unlink tests for saved routes.

use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::sync::{Arc, Barrier};
use std::thread;

use tempfile::TempDir;

use super::*;
use crate::calendar::{
    SaveWorkoutTemplateInput, SavedWorkoutBlock, SavedWorkoutDuration, SavedWorkoutStep,
    SavedWorkoutStepType, SavedWorkoutTarget, SetCalendarEntryInput, load_calendar,
    save_workout_template, set_calendar_entry,
};
use crate::profiles::ProfileStore;
use crate::queries::test_support::{Seed, insert, insert_streams, streams, utc};

const NOW: i64 = 1_765_000_000;

struct Home {
    _dir: TempDir,
    paths: VaultPaths,
    store: ProfileStore,
}

fn home() -> Home {
    let dir = tempfile::tempdir().unwrap();
    let paths = VaultPaths::new(dir.path());
    let store = ProfileStore::with_zone_source(paths.clone(), || "Europe/London".into());
    Home {
        _dir: dir,
        paths,
        store,
    }
}

impl Home {
    fn profile(&self, name: &str) -> Uuid {
        self.store.create(name, "blue").unwrap().id
    }
}

fn pt(lat: f64, lon: f64, altitude_m: Option<f64>) -> RoutePointInput {
    RoutePointInput {
        lat,
        lon,
        altitude_m,
    }
}

pub(crate) fn input(name: &str, source: RouteSource) -> SaveRouteInput {
    SaveRouteInput {
        id: None,
        name: name.into(),
        sport: "walking".into(),
        notes: "Synthetic".into(),
        source,
        waypoints: vec![
            RouteWaypoint { lat: 0.0, lon: 0.0 },
            RouteWaypoint {
                lat: 0.0,
                lon: 0.002,
            },
        ],
        points: vec![
            pt(0.0, 0.0, Some(10.0)),
            pt(0.0, 0.001, Some(20.0)),
            pt(0.0, 0.002, Some(15.0)),
        ],
    }
}

pub(crate) fn workout() -> SaveWorkoutTemplateInput {
    SaveWorkoutTemplateInput {
        id: None,
        name: "Walk".into(),
        sport: "walking".into(),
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

fn tmp_files(paths: &VaultPaths, id: Uuid) -> Vec<String> {
    fs::read_dir(paths.profile_dir(id))
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .filter(|n| n.ends_with(".tmp"))
        .collect()
}

#[test]
fn save_list_get_update_and_delete_round_trip() {
    let h = home();
    let id = h.profile("A");
    assert!(list_route_summaries(&h.paths, id).unwrap().is_empty());

    let saved = save_route(&h.paths, id, input(" Park Loop ", RouteSource::Manual), NOW).unwrap();
    assert_eq!(saved.name, "Park Loop");
    assert_eq!(saved.source, RouteSource::Manual);
    assert_eq!(saved.points.len(), 3);
    assert_eq!(saved.waypoints.len(), 2);
    assert_eq!(saved.ascent_m, Some(10.0));
    assert_eq!(saved.descent_m, Some(5.0));
    assert_eq!(saved.updated_at, NOW);
    assert!(Uuid::parse_str(&saved.id).is_ok());
    assert!((saved.distance_m - haversine_m(0.0, 0.0, 0.0, 0.002)).abs() < 0.1);
    assert_eq!(get_route(&h.paths, id, &saved.id).unwrap(), saved);
    assert_eq!(
        list_route_summaries(&h.paths, id).unwrap(),
        vec![SavedRouteSummary::from(&saved)]
    );
    assert!(tmp_files(&h.paths, id).is_empty());

    let renamed = update_route_metadata(
        &h.paths,
        id,
        UpdateRouteMetadataInput {
            id: saved.id.clone(),
            name: "Lake Loop".into(),
            sport: "running".into(),
            notes: String::new(),
        },
        NOW + 5,
    )
    .unwrap();
    assert_eq!(renamed.name, "Lake Loop");
    assert_eq!(renamed.sport, "running");
    assert_eq!(renamed.notes, "");
    assert_eq!(renamed.points, saved.points);
    assert_eq!(renamed.updated_at, NOW + 5);

    let mut replace = input("Lake Loop", RouteSource::Routed);
    replace.id = Some(saved.id.clone());
    replace.points.truncate(2);
    replace.waypoints.clear();
    let replaced = save_route(&h.paths, id, replace, NOW + 9).unwrap();
    assert_eq!(replaced.id, saved.id);
    assert_eq!(replaced.points.len(), 2);
    assert_eq!(replaced.source, RouteSource::Routed);
    assert!(replaced.waypoints.is_empty());
    assert_eq!(
        load_routes(&h.paths, id).unwrap().routes,
        vec![replaced.clone()]
    );

    assert_eq!(delete_route(&h.paths, id, &saved.id).unwrap(), 0);
    assert!(load_routes(&h.paths, id).unwrap().routes.is_empty());
    assert!(matches!(
        get_route(&h.paths, id, &saved.id),
        Err(Error::NotFound(m)) if m.contains("saved route does not exist")
    ));
}

#[test]
fn unknown_ids_and_invalid_input_change_nothing() {
    let h = home();
    let id = h.profile("A");
    let saved = save_route(&h.paths, id, input("Keep", RouteSource::Manual), NOW).unwrap();
    let before = fs::read(h.paths.routes_file(id)).unwrap();

    let mut unknown = input("X", RouteSource::Manual);
    unknown.id = Some("missing".into());
    assert!(matches!(
        save_route(&h.paths, id, unknown, NOW),
        Err(Error::NotFound(_))
    ));
    assert!(matches!(
        delete_route(&h.paths, id, "missing"),
        Err(Error::NotFound(_))
    ));
    let meta = UpdateRouteMetadataInput {
        id: "missing".into(),
        name: "X".into(),
        sport: "walking".into(),
        notes: String::new(),
    };
    assert!(matches!(
        update_route_metadata(&h.paths, id, meta, NOW),
        Err(Error::NotFound(_))
    ));

    let mut bad = Vec::new();
    let mut long_name = input("1234567890123456", RouteSource::Manual);
    long_name.id = Some(saved.id.clone());
    bad.push(long_name);
    bad.push(input("Café", RouteSource::Manual));
    let mut sport = input("Ok", RouteSource::Manual);
    sport.sport = "swimming".into();
    bad.push(sport);
    let mut notes = input("Ok", RouteSource::Manual);
    notes.notes = "x".repeat(513);
    bad.push(notes);
    let mut lat = input("Ok", RouteSource::Manual);
    lat.points[1].lat = 90.5;
    bad.push(lat);
    let mut one = input("Ok", RouteSource::Manual);
    one.points.truncate(1);
    bad.push(one);
    let mut waypoint = input("Ok", RouteSource::Manual);
    waypoint.waypoints[0].lon = 181.0;
    bad.push(waypoint);
    for case in bad {
        assert!(
            matches!(
                save_route(&h.paths, id, case.clone(), NOW),
                Err(Error::InvalidInput(_))
            ),
            "{case:?}"
        );
    }
    let bad_meta = UpdateRouteMetadataInput {
        id: saved.id.clone(),
        name: String::new(),
        sport: "walking".into(),
        notes: String::new(),
    };
    assert!(matches!(
        update_route_metadata(&h.paths, id, bad_meta, NOW),
        Err(Error::InvalidInput(_))
    ));
    for (sport, notes) in [("yoga", String::new()), ("walking", "x".repeat(513))] {
        let meta = UpdateRouteMetadataInput {
            id: saved.id.clone(),
            name: "Ok".into(),
            sport: sport.into(),
            notes,
        };
        assert!(matches!(
            update_route_metadata(&h.paths, id, meta, NOW),
            Err(Error::InvalidInput(_))
        ));
    }
    assert_eq!(fs::read(h.paths.routes_file(id)).unwrap(), before);
}

#[test]
fn concurrent_saves_keep_every_route() {
    let h = home();
    let id = h.profile("A");
    let barrier = Arc::new(Barrier::new(8));
    let handles: Vec<_> = (0..8)
        .map(|i| {
            let paths = h.paths.clone();
            let barrier = Arc::clone(&barrier);
            thread::spawn(move || {
                barrier.wait();
                save_route(
                    &paths,
                    id,
                    input(&format!("Route {i}"), RouteSource::Manual),
                    NOW,
                )
                .unwrap()
            })
        })
        .collect();
    for handle in handles {
        handle.join().unwrap();
    }
    let mut names: Vec<String> = list_route_summaries(&h.paths, id)
        .unwrap()
        .into_iter()
        .map(|r| r.name)
        .collect();
    names.sort();
    assert_eq!(
        names,
        (0..8).map(|i| format!("Route {i}")).collect::<Vec<_>>()
    );
    assert!(tmp_files(&h.paths, id).is_empty());
}

#[test]
fn corrupt_or_newer_file_is_refused_and_never_overwritten() {
    let h = home();
    let id = h.profile("A");
    let path = h.paths.routes_file(id);
    for text in ["{broken", r#"{"version":7,"routes":[]}"#] {
        fs::write(&path, text).unwrap();
        assert!(list_route_summaries(&h.paths, id).is_err());
        assert!(save_route(&h.paths, id, input("New", RouteSource::Manual), NOW).is_err());
        assert!(delete_route(&h.paths, id, "x").is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), text);
    }
}

#[test]
fn failed_save_keeps_the_previous_file() {
    let h = home();
    let id = h.profile("A");
    let saved = save_route(&h.paths, id, input("Keep", RouteSource::Manual), NOW).unwrap();
    let folder = h.paths.profile_dir(id);
    let mode = fs::metadata(&folder).unwrap().permissions().mode();
    fs::set_permissions(&folder, fs::Permissions::from_mode(0o555)).unwrap();
    let result = save_route(&h.paths, id, input("Lost", RouteSource::Manual), NOW);
    fs::set_permissions(&folder, fs::Permissions::from_mode(mode)).unwrap();
    assert!(matches!(result, Err(Error::Io(_))));
    assert_eq!(load_routes(&h.paths, id).unwrap().routes, vec![saved]);
    assert!(tmp_files(&h.paths, id).is_empty());
}

#[test]
fn profiles_are_isolated_and_routes_survive_a_database_rebuild() {
    let h = home();
    let a = h.profile("A");
    let b = h.profile("B");
    let saved = save_route(&h.paths, a, input("Mine", RouteSource::Manual), NOW).unwrap();
    assert!(list_route_summaries(&h.paths, b).unwrap().is_empty());
    assert!(matches!(
        get_route(&h.paths, b, &saved.id),
        Err(Error::NotFound(_))
    ));
    assert!(matches!(
        delete_route(&h.paths, b, &saved.id),
        Err(Error::NotFound(_))
    ));

    drop(crate::db::open_app(&h.paths.database(a)).unwrap());
    let session = crate::import::rebuild::begin_rebuild(&h.paths, a).unwrap();
    crate::import::rebuild::commit_rebuild(session).unwrap();
    assert_eq!(get_route(&h.paths, a, &saved.id).unwrap(), saved);
}

#[test]
fn deleting_a_route_unlinks_calendar_entries_and_keeps_them_scheduled() {
    let h = home();
    let id = h.profile("A");
    let route = save_route(&h.paths, id, input("Linked", RouteSource::Routed), NOW).unwrap();
    let other = save_route(&h.paths, id, input("Other", RouteSource::Routed), NOW).unwrap();
    let template = save_workout_template(&h.paths, id, workout(), NOW).unwrap();
    let link = |date: &str, route_id: &str| {
        set_calendar_entry(
            &h.paths,
            id,
            SetCalendarEntryInput {
                id: None,
                template_id: template.id.clone(),
                date: date.into(),
                route_id: Some(route_id.into()),
                clear_route: false,
            },
        )
        .unwrap()
    };
    link("2026-12-15", &route.id);
    link("2026-12-16", &route.id);
    link("2026-12-17", &other.id);

    assert_eq!(delete_route(&h.paths, id, &route.id).unwrap(), 2);
    let calendar = load_calendar(&h.paths, id).unwrap();
    assert_eq!(calendar.entries.len(), 3);
    let links: Vec<Option<&str>> = calendar
        .entries
        .iter()
        .map(|e| e.route_id.as_deref())
        .collect();
    assert_eq!(links, [None, None, Some(other.id.as_str())]);
    // A second unlink finds nothing and leaves the file alone.
    let before = fs::read(h.paths.training_calendar_file(id)).unwrap();
    assert_eq!(
        crate::calendar::unlink_route(&h.paths.training_calendar_file(id), &route.id).unwrap(),
        0
    );
    assert_eq!(
        fs::read(h.paths.training_calendar_file(id)).unwrap(),
        before
    );
}

#[test]
fn gpx_import_saves_a_named_gpx_route() {
    let h = home();
    let id = h.profile("A");
    let gpx = r#"<gpx><trk><name>Ridge</name><trkseg>
        <trkpt lat="1.0" lon="1.0"><ele>10</ele></trkpt>
        <trkpt lat="1.001" lon="1.0"><ele>20</ele></trkpt>
    </trkseg></trk></gpx>"#;
    let route = import_gpx_route(&h.paths, id, gpx.as_bytes(), Some("file"), NOW).unwrap();
    assert_eq!(route.name, "Ridge");
    assert_eq!(route.source, RouteSource::Gpx);
    assert_eq!(route.sport, "generic");
    assert_eq!(route.ascent_m, Some(10.0));
    assert!(route.waypoints.is_empty());
    assert_eq!(load_routes(&h.paths, id).unwrap().routes.len(), 1);

    assert!(import_gpx_route(&h.paths, id, b"<gpx/>", None, NOW).is_err());
    assert_eq!(load_routes(&h.paths, id).unwrap().routes.len(), 1);
}

#[test]
fn activity_track_saves_as_an_activity_route_without_touching_the_database() {
    let h = home();
    let id = h.profile("A");
    let conn = crate::db::open_app(&h.paths.database(id)).unwrap();
    let trail = insert(&conn, &Seed::new("trail", utc("2026-06-01 08:00"), 3600));
    insert_streams(&conn, trail, &streams(50, true));
    let indoor = insert(
        &conn,
        &Seed::new("treadmill", utc("2026-06-02 08:00"), 3600),
    );
    insert_streams(&conn, indoor, &streams(50, false));
    let before = crate::queries::get_series(
        &conn,
        trail,
        SeriesOptions {
            max_points: None,
            include_positions: true,
        },
    )
    .unwrap();

    let route = save_activity_route(&h.paths, &conn, id, trail, "Ridge Loop", NOW).unwrap();
    assert_eq!(route.name, "Ridge Loop");
    assert_eq!(route.sport, "running");
    assert_eq!(route.source, RouteSource::Activity);
    assert_eq!(route.points.len(), 50);
    assert_eq!(route.points[0].lat, 55.9);
    assert_eq!(route.points[0].altitude_m, Some(50.0));
    assert!(route.waypoints.is_empty());

    assert!(matches!(
        save_activity_route(&h.paths, &conn, id, indoor, "Indoor", NOW),
        Err(Error::InvalidInput(m)) if m.contains("no GPS track")
    ));
    assert!(matches!(
        save_activity_route(&h.paths, &conn, id, 9_999, "Missing", NOW),
        Err(Error::NotFound(_))
    ));
    let after = crate::queries::get_series(
        &conn,
        trail,
        SeriesOptions {
            max_points: None,
            include_positions: true,
        },
    )
    .unwrap();
    assert_eq!(before, after);
    assert_eq!(load_routes(&h.paths, id).unwrap().routes.len(), 1);
}

#[test]
fn activity_with_two_positions_saves_and_one_position_is_refused() {
    let h = home();
    let id = h.profile("A");
    let conn = crate::db::open_app(&h.paths.database(id)).unwrap();
    let two = insert(&conn, &Seed::new("walk", utc("2026-06-01 08:00"), 60));
    insert_streams(&conn, two, &streams(2, true));
    let one = insert(&conn, &Seed::new("walk", utc("2026-06-02 08:00"), 60));
    insert_streams(&conn, one, &streams(1, true));

    let route = save_activity_route(&h.paths, &conn, id, two, "Short", NOW).unwrap();
    assert_eq!(route.points.len(), 2);
    assert!(matches!(
        save_activity_route(&h.paths, &conn, id, one, "Dot", NOW),
        Err(Error::InvalidInput(m)) if m.contains("no GPS track")
    ));
}

#[test]
fn plan_preview_measures_the_track_and_estimates_time() {
    let track = RoutedTrack {
        points: vec![pt(0.0, 0.0, Some(5.0)), pt(0.0, 0.01, Some(12.0))],
        elevation_available: true,
    };
    let preview = plan_preview(&track, "walking").unwrap();
    let distance = (haversine_m(0.0, 0.0, 0.0, 0.01) * 10.0).round() / 10.0;
    assert_eq!(preview.distance_m, distance);
    assert_eq!(
        preview.estimated_time_s,
        estimated_time_s(distance, "walking")
    );
    assert_eq!(preview.ascent_m, Some(7.0));
    assert!(preview.elevation_available);
    assert_eq!(preview.points.len(), 2);

    let flat = RoutedTrack {
        points: vec![pt(0.0, 0.0, None), pt(0.0, 0.01, None)],
        elevation_available: false,
    };
    let preview = plan_preview(&flat, "cycling").unwrap();
    assert!(!preview.elevation_available);
    assert_eq!(preview.ascent_m, None);
    assert!(preview.points.iter().all(|p| p.altitude_m.is_none()));
    assert!(plan_preview(&flat, "swimming").is_err());

    let unflagged = RoutedTrack {
        points: track.points.clone(),
        elevation_available: false,
    };
    assert!(
        !plan_preview(&unflagged, "walking")
            .unwrap()
            .elevation_available
    );
    let flagged_without_heights = RoutedTrack {
        points: flat.points.clone(),
        elevation_available: true,
    };
    let preview = plan_preview(&flagged_without_heights, "walking").unwrap();
    assert!(!preview.elevation_available);
}

/// A profile with one `routed` route linked by one calendar entry.
fn linked_route(h: &Home) -> (Uuid, SavedRoute) {
    let id = h.profile("A");
    let route = save_route(&h.paths, id, input("Linked", RouteSource::Routed), NOW).unwrap();
    let template = save_workout_template(&h.paths, id, workout(), NOW).unwrap();
    let entry = SetCalendarEntryInput {
        id: None,
        template_id: template.id,
        date: "2026-12-15".into(),
        route_id: Some(route.id.clone()),
        clear_route: false,
    };
    set_calendar_entry(&h.paths, id, entry).unwrap();
    (id, route)
}

#[test]
fn a_failed_calendar_unlink_keeps_the_route_and_a_retry_finishes_the_delete() {
    let h = home();
    let (id, route) = linked_route(&h);
    let calendar_file = h.paths.training_calendar_file(id);
    let good = fs::read(&calendar_file).unwrap();
    fs::write(&calendar_file, b"{ not json").unwrap();
    assert!(delete_route(&h.paths, id, &route.id).is_err());
    // Nothing changed, so the error is true and the route can still be deleted.
    assert_eq!(get_route(&h.paths, id, &route.id).unwrap(), route);

    fs::write(&calendar_file, &good).unwrap();
    assert_eq!(delete_route(&h.paths, id, &route.id).unwrap(), 1);
    assert!(load_routes(&h.paths, id).unwrap().routes.is_empty());
    assert_eq!(
        load_calendar(&h.paths, id).unwrap().entries[0].route_id,
        None
    );
}

#[test]
fn a_refused_or_unknown_route_never_touches_the_calendar() {
    let h = home();
    let (id, route) = linked_route(&h);
    let calendar_file = h.paths.training_calendar_file(id);
    let before = fs::read(&calendar_file).unwrap();
    let refused = remove_route(&h.paths, id, &route.id, |_| {
        Err(Error::InvalidInput("Refused.".into()))
    });
    assert!(matches!(refused, Err(Error::InvalidInput(_))));
    assert_eq!(fs::read(&calendar_file).unwrap(), before);
    assert_eq!(get_route(&h.paths, id, &route.id).unwrap(), route);

    // An unknown ID is reported as unknown, even when the calendar cannot be read.
    fs::write(&calendar_file, b"{ not json").unwrap();
    assert!(matches!(
        delete_route(&h.paths, id, "missing"),
        Err(Error::NotFound(_))
    ));
}
