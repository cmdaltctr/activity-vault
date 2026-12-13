//! IPC tests of the saved route commands (task 3.3) on the real command list. Every GPX
//! file and route is synthetic; "Snap to paths" talks to a local fake server only.

use std::fs;
use std::path::Path;
use std::time::Duration;

use serde_json::{Value, json};
use vault_core::routes::MAX_GPX_BYTES;

use super::ipc_harness::{Harness, NO_OPEN_PROFILE, assert_error};
use crate::net_throttle::FileThrottle;
use crate::routes::fake_http::{
    FakeServer, PARK_PATH, assert_no_connection, silent_listener, valhalla_reply,
};
use crate::state::PickKind;

const PARK_GPX: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="synthetic">
  <trk><name>Park Loop</name><type>running</type><trkseg>
    <trkpt lat="51.5070" lon="-0.1660"><ele>20</ele></trkpt>
    <trkpt lat="51.5079" lon="-0.1660"><ele>24</ele></trkpt>
    <trkpt lat="51.5088" lon="-0.1660"><ele>28</ele></trkpt>
  </trkseg></trk>
</gpx>"#;

/// The file the fake GPX dialog returns while it exists: `<home>/picked.gpx`.
fn picked(home: &Path) -> std::path::PathBuf {
    home.join("picked.gpx")
}

/// A harness whose GPX dialog returns [`picked`] when the file exists, else cancels.
fn gpx_harness() -> (Harness, std::path::PathBuf) {
    let mut file = None;
    let h = Harness::with_setup(|state, home| {
        let path = picked(home);
        file = Some(path.clone());
        state.picker =
            Box::new(move |kind| (kind == PickKind::Gpx && path.exists()).then(|| path.clone()));
    });
    (h, file.unwrap())
}

fn open(h: &Harness, name: &str) -> String {
    let id = h.create(name);
    h.ok("open_profile", json!({ "id": id }));
    id
}

fn manual_route(name: &str) -> Value {
    json!({
        "name": name,
        "sport": "walking",
        "notes": "Flat loop",
        "source": "manual",
        "waypoints": [{ "lat": 51.507, "lon": -0.166 }, { "lat": 51.5097, "lon": -0.166 }],
        "points": PARK_PATH.iter().map(|&(lat, lon)| json!({ "lat": lat, "lon": lon })).collect::<Vec<_>>(),
    })
}

#[test]
fn route_commands_need_an_open_profile() {
    let h = Harness::new();
    let calls = [
        ("list_saved_routes", json!({})),
        ("get_saved_route", json!({ "routeId": "r1" })),
        ("save_saved_route", json!({ "input": manual_route("Loop") })),
        (
            "update_saved_route_metadata",
            json!({ "input": { "id": "r1", "name": "Loop", "sport": "walking" } }),
        ),
        ("delete_saved_route", json!({ "routeId": "r1" })),
        ("import_gpx_route", json!({})),
        (
            "save_activity_as_route",
            json!({ "activityId": 1, "name": "Run" }),
        ),
    ];
    for (cmd, args) in calls {
        assert_error(&h.err(cmd, args), "invalid_input", NO_OPEN_PROFILE);
    }
}

#[test]
fn routes_are_saved_listed_renamed_and_deleted_with_calendar_unlinking() {
    let h = Harness::new();
    open(&h, "Alex");
    assert_eq!(h.ok("list_saved_routes", json!({})), json!([]));

    let saved = h.ok(
        "save_saved_route",
        json!({ "input": manual_route("Park Loop") }),
    );
    let route_id = saved["id"].as_str().unwrap().to_owned();
    assert_eq!(saved["source"], "manual");
    assert_eq!(saved["points"].as_array().unwrap().len(), 4);
    assert!(saved["distanceM"].as_f64().unwrap() > 290.0);

    let list = h.ok("list_saved_routes", json!({}));
    assert_eq!(list.as_array().unwrap().len(), 1);
    assert_eq!(list[0]["id"], route_id.as_str());
    assert_eq!(list[0]["pointCount"], 4);
    assert!(
        list[0].get("points").is_none(),
        "summaries hold no geometry"
    );
    assert_eq!(
        h.ok("get_saved_route", json!({ "routeId": route_id })),
        saved
    );

    let renamed = h.ok(
        "update_saved_route_metadata",
        json!({ "input": { "id": route_id, "name": "Lake Walk", "sport": "hiking", "notes": "" } }),
    );
    assert_eq!(renamed["name"], "Lake Walk");
    assert_eq!(renamed["sport"], "hiking");
    assert_eq!(renamed["points"], saved["points"]);

    let template = h.ok(
        "save_workout_template",
        json!({ "input": {
            "name": "Easy", "sport": "walking", "notes": "",
            "blocks": [{ "kind": "step", "stepType": "active", "notes": "",
                "duration": { "kind": "time", "seconds": 600 }, "target": { "kind": "open" } }]
        } }),
    );
    h.ok(
        "set_calendar_entry",
        json!({ "input": { "templateId": template["id"], "date": "2026-06-10", "routeId": route_id, "clearRoute": false } }),
    );

    assert_eq!(
        h.ok("delete_saved_route", json!({ "routeId": route_id })),
        1
    );
    assert_eq!(h.ok("list_saved_routes", json!({})), json!([]));
    let calendar = h.ok("get_training_calendar", json!({}));
    assert_eq!(calendar["entries"].as_array().unwrap().len(), 1);
    assert!(calendar["entries"][0].get("routeId").is_none());
    assert_eq!(
        h.err("get_saved_route", json!({ "routeId": route_id }))["kind"],
        "not_found"
    );
    assert_eq!(
        h.err("delete_saved_route", json!({ "routeId": route_id }))["kind"],
        "not_found"
    );
}

#[test]
fn an_invalid_route_is_refused_and_nothing_is_saved() {
    let h = Harness::new();
    open(&h, "Alex");
    let mut bad = manual_route("Park Loop");
    bad["sport"] = json!("swimming");
    assert_eq!(
        h.err("save_saved_route", json!({ "input": bad }))["kind"],
        "invalid_input"
    );
    let mut long = manual_route("A name far too long");
    long["sport"] = json!("walking");
    assert_eq!(
        h.err("save_saved_route", json!({ "input": long }))["kind"],
        "invalid_input"
    );
    assert_eq!(h.ok("list_saved_routes", json!({})), json!([]));
}

#[test]
fn import_gpx_route_reads_the_picked_file_or_returns_null_when_cancelled() {
    let (h, file) = gpx_harness();
    open(&h, "Alex");
    assert_eq!(h.ok("import_gpx_route", json!({})), Value::Null);

    fs::write(&file, PARK_GPX).unwrap();
    let route = h.ok("import_gpx_route", json!({}));
    assert_eq!(route["source"], "gpx");
    assert_eq!(route["name"], "Park Loop");
    assert_eq!(route["sport"], "running");
    assert_eq!(route["points"].as_array().unwrap().len(), 3);
    assert_eq!(route["waypoints"], json!([]));
    assert_eq!(
        h.ok("list_saved_routes", json!({}))
            .as_array()
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn import_gpx_route_refuses_a_file_over_ten_megabytes() {
    let (h, file) = gpx_harness();
    open(&h, "Alex");
    fs::write(&file, vec![b' '; MAX_GPX_BYTES + 1]).unwrap();
    assert_error(
        &h.err("import_gpx_route", json!({})),
        "invalid_input",
        "This GPX file is larger than 10 MB.",
    );
    fs::write(&file, "<gpx><trk></trk></gpx>").unwrap();
    assert_eq!(
        h.err("import_gpx_route", json!({}))["kind"],
        "invalid_input"
    );
    assert_eq!(h.ok("list_saved_routes", json!({})), json!([]));
}

#[test]
fn an_activity_track_is_saved_as_a_route() {
    let h = Harness::new();
    let id = h.create("Alex");
    h.insert_activity(&id);
    h.ok("open_profile", json!({ "id": id }));
    let activities = h.ok("list_activities", json!({ "filter": {} }));
    let activity_id = activities[0]["id"].as_i64().unwrap();

    let route = h.ok(
        "save_activity_as_route",
        json!({ "activityId": activity_id, "name": "Morning Run" }),
    );
    assert_eq!(route["source"], "activity");
    assert_eq!(route["name"], "Morning Run");
    assert_eq!(route["sport"], "running");
    assert_eq!(route["points"].as_array().unwrap().len(), 3);
    assert_eq!(
        h.err(
            "save_activity_as_route",
            json!({ "activityId": activity_id + 100, "name": "Missing" }),
        )["kind"],
        "not_found"
    );
}

#[test]
fn snap_route_to_paths_returns_a_preview_without_saving() {
    let server = FakeServer::start(vec![
        ("200 OK", valhalla_reply(&PARK_PATH, &[Some(20.0); 11])),
        (
            "503 Service Unavailable",
            r#"{"error":"51.507,-0.166"}"#.to_owned(),
        ),
    ]);
    let url = format!("{}/route", server.base);
    let h = Harness::with_setup(|state, home| {
        state.routing_endpoints.valhalla_route_url = url;
        state.valhalla_throttle =
            FileThrottle::new(home.join("valhalla.throttle"), Duration::from_millis(1));
    });
    let args = json!({
        "waypoints": [{ "lat": 51.507, "lon": -0.166 }, { "lat": 51.5097, "lon": -0.166 }],
        "sport": "walking",
        "hillPreference": "flat",
    });
    let planned = h.ok("snap_route_to_paths", args.clone());
    assert_eq!(planned["points"].as_array().unwrap().len(), 4);
    assert!(planned["distanceM"].as_f64().unwrap() > 290.0);
    assert!(planned["estimatedTimeS"].as_u64().unwrap() > 0);
    assert_eq!(planned["bounds"]["minLat"], 51.507);
    assert!(planned.get("id").is_none(), "the preview is not saved");
    assert!(server.requests()[0].contains("\"use_hills\":0.0"));

    assert_error(
        &h.err("snap_route_to_paths", args),
        "network",
        "The routing service is unavailable right now. Try again later.",
    );
}

#[test]
fn snap_route_to_paths_refuses_bad_waypoints_before_any_request() {
    let (listener, base) = silent_listener();
    let url = format!("{base}/route");
    let h = Harness::with_setup(|state, _| state.routing_endpoints.valhalla_route_url = url);
    let one = json!({
        "waypoints": [{ "lat": 51.507, "lon": -0.166 }],
        "sport": "walking",
        "hillPreference": "balanced",
    });
    assert_error(
        &h.err("snap_route_to_paths", one),
        "invalid_input",
        "Place between 2 and 10 waypoints to snap a route to paths.",
    );
    let same = json!({
        "waypoints": [{ "lat": 51.507, "lon": -0.166 }, { "lat": 51.507, "lon": -0.166 }],
        "sport": "walking",
        "hillPreference": "hilly",
    });
    assert_eq!(h.err("snap_route_to_paths", same)["kind"], "invalid_input");
    assert_no_connection(&listener);
}
