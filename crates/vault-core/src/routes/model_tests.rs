use serde_json::json;

use super::*;

fn is_invalid<T: std::fmt::Debug>(result: Result<T>, text: &str) -> bool {
    matches!(&result, Err(Error::InvalidInput(m)) if m.contains(text))
}

pub(crate) fn route() -> SavedRoute {
    SavedRoute {
        id: "r-1".into(),
        name: "Park Loop".into(),
        sport: "walking".into(),
        notes: "By the lake".into(),
        source: RouteSource::Routed,
        distance_m: 1234.5,
        ascent_m: Some(12.0),
        descent_m: None,
        bounds: RouteBounds {
            min_lat: 51.0,
            max_lat: 51.1,
            min_lon: -0.2,
            max_lon: -0.1,
        },
        waypoints: vec![RouteWaypoint {
            lat: 51.0,
            lon: -0.2,
        }],
        points: vec![
            RoutePoint {
                lat: 51.0,
                lon: -0.2,
                distance_m: 0.0,
                altitude_m: None,
            },
            RoutePoint {
                lat: 51.1,
                lon: -0.1,
                distance_m: 1234.5,
                altitude_m: Some(20.0),
            },
        ],
        updated_at: 1_700_000_000,
    }
}

#[test]
fn route_names_are_trimmed_watch_safe_ascii() {
    assert_eq!(clean_route_name("  Ridge Loop ").unwrap(), "Ridge Loop");
    assert_eq!(clean_route_name("A").unwrap(), "A");
    assert_eq!(clean_route_name("123456789012345").unwrap().len(), 15);
    assert!(is_invalid(clean_route_name("   "), "Enter a route name"));
    assert!(is_invalid(
        clean_route_name("1234567890123456"),
        "Route name must be at most 15"
    ));
    assert!(is_invalid(clean_route_name("Café"), "printable ASCII"));
    assert!(is_invalid(clean_route_name("a\tb"), "printable ASCII"));
}

#[test]
fn sports_notes_and_positions_are_checked() {
    for sport in VALID_ROUTE_SPORTS {
        validate_route_sport(sport).unwrap();
    }
    for bad in ["", "swimming", "Running", "trail_running"] {
        assert!(
            is_invalid(validate_route_sport(bad), "route sport"),
            "{bad}"
        );
    }
    validate_route_notes(&"x".repeat(512)).unwrap();
    validate_route_notes(&"é".repeat(512)).unwrap();
    assert!(is_invalid(validate_route_notes(&"x".repeat(513)), "512"));

    for (lat, lon) in [(90.0, 180.0), (-90.0, -180.0), (0.0, 0.0)] {
        validate_position(lat, lon).unwrap();
    }
    for (lat, lon) in [
        (90.000_001, 0.0),
        (-90.000_001, 0.0),
        (0.0, 180.000_001),
        (0.0, -180.000_001),
        (f64::NAN, 0.0),
        (0.0, f64::INFINITY),
    ] {
        assert!(
            is_invalid(validate_position(lat, lon), "latitude"),
            "{lat} {lon}"
        );
    }
}

#[test]
fn stored_waypoints_are_capped_and_checked() {
    let w = RouteWaypoint { lat: 1.0, lon: 1.0 };
    validate_stored_waypoints(&[]).unwrap();
    validate_stored_waypoints(&vec![w; MAX_STORED_WAYPOINTS]).unwrap();
    assert!(is_invalid(
        validate_stored_waypoints(&vec![w; MAX_STORED_WAYPOINTS + 1]),
        "200 waypoints"
    ));
    assert!(is_invalid(
        validate_stored_waypoints(&[
            w,
            RouteWaypoint {
                lat: 91.0,
                lon: 0.0
            }
        ]),
        "latitude"
    ));
}

#[test]
fn altitudes_outside_the_range_are_dropped() {
    assert_eq!(usable_altitude(Some(-500.0)), Some(-500.0));
    assert_eq!(usable_altitude(Some(9_000.0)), Some(9_000.0));
    assert_eq!(usable_altitude(Some(-500.1)), None);
    assert_eq!(usable_altitude(Some(9_000.1)), None);
    assert_eq!(usable_altitude(Some(-32_768.0)), None);
    assert_eq!(usable_altitude(Some(f64::NAN)), None);
    assert_eq!(usable_altitude(None), None);
}

#[test]
fn only_manual_and_routed_routes_are_agent_modifiable() {
    assert!(RouteSource::Manual.agent_may_modify());
    assert!(RouteSource::Routed.agent_may_modify());
    assert!(!RouteSource::Gpx.agent_may_modify());
    assert!(!RouteSource::Activity.agent_may_modify());
}

#[test]
fn hill_preferences_map_to_valhalla_use_hills() {
    assert_eq!(HillPreference::Flat.use_hills(), 0.0);
    assert_eq!(HillPreference::Balanced.use_hills(), 0.5);
    assert_eq!(HillPreference::Hilly.use_hills(), 1.0);
    assert_eq!(
        serde_json::from_value::<HillPreference>(json!("hilly")).unwrap(),
        HillPreference::Hilly
    );
}

#[test]
fn saved_route_json_is_camel_case_and_round_trips() {
    let r = route();
    let value = serde_json::to_value(&r).unwrap();
    assert_eq!(value["distanceM"], 1234.5);
    assert_eq!(value["ascentM"], 12.0);
    assert_eq!(value["descentM"], serde_json::Value::Null);
    assert_eq!(value["source"], "routed");
    assert_eq!(value["updatedAt"], 1_700_000_000);
    assert_eq!(value["bounds"]["minLat"], 51.0);
    assert_eq!(value["points"][0]["altitudeM"], serde_json::Value::Null);
    assert_eq!(value["points"][1]["distanceM"], 1234.5);
    assert_eq!(serde_json::from_value::<SavedRoute>(value).unwrap(), r);

    // Notes and waypoints are optional on disk.
    let mut minimal = serde_json::to_value(&r).unwrap();
    let obj = minimal.as_object_mut().unwrap();
    obj.remove("notes");
    obj.remove("waypoints");
    let loaded = serde_json::from_value::<SavedRoute>(minimal).unwrap();
    assert_eq!(loaded.notes, "");
    assert!(loaded.waypoints.is_empty());
    assert_eq!(RoutesFile::default().version, FORMAT_VERSION);
}

#[test]
fn summaries_drop_geometry_and_agent_summary_hides_names_unless_allowed() {
    let r = route();
    let summary = SavedRouteSummary::from(&r);
    assert_eq!(summary.point_count, 2);
    assert_eq!(summary.name, "Park Loop");
    assert_eq!(summary.notes, "By the lake");
    let value = serde_json::to_value(&summary).unwrap();
    assert!(value.get("points").is_none() && value.get("bounds").is_none());

    let hidden = serde_json::to_value(AgentRouteSummary::new(&r, false)).unwrap();
    let mut keys: Vec<&str> = hidden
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
            "id",
            "pointCount",
            "source",
            "sport",
            "updatedAt"
        ]
    );
    let shown = AgentRouteSummary::new(&r, true);
    assert_eq!(shown.name.as_deref(), Some("Park Loop"));
    assert_eq!(shown.notes.as_deref(), Some("By the lake"));
    assert_eq!(shown.point_count, 2);
    assert_eq!(shown.distance_m, 1234.5);
    assert_eq!(shown.updated_at, 1_700_000_000);
}
