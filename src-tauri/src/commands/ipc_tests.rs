//! Calls each of the 17 commands through Tauri's IPC layer, with the same camelCase keys
//! the wrappers in `src/ipc/` send (tasks 4.5 and 6.5).
//!
//! The app is built by [`with_commands`] on Tauri's mock runtime, so a renamed command or
//! argument fails here instead of showing up in the app as an `internal` error.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};

use serde_json::{Value, json};
use tauri::ipc::{CallbackFn, InvokeBody};
use tauri::test::{
    INVOKE_KEY, MockRuntime, get_ipc_response, mock_builder, mock_context, noop_assets,
};
use tauri::webview::InvokeRequest;
use tauri::{App, WebviewWindow, WebviewWindowBuilder};
use vault_core::Uuid;
use vault_core::archive::sha256_hex;
use vault_core::db::open_app;
use vault_core::domain::{Lap, ParsedActivity, Streams};
use vault_core::import::save::{SaveOutcome, SourceFile, save_activity};
use vault_core::paths::VaultPaths;
use vault_core::profiles::ProfileStore;

use crate::app::with_commands;
use crate::state::AppState;

/// A synthetic watch unit ID, above `i32::MAX` so the full `u32` range is used.
const UNIT: u32 = 3_900_000_001;
/// 2026-03-15 08:00 UTC, the start of the synthetic activity.
const START: i64 = 1_773_561_600;

const NO_OPEN_PROFILE: &str = "Open a profile first.";
const BAD_ID: &str = "This profile ID is not valid.";

/// A temporary home folder, removed when the test ends (also when it fails).
struct TempHome(PathBuf);

impl TempHome {
    fn new() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "activity-vault-ipc-test-{}-{n}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
}

impl Drop for TempHome {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// Where [`fake_bin`] puts a deleted profile folder: `<data>/test-bin/<uuid>`.
fn binned(folder: &Path) -> PathBuf {
    let data = folder.parent().and_then(Path::parent).unwrap();
    data.join("test-bin").join(folder.file_name().unwrap())
}

/// Stands in for the macOS Bin, so the tests never touch the real one.
fn fake_bin(folder: &Path) -> vault_core::Result<()> {
    let target = binned(folder);
    fs::create_dir_all(target.parent().unwrap())?;
    fs::rename(folder, target)?;
    Ok(())
}

/// The real command list on the mock runtime, with state in a temporary folder.
struct Harness {
    webview: WebviewWindow<MockRuntime>,
    _app: App<MockRuntime>,
    paths: VaultPaths,
    // Last, so the folder goes after the app has closed its database connection.
    _home: TempHome,
}

impl Harness {
    fn new() -> Self {
        let home = TempHome::new();
        let paths = VaultPaths::new(&home.0);
        let store = ProfileStore::with_zone_source(paths.clone(), || "UTC".into());
        let mut state = AppState::with_store(paths.clone(), store);
        state.bin = fake_bin;
        let app = with_commands(mock_builder())
            .manage(Arc::new(state))
            .build(mock_context(noop_assets()))
            .unwrap();
        let webview = WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        Self {
            webview,
            _app: app,
            paths,
            _home: home,
        }
    }

    /// Invokes `cmd` with a JSON body, as `invoke(cmd, args)` does in the webview.
    fn call(&self, cmd: &str, args: Value) -> Result<Value, Value> {
        let request = InvokeRequest {
            cmd: cmd.into(),
            callback: CallbackFn(0),
            error: CallbackFn(1),
            url: "tauri://localhost".parse().unwrap(),
            body: InvokeBody::Json(args),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.to_owned(),
        };
        get_ipc_response(&self.webview, request).map(|body| body.deserialize().unwrap())
    }

    fn ok(&self, cmd: &str, args: Value) -> Value {
        self.call(cmd, args)
            .unwrap_or_else(|error| panic!("{cmd} failed: {error}"))
    }

    fn err(&self, cmd: &str, args: Value) -> Value {
        match self.call(cmd, args) {
            Ok(value) => panic!("{cmd} succeeded with {value}, expected an error"),
            Err(error) => error,
        }
    }

    /// Creates a profile and returns its ID as the UI holds it (text).
    fn create(&self, name: &str) -> String {
        let profile = self.ok("create_profile", json!({ "name": name, "colour": "blue" }));
        profile["id"].as_str().unwrap().to_owned()
    }

    /// Stores [`sample_activity`] in a profile that is not open, as an import would.
    fn insert_activity(&self, profile: &str) {
        let id = Uuid::parse_str(profile).unwrap();
        let mut conn = open_app(&self.paths.database(id)).unwrap();
        let bytes = b"synthetic FIT bytes for the IPC tests";
        let sha = sha256_hex(bytes);
        let source = SourceFile {
            sha256: &sha,
            source_name: "synthetic.fit",
            bytes,
        };
        let archive = self.paths.archive_dir(id);
        let outcome = save_activity(&mut conn, &archive, &source, &sample_activity()).unwrap();
        assert_eq!(outcome, SaveOutcome::Imported);
    }
}

/// A 3-sample run of 5 km with one lap. Every value is synthetic.
fn sample_activity() -> ParsedActivity {
    let lap = Lap {
        start_time_utc: START,
        elapsed_time: Some(1500.0),
        moving_time: Some(1480.0),
        distance: Some(5000.0),
        avg_speed: Some(3.4),
        max_speed: Some(4.0),
        avg_heart_rate: Some(150),
        max_heart_rate: Some(170),
        ascent: Some(20.0),
        descent: Some(18.0),
        calories: Some(300),
    };
    let some = |values: [f64; 3]| values.map(Some).to_vec();
    let streams = Streams {
        time: vec![0.0, 1.0, 2.0],
        distance: some([0.0, 2500.0, 5000.0]),
        lat: some([1.0, 1.001, 1.002]),
        lon: some([2.0, 2.001, 2.002]),
        altitude: some([10.0, 15.0, 12.0]),
        heart_rate: some([140.0, 150.0, 160.0]),
        speed: some([3.0, 3.4, 3.8]),
        cadence: some([80.0, 82.0, 84.0]),
        temperature: some([20.0, 20.0, 21.0]),
    };
    ParsedActivity {
        device_serial: UNIT,
        device_product: Some("test_watch".into()),
        time_created: START,
        sport: "running".into(),
        sub_sport: None,
        start_time_utc: START,
        utc_offset_s: 0,
        offset_estimated: false,
        distance: Some(5000.0),
        elapsed_time: Some(1500.0),
        moving_time: Some(1480.0),
        ascent: Some(20.0),
        descent: Some(18.0),
        avg_heart_rate: Some(150),
        max_heart_rate: Some(170),
        calories: Some(300),
        avg_speed: Some(3.4),
        max_speed: Some(4.0),
        pool_length: None,
        num_lengths: None,
        laps: vec![lap],
        streams,
    }
}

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

fn assert_error(error: &Value, kind: &str, message: &str) {
    assert_eq!(error, &json!({ "kind": kind, "message": message }));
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
    let watch = json!([{ "unitId": UNIT, "model": "fenix 3 HR" }]);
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
