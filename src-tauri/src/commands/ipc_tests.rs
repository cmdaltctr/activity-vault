//! Calls each profile and query command through Tauri's IPC layer, with the same camelCase
//! keys the wrappers in `src/ipc/` send (tasks 4.5 and 6.5). The import, watch, rebuild and
//! update commands are in `ipc_import_tests.rs`.
//!
//! The app is built by [`with_commands`] on Tauri's mock runtime, so a renamed command or
//! argument fails here instead of showing up in the app as an `internal` error.

use serde_json::{Value, json};
use vault_core::Uuid;

use super::ipc_harness::*;

/// Every query command with valid arguments, as the wrappers in `src/ipc/queries.ts` send them.
fn query_calls() -> Vec<(&'static str, Value)> {
    vec![
        ("list_activities", json!({ "filter": {} })),
        ("list_sports", json!({})),
        ("list_years", json!({})),
        ("get_activity", json!({ "id": 1 })),
        (
            "get_activity_series",
            json!({ "id": 1, "options": { "includePositions": false } }),
        ),
        (
            "get_totals",
            json!({ "period": { "kind": "year", "year": 2026 } }),
        ),
        ("get_monthly_distance", json!({ "year": 2026 })),
    ]
}

#[test]
fn profile_commands_create_list_rename_and_set_agent_access() {
    let h = Harness::new();
    let created = h.ok(
        "create_profile",
        json!({ "name": "  Alex ", "colour": "blue" }),
    );
    assert_eq!(created["name"], "Alex");
    assert_eq!(created["colour"], "blue");
    assert_eq!(created["timeZone"], "UTC");
    assert_eq!(created["agentAccess"], "off");
    assert_eq!(created["agentWriteWorkouts"], false);
    assert_eq!(created["watches"], json!([]));
    let id = created["id"].as_str().unwrap().to_owned();
    assert_eq!(h.ok("list_profiles", json!({})), json!([created]));

    let renamed = h.ok(
        "rename_profile",
        json!({ "id": id, "name": "Sam", "colour": "green" }),
    );
    assert_eq!(renamed["id"], id);
    assert_eq!(renamed["name"], "Sam");
    assert_eq!(renamed["colour"], "green");

    let shared = h.ok(
        "set_agent_access",
        json!({ "id": id, "level": "stats_routes" }),
    );
    assert_eq!(shared["agentAccess"], "stats_routes");
    assert_eq!(h.ok("list_profiles", json!({})), json!([shared]));
}

#[test]
fn set_agent_write_workouts_toggles_persists_and_checks_profile_id() {
    let h = Harness::new();
    let id = h.create("Alex");
    assert_eq!(
        h.ok("list_profiles", json!({}))[0]["agentWriteWorkouts"],
        false
    );

    let enabled = h.ok(
        "set_agent_write_workouts",
        json!({ "id": id, "enabled": true }),
    );
    assert_eq!(enabled["id"], id);
    assert_eq!(enabled["agentWriteWorkouts"], true);
    assert_eq!(h.ok("list_profiles", json!({})), json!([enabled]));

    let disabled = h.ok(
        "set_agent_write_workouts",
        json!({ "id": id, "enabled": false }),
    );
    assert_eq!(disabled["id"], id);
    assert_eq!(disabled["agentWriteWorkouts"], false);
    assert_eq!(h.ok("list_profiles", json!({})), json!([disabled]));

    assert_error(
        &h.err(
            "set_agent_write_workouts",
            json!({ "id": "not-an-id", "enabled": true }),
        ),
        "invalid_input",
        BAD_ID,
    );
    let unknown = Uuid::new_v4().hyphenated().to_string();
    assert_eq!(
        h.err(
            "set_agent_write_workouts",
            json!({ "id": unknown, "enabled": true }),
        )["kind"],
        "not_found"
    );
}

#[test]
fn set_agent_write_routes_toggles_persists_and_checks_profile_id() {
    let h = Harness::new();
    let id = h.create("Alex");
    assert_eq!(
        h.ok("list_profiles", json!({}))[0]["agentWriteRoutes"],
        false
    );

    let enabled = h.ok(
        "set_agent_write_routes",
        json!({ "id": id, "enabled": true }),
    );
    assert_eq!(enabled["id"], id);
    assert_eq!(enabled["agentWriteRoutes"], true);
    assert_eq!(
        enabled["agentWriteWorkouts"], false,
        "the toggles are separate"
    );
    assert_eq!(h.ok("list_profiles", json!({})), json!([enabled]));

    let disabled = h.ok(
        "set_agent_write_routes",
        json!({ "id": id, "enabled": false }),
    );
    assert_eq!(disabled["id"], id);
    assert_eq!(disabled["agentWriteRoutes"], false);
    assert_eq!(h.ok("list_profiles", json!({})), json!([disabled]));

    assert_error(
        &h.err(
            "set_agent_write_routes",
            json!({ "id": "not-an-id", "enabled": true }),
        ),
        "invalid_input",
        BAD_ID,
    );
    let unknown = Uuid::new_v4().hyphenated().to_string();
    assert_eq!(
        h.err(
            "set_agent_write_routes",
            json!({ "id": unknown, "enabled": true }),
        )["kind"],
        "not_found"
    );
}

#[test]
fn set_fitness_details_saves_clears_and_checks_the_birth_year() {
    let h = Harness::new();
    let id = h.create("Alex");
    let created = h.ok("list_profiles", json!({}));
    assert_eq!(created[0]["sex"], json!(null));
    assert_eq!(created[0]["birthYear"], json!(null));

    let set = h.ok(
        "set_fitness_details",
        json!({ "id": id, "sex": "female", "birthYear": 1990 }),
    );
    assert_eq!(set["sex"], "female");
    assert_eq!(set["birthYear"], 1990);
    assert_eq!(h.ok("list_profiles", json!({})), json!([set]));

    let cleared = h.ok(
        "set_fitness_details",
        json!({ "id": id, "sex": null, "birthYear": null }),
    );
    assert_eq!(cleared["sex"], json!(null));
    assert_eq!(cleared["birthYear"], json!(null));

    // The message names this year, so only its start is fixed.
    let refused = h.err(
        "set_fitness_details",
        json!({ "id": id, "sex": "male", "birthYear": 1899 }),
    );
    assert_eq!(refused["kind"], "invalid_input");
    assert!(
        refused["message"]
            .as_str()
            .is_some_and(|m| m.starts_with("Enter a birth year between 1900 and 20")),
        "{refused}"
    );
}

#[test]
fn open_and_close_profile_turn_queries_on_and_off() {
    let h = Harness::new();
    let id = h.create("Alex");
    assert_error(
        &h.err("list_sports", json!({})),
        "invalid_input",
        NO_OPEN_PROFILE,
    );

    let opened = h.ok("open_profile", json!({ "id": id }));
    assert_eq!(opened["id"], id);
    assert_eq!(h.ok("list_sports", json!({})), json!([]));

    assert_eq!(h.ok("close_profile", json!({})), Value::Null);
    assert_error(
        &h.err("list_sports", json!({})),
        "invalid_input",
        NO_OPEN_PROFILE,
    );
}

#[test]
fn delete_profile_closes_the_open_profile_and_removes_it() {
    let h = Harness::new();
    let id = h.create("Alex");
    h.ok("open_profile", json!({ "id": id }));
    let folder = h.paths.profile_dir(Uuid::parse_str(&id).unwrap());
    assert!(folder.is_dir());

    assert_eq!(h.ok("delete_profile", json!({ "id": id })), Value::Null);
    assert_eq!(h.ok("list_profiles", json!({})), json!([]));
    assert_error(
        &h.err("list_sports", json!({})),
        "invalid_input",
        NO_OPEN_PROFILE,
    );
    assert!(!folder.exists());
    assert!(binned(&folder).join("activities.db").is_file());
}

#[test]
fn watch_commands_link_move_and_report_the_owner() {
    let h = Harness::new();
    let a = h.create("A");
    let b = h.create("B");
    let owner = |h: &Harness| h.ok("owner_of", json!({ "unitId": UNIT }));
    assert_eq!(owner(&h), Value::Null);

    let linked = h.ok(
        "link_watch",
        json!({ "id": a, "unitId": UNIT, "model": "fenix 3 HR" }),
    );
    let watch = json!([{ "unitId": UNIT, "model": "fenix 3 HR", "autoBackup": false }]);
    assert_eq!(linked["watches"], watch);
    assert_eq!(owner(&h), json!(a));

    let taken = h.err(
        "link_watch",
        json!({ "id": b, "unitId": UNIT, "model": "fenix 3 HR" }),
    );
    assert_eq!(taken["kind"], "watch_owned");
    let unconfirmed = h.err(
        "move_watch",
        json!({ "unitId": UNIT, "to": b, "confirm": false }),
    );
    assert_error(
        &unconfirmed,
        "watch_owned",
        "This watch belongs to another profile. Confirm moving it to this profile first.",
    );
    assert_eq!(owner(&h), json!(a));

    let moved = h.ok(
        "move_watch",
        json!({ "unitId": UNIT, "to": b, "confirm": true }),
    );
    assert_eq!(moved["id"], b);
    assert_eq!(moved["watches"], watch);
    assert_eq!(owner(&h), json!(b));
}

#[test]
fn query_commands_on_an_empty_profile() {
    let h = Harness::new();
    let id = h.create("Alex");
    h.ok("open_profile", json!({ "id": id }));
    let every_filter =
        json!({ "sport": "running", "year": 2026, "from": "2026-01-01", "to": "2026-12-31" });
    assert_eq!(h.ok("list_activities", json!({ "filter": {} })), json!([]));
    assert_eq!(
        h.ok("list_activities", json!({ "filter": every_filter })),
        json!([])
    );
    assert_eq!(h.ok("list_sports", json!({})), json!([]));
    assert_eq!(h.ok("list_years", json!({})), json!([]));
    let year = json!({ "period": { "kind": "year", "year": 2026 } });
    assert_eq!(h.ok("get_totals", year), json!([]));
    assert_eq!(
        h.ok("get_monthly_distance", json!({ "year": 2026 })),
        json!([])
    );

    assert_eq!(
        h.err("get_activity", json!({ "id": 1 }))["kind"],
        "not_found"
    );
    let series = json!({ "id": 1, "options": { "maxPoints": 100, "includePositions": false } });
    assert_eq!(h.err("get_activity_series", series)["kind"], "not_found");
}

#[test]
fn query_commands_return_a_stored_activity() {
    let h = Harness::new();
    let id = h.create("Alex");
    h.insert_activity(&id);
    h.ok("open_profile", json!({ "id": id }));

    let rows = h.ok("list_activities", json!({ "filter": {} }));
    assert_eq!(rows.as_array().unwrap().len(), 1);
    assert_eq!(rows[0]["sport"], "running");
    assert_eq!(rows[0]["startTimeUtc"], START);
    assert_eq!(rows[0]["distance"], 5000.0);
    let activity = rows[0]["id"].clone();
    let march =
        json!({ "sport": "running", "year": 2026, "from": "2026-03-15", "to": "2026-03-15" });
    assert_eq!(h.ok("list_activities", json!({ "filter": march })), rows);
    let cycling = json!({ "filter": { "sport": "cycling" } });
    assert_eq!(h.ok("list_activities", cycling), json!([]));
    assert_eq!(h.ok("list_sports", json!({})), json!(["running"]));
    assert_eq!(h.ok("list_years", json!({})), json!([2026]));

    let detail = h.ok("get_activity", json!({ "id": activity }));
    assert_eq!(detail["id"], activity);
    assert_eq!(detail["deviceProduct"], "test_watch");
    assert_eq!(detail["hasPositions"], true);
    assert_eq!(detail["laps"].as_array().unwrap().len(), 1);

    let with_positions =
        json!({ "id": activity, "options": { "maxPoints": null, "includePositions": true } });
    let series = h.ok("get_activity_series", with_positions);
    assert_eq!(series["sampleCount"], 3);
    assert_eq!(series["time"], json!([0.0, 1.0, 2.0]));
    assert_eq!(series["lat"].as_array().unwrap().len(), 3);
    let without = json!({ "id": activity, "options": { "includePositions": false } });
    let series = h.ok("get_activity_series", without);
    assert!(series.get("lat").is_none() && series.get("bounds").is_none());

    let totals = json!([{ "sport": "running", "count": 1, "distance": 5000.0, "movingTime": 1480.0, "ascent": 20.0 }]);
    let month = json!({ "kind": "month", "year": 2026, "month": 3 });
    let range = json!({ "kind": "range", "from": "2026-03-01", "to": "2026-03-31" });
    let year = json!({ "kind": "year", "year": 2026 });
    for period in [month, range, year] {
        assert_eq!(h.ok("get_totals", json!({ "period": period })), totals);
    }
    let mut monthly = [0.0; 12];
    monthly[2] = 5000.0;
    let expected = json!([{ "sport": "running", "distance": monthly }]);
    assert_eq!(
        h.ok("get_monthly_distance", json!({ "year": 2026 })),
        expected
    );
}

#[test]
fn every_query_asks_for_an_open_profile_first() {
    let h = Harness::new();
    for (cmd, args) in query_calls() {
        let error = h.err(cmd, args);
        assert_error(&error, "invalid_input", NO_OPEN_PROFILE);
    }
}

#[test]
fn commands_refuse_a_profile_id_that_is_not_a_uuid() {
    let h = Harness::new();
    let bad = "not-an-id";
    let calls = [
        (
            "rename_profile",
            json!({ "id": bad, "name": "Sam", "colour": "green" }),
        ),
        ("set_agent_access", json!({ "id": bad, "level": "stats" })),
        (
            "set_agent_write_workouts",
            json!({ "id": bad, "enabled": true }),
        ),
        (
            "set_agent_write_routes",
            json!({ "id": bad, "enabled": true }),
        ),
        (
            "set_fitness_details",
            json!({ "id": bad, "sex": "male", "birthYear": 1990 }),
        ),
        ("open_profile", json!({ "id": bad })),
        ("delete_profile", json!({ "id": bad })),
        (
            "link_watch",
            json!({ "id": bad, "unitId": UNIT, "model": "fenix 3 HR" }),
        ),
        (
            "move_watch",
            json!({ "unitId": UNIT, "to": bad, "confirm": true }),
        ),
    ];
    for (cmd, args) in calls {
        assert_error(&h.err(cmd, args), "invalid_input", BAD_ID);
    }
    let unknown = Uuid::new_v4().hyphenated().to_string();
    assert_eq!(
        h.err("open_profile", json!({ "id": unknown }))["kind"],
        "not_found"
    );
}
