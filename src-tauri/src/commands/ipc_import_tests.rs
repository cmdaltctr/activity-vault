//! Calls each import, watch, rebuild and update command through Tauri's IPC layer, with the
//! same camelCase keys the wrappers in `src/ipc/` send (tasks 5.1, 5.5 to 5.8, 11.1).
//!
//! The import dialog is a fake that returns a folder or zip in the temporary home folder,
//! and watches mount in a fake `<home>/Volumes`. Nothing touches `/Volumes`.

use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};

use serde_json::{Value, json};
use vault_core::Uuid;
use vault_core::domain::{MultisportKind, ParsedActivity};

use super::ipc_harness::*;
use crate::state::PickKind;

/// What `onProgress` holds: the channel ID string the webview's `Channel` serialises to.
const CHANNEL: &str = "__CHANNEL__:1";

const ENDED: &str = "This import has ended. Start the import again.";

/// The `activities` argument for a single-session file: one leg.
fn one_leg() -> Value {
    serde_json::to_value([sample_activity()]).unwrap()
}

/// The `activities` argument for a synthetic two-leg file: the sample run, then a ride.
fn two_legs() -> Value {
    let run = ParsedActivity {
        multisport: Some(MultisportKind::Multisport),
        ..sample_activity()
    };
    let ride = ParsedActivity {
        session_index: 1,
        sport: "cycling".into(),
        start_time_utc: run.start_time_utc + 1600,
        ..run.clone()
    };
    serde_json::to_value([run, ride]).unwrap()
}

/// A folder `<home>/source` with three synthetic files; the fake dialog returns it.
fn with_source_folder() -> Harness {
    Harness::with_setup(|state, home| {
        let source = home.join("source");
        fs::create_dir_all(source.join("sub")).unwrap();
        fs::write(source.join("A.FIT"), b"first file").unwrap();
        fs::write(source.join("sub").join("B.fit"), b"second file").unwrap();
        fs::write(source.join("C.FIT"), b"third file").unwrap();
        state.picker = Box::new(move |kind| (kind == PickKind::Folder).then(|| source.clone()));
    })
}

fn start(h: &Harness, source: Value) -> Value {
    h.ok(
        "start_import",
        json!({ "source": source, "onProgress": CHANNEL }),
    )
}

fn session(plan: &Value) -> String {
    plan["sessionId"].as_str().unwrap().to_owned()
}

#[test]
fn a_folder_import_runs_the_loop_and_a_second_import_finds_only_duplicates() {
    let h = with_source_folder();
    let id = h.create("Alex");
    h.ok("open_profile", json!({ "id": id }));

    let plan = start(&h, json!({ "kind": "folder" }));
    let sid = session(&plan);
    assert_eq!(plan["total"], 3);
    assert_eq!(plan["duplicateFiles"], 0);
    assert_eq!(plan["skippedEntries"], 0);
    let names: Vec<&str> = plan["newFiles"]
        .as_array()
        .unwrap()
        .iter()
        .map(|file| file["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["A.FIT", "C.FIT", "B.fit"]);
    assert_eq!(
        plan["newFiles"][0],
        json!({ "index": 0, "name": "A.FIT", "size": 10, "kind": "fit" })
    );

    let bytes = h.bytes("read_import_file", json!({ "sessionId": sid, "index": 0 }));
    assert_eq!(bytes, b"first file");
    let saved = h.ok(
        "save_import_file",
        json!({ "sessionId": sid, "index": 0, "activities": one_leg() }),
    );
    assert_eq!(saved, "imported");
    let damaged = json!({ "sessionId": sid, "index": 1, "status": "damaged" });
    assert_eq!(h.ok("skip_import_file", damaged), Value::Null);
    let other = json!({ "sessionId": sid, "index": 2, "status": "not_activity" });
    assert_eq!(h.ok("skip_import_file", other), Value::Null);
    assert_eq!(h.ok("end_import", json!({ "sessionId": sid })), Value::Null);
    let rows = h.ok("list_activities", json!({ "filter": {} }));
    assert_eq!(rows.as_array().unwrap().len(), 1);

    let again = start(&h, json!({ "kind": "folder" }));
    assert_eq!(again["total"], 3);
    assert_eq!(again["duplicateFiles"], 3);
    assert_eq!(again["newFiles"], json!([]));
    h.ok("end_import", json!({ "sessionId": session(&again) }));
}

#[test]
fn a_cancelled_dialog_starts_nothing() {
    let h = with_source_folder();
    let id = h.create("Alex");
    h.ok("open_profile", json!({ "id": id }));
    // The fake dialog cancels for a zip.
    assert_eq!(start(&h, json!({ "kind": "zip" })), Value::Null);
    // Nothing is running, so a folder import can start.
    let plan = start(&h, json!({ "kind": "folder" }));
    assert_eq!(plan["total"], 3);
}

#[test]
fn import_steps_need_an_open_profile_and_a_running_session() {
    let h = with_source_folder();
    let error = h.err(
        "start_import",
        json!({ "source": { "kind": "folder" }, "onProgress": CHANNEL }),
    );
    assert_error(&error, "invalid_input", NO_OPEN_PROFILE);

    let id = h.create("Alex");
    h.ok("open_profile", json!({ "id": id }));
    let plan = start(&h, json!({ "kind": "folder" }));
    let running = h.err(
        "start_import",
        json!({ "source": { "kind": "folder" }, "onProgress": CHANNEL }),
    );
    assert_error(
        &running,
        "invalid_input",
        "An import is already running. Finish or cancel it first.",
    );

    let stale = Uuid::new_v4().hyphenated().to_string();
    let calls = [
        (
            "read_import_file",
            json!({ "sessionId": stale, "index": 0 }),
        ),
        (
            "save_import_file",
            json!({ "sessionId": stale, "index": 0, "activities": one_leg() }),
        ),
        (
            "skip_import_file",
            json!({ "sessionId": stale, "index": 0, "status": "damaged" }),
        ),
    ];
    for (cmd, args) in calls {
        assert_error(&h.err(cmd, args), "invalid_input", ENDED);
    }
    // Ending another session is harmless and leaves this one running.
    h.ok("end_import", json!({ "sessionId": stale }));
    let bytes = h.bytes(
        "read_import_file",
        json!({ "sessionId": session(&plan), "index": 0 }),
    );
    assert_eq!(bytes, b"first file");
}

/// The synthetic zip fixture with one safe entry and two that point outside.
fn traversal_zip() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/fit/zip-traversal.zip")
}

/// The `import-*` folders in the cache folder.
fn extraction_folders(h: &Harness) -> usize {
    fs::read_dir(h.paths.cache_dir()).map_or(0, |entries| entries.count())
}

#[test]
fn closing_the_profile_ends_the_import_and_deletes_the_extracted_files() {
    let h = Harness::with_setup(|state, _| {
        let zip = traversal_zip();
        state.picker = Box::new(move |kind| (kind == PickKind::Zip).then(|| zip.clone()));
    });
    let id = h.create("Alex");
    h.ok("open_profile", json!({ "id": id }));
    let plan = start(&h, json!({ "kind": "zip" }));
    assert_eq!(plan["total"], 1);
    assert_eq!(plan["skippedEntries"], 2);
    assert_eq!(extraction_folders(&h), 1);

    h.ok("close_profile", json!({}));
    assert_eq!(extraction_folders(&h), 0);
    h.ok("open_profile", json!({ "id": id }));
    let read = json!({ "sessionId": session(&plan), "index": 0 });
    assert_error(&h.err("read_import_file", read), "invalid_input", ENDED);
}

#[test]
fn a_queued_update_refuses_new_imports_and_rebuilds() {
    let h = with_source_folder();
    let id = h.create("Alex");
    h.ok("open_profile", json!({ "id": id }));
    h.state.guard.queue_update();
    let import = h.err(
        "start_import",
        json!({ "source": { "kind": "folder" }, "onProgress": CHANNEL }),
    );
    assert_eq!(import["kind"], "update_pending");
    assert!(
        import["message"]
            .as_str()
            .unwrap()
            .starts_with("An update is being installed")
    );
    let rebuild = h.err("begin_rebuild", json!({ "id": id }));
    assert_eq!(rebuild["kind"], "update_pending");
}

/// A fake watch volume `<home>/Volumes/GARMIN` with two activity files.
fn with_watch() -> Harness {
    Harness::with_setup(|_, home| {
        let garmin = home.join("Volumes").join("GARMIN").join("GARMIN");
        fs::create_dir_all(garmin.join("ACTIVITY")).unwrap();
        let xml = format!(
            "<Device><Model><Description>fenix 3 HR</Description></Model><Id>{UNIT}</Id></Device>"
        );
        fs::write(garmin.join("GarminDevice.xml"), xml).unwrap();
        fs::write(garmin.join("ACTIVITY").join("A1.FIT"), b"watch run").unwrap();
        fs::write(garmin.join("ACTIVITY").join("A2.FIT"), b"watch settings").unwrap();
    })
}

fn watch_volume(h: &Harness) -> PathBuf {
    h.state.volumes_root.join("GARMIN")
}

#[test]
fn the_watch_poll_counts_daily_tracking_files_apart_from_activities() {
    let h = with_watch();
    let monitor = watch_volume(&h).join("GARMIN").join("MONITOR");
    fs::create_dir_all(&monitor).unwrap();
    fs::write(monitor.join("M1.FIT"), b"daily steps").unwrap();
    let a = h.create("A");
    h.ok("open_profile", json!({ "id": a }));
    let polled = h.ok("detect_watches", json!({}));
    assert_eq!(polled[0]["newFiles"], 3);
    assert_eq!(polled[0]["newMonitoringFiles"], 1);

    // Once the activities are seen, only the daily tracking file is left.
    let plan = start(&h, json!({ "kind": "watch", "unitId": UNIT }));
    let sid = session(&plan);
    for file in plan["newFiles"].as_array().unwrap() {
        if file["name"] != "M1.FIT" {
            h.ok(
                "skip_import_file",
                json!({ "sessionId": sid, "index": file["index"], "status": "not_activity" }),
            );
        }
    }
    h.ok("end_import", json!({ "sessionId": sid }));
    let polled = h.ok("detect_watches", json!({}));
    assert_eq!(polled[0]["newFiles"], 1);
    assert_eq!(polled[0]["newMonitoringFiles"], 1);
}

#[test]
fn the_watch_poll_counts_new_files_and_a_watch_import_links_the_watch() {
    let h = with_watch();
    assert_error(
        &h.err("detect_watches", json!({})),
        "invalid_input",
        NO_OPEN_PROFILE,
    );
    let a = h.create("A");
    h.ok("open_profile", json!({ "id": a }));
    let banner = json!([{ "unitId": UNIT, "model": "fenix 3 HR", "ownerId": null, "newFiles": 2, "newMonitoringFiles": 0 }]);
    assert_eq!(h.ok("detect_watches", json!({})), banner);

    let plan = start(&h, json!({ "kind": "watch", "unitId": UNIT }));
    let sid = session(&plan);
    assert_eq!(plan["total"], 2);
    assert_eq!(h.ok("owner_of", json!({ "unitId": UNIT })), json!(a));
    h.ok(
        "save_import_file",
        json!({ "sessionId": sid, "index": 0, "activities": one_leg() }),
    );
    h.ok(
        "skip_import_file",
        json!({ "sessionId": sid, "index": 1, "status": "not_activity" }),
    );
    h.ok("end_import", json!({ "sessionId": sid }));
    let banner = json!([{ "unitId": UNIT, "model": "fenix 3 HR", "ownerId": a, "newFiles": 0, "newMonitoringFiles": 0 }]);
    assert_eq!(h.ok("detect_watches", json!({})), banner);

    let b = h.create("B");
    h.ok("open_profile", json!({ "id": b }));
    let owned = h.err(
        "start_import",
        json!({ "source": { "kind": "watch", "unitId": UNIT }, "onProgress": CHANNEL }),
    );
    assert_eq!(owned["kind"], "watch_owned");
}

#[test]
fn a_watch_that_is_not_plugged_in_is_not_found() {
    let h = with_watch();
    let id = h.create("A");
    h.ok("open_profile", json!({ "id": id }));
    let error = h.err(
        "start_import",
        json!({ "source": { "kind": "watch", "unitId": 7 }, "onProgress": CHANNEL }),
    );
    assert_error(
        &error,
        "not_found",
        "This watch is not plugged in. Plug it in and try again.",
    );
}

/// Makes a folder unreadable for the life of the guard.
struct Locked(PathBuf);

impl Locked {
    fn new(path: &Path) -> Self {
        fs::set_permissions(path, fs::Permissions::from_mode(0o000)).unwrap();
        Self(path.to_path_buf())
    }
}

impl Drop for Locked {
    fn drop(&mut self) {
        fs::set_permissions(&self.0, fs::Permissions::from_mode(0o755)).unwrap();
    }
}

#[test]
fn a_denied_watch_gives_the_removable_volumes_error() {
    let h = with_watch();
    let id = h.create("A");
    h.ok("open_profile", json!({ "id": id }));
    let _locked = Locked::new(&watch_volume(&h));
    let error = h.err("detect_watches", json!({}));
    assert_eq!(error["kind"], "volume_access_denied");
    assert!(
        error["message"]
            .as_str()
            .unwrap()
            .contains("Removable Volumes")
    );
}

#[test]
fn a_rebuild_closes_the_profile_and_commit_opens_the_new_database() {
    let h = Harness::new();
    let id = h.create("Alex");
    h.insert_activity(&id);
    h.ok("open_profile", json!({ "id": id }));

    let started = h.ok("begin_rebuild", json!({ "id": id }));
    assert_eq!(started["total"], 1);
    let sid = started["sessionId"].as_str().unwrap().to_owned();
    assert_error(
        &h.err("list_sports", json!({})),
        "invalid_input",
        NO_OPEN_PROFILE,
    );
    let busy = h.err("open_profile", json!({ "id": id }));
    assert_error(
        &busy,
        "invalid_input",
        "This profile's database is being rebuilt. Wait for the rebuild to finish.",
    );

    let bytes = h.bytes("read_rebuild_file", json!({ "sessionId": sid, "index": 0 }));
    assert_eq!(bytes, ARCHIVED);
    let inserted = h.ok(
        "insert_rebuilt_file",
        json!({ "sessionId": sid, "index": 0, "activities": one_leg() }),
    );
    assert_eq!(inserted, "imported");
    let counts = h.ok("commit_rebuild", json!({ "sessionId": sid }));
    let expected = json!({
        "filesRead": 1,
        "activityFilesStored": 1,
        "activitiesStored": 1,
        "monitoringStored": 0,
        "jsonStored": 0,
        "duplicatesSkipped": 0,
        "damaged": 0,
        "notActivity": 0
    });
    assert_eq!(counts, expected);
    assert_eq!(h.ok("list_sports", json!({})), json!(["running"]));
}

#[test]
fn an_aborted_rebuild_keeps_and_reopens_the_old_database() {
    let h = Harness::new();
    let id = h.create("Alex");
    h.insert_activity(&id);
    h.ok("open_profile", json!({ "id": id }));
    let started = h.ok("begin_rebuild", json!({ "id": id }));
    let sid = started["sessionId"].as_str().unwrap().to_owned();
    let skip = json!({ "sessionId": sid, "index": 0, "status": "damaged" });
    assert_eq!(h.ok("skip_rebuilt_file", skip), Value::Null);
    assert_eq!(
        h.ok("abort_rebuild", json!({ "sessionId": sid })),
        Value::Null
    );
    assert_eq!(h.ok("list_sports", json!({})), json!(["running"]));

    let ended = h.err("commit_rebuild", json!({ "sessionId": sid }));
    assert_error(
        &ended,
        "invalid_input",
        "This rebuild has ended. Start the rebuild again.",
    );
}

#[test]
fn a_rebuild_of_a_closed_profile_opens_it_on_commit() {
    let h = Harness::new();
    let id = h.create("Alex");
    h.insert_activity(&id);
    let started = h.ok("begin_rebuild", json!({ "id": id }));
    let sid = started["sessionId"].as_str().unwrap().to_owned();
    let out_of_range = json!({ "sessionId": sid, "index": 1 });
    assert_eq!(
        h.err("read_rebuild_file", out_of_range)["kind"],
        "invalid_input"
    );
    h.ok(
        "insert_rebuilt_file",
        json!({ "sessionId": sid, "index": 0, "activities": one_leg() }),
    );
    h.ok("commit_rebuild", json!({ "sessionId": sid }));
    assert_eq!(h.ok("list_sports", json!({})), json!(["running"]));
}

#[test]
fn a_multisport_file_is_saved_as_its_legs_in_one_call() {
    let h = with_source_folder();
    let id = h.create("Alex");
    h.ok("open_profile", json!({ "id": id }));
    let sid = session(&start(&h, json!({ "kind": "folder" })));

    // Legs that do not belong together are refused, and the file stays waiting.
    let mut mixed = two_legs();
    mixed[1]["sessionIndex"] = json!(0);
    let refused = h.err(
        "save_import_file",
        json!({ "sessionId": sid, "index": 0, "activities": mixed }),
    );
    assert_eq!(refused["kind"], "invalid_input");
    let saved = h.ok(
        "save_import_file",
        json!({ "sessionId": sid, "index": 0, "activities": two_legs() }),
    );
    assert_eq!(saved, "imported");
    h.ok("end_import", json!({ "sessionId": sid }));

    let rows = h.ok("list_activities", json!({ "filter": {} }));
    assert_eq!(rows.as_array().unwrap().len(), 2);
    assert_eq!(
        h.ok("list_sports", json!({})),
        json!(["cycling", "running"])
    );
}

#[test]
fn a_rebuilt_multisport_file_counts_one_file_and_each_leg() {
    let h = Harness::new();
    let id = h.create("Alex");
    h.insert_activity(&id);
    let started = h.ok("begin_rebuild", json!({ "id": id }));
    let sid = started["sessionId"].as_str().unwrap().to_owned();
    let inserted = h.ok(
        "insert_rebuilt_file",
        json!({ "sessionId": sid, "index": 0, "activities": two_legs() }),
    );
    assert_eq!(inserted, "imported");
    let counts = h.ok("commit_rebuild", json!({ "sessionId": sid }));
    assert_eq!(counts["filesRead"], 1);
    assert_eq!(counts["activityFilesStored"], 1);
    assert_eq!(counts["activitiesStored"], 2);
    assert_eq!(
        h.ok("list_sports", json!({})),
        json!(["cycling", "running"])
    );
}

#[test]
fn rebuild_ids_must_be_uuids() {
    let h = Harness::new();
    assert_error(
        &h.err("begin_rebuild", json!({ "id": "not-an-id" })),
        "invalid_input",
        BAD_ID,
    );
}

#[test]
fn install_update_asks_for_a_check_first_and_app_info_answers() {
    let h = Harness::new();
    let error = h.err("install_update", json!({ "onProgress": CHANNEL }));
    assert_error(&error, "invalid_input", "Check for updates first.");
    let info = h.ok("app_info", json!({}));
    assert!(!info["version"].as_str().unwrap().is_empty());
    assert!(!info["executablePath"].as_str().unwrap().is_empty());
}

#[test]
fn monitoring_import_rebuild_and_health_and_record_queries_round_trip() {
    let h = Harness::with_setup(|state, home| {
        let source = home.join("mon_source");
        fs::create_dir_all(&source).unwrap();
        fs::write(source.join("MON.FIT"), b"monitoring-fit-bytes").unwrap();
        state.picker = Box::new(move |kind| (kind == PickKind::Folder).then(|| source.clone()));
    });
    let id = h.create("Alex");
    h.ok("open_profile", json!({ "id": id }));

    let plan = h.ok(
        "start_import",
        json!({ "source": { "kind": "folder" }, "onProgress": CHANNEL }),
    );
    let sid = plan["sessionId"].as_str().unwrap().to_owned();
    let monitoring = json!({
        "deviceSerial": 7,
        "deviceProduct": "fenix5s",
        "days": [{
            "localDate": "2026-12-07",
            "steps": 9500,
            "distanceM": 7100.0,
            "restingHr": 51,
            "minHr": 48,
            "maxHr": 145
        }],
        "hrSamples": [{ "localDate": "2026-12-07", "minuteOfDay": 480, "heartRate": 62 }],
        "stepBuckets": [{ "localDate": "2026-12-07", "hourOfDay": 8, "steps": 2500 }]
    });
    assert_eq!(
        h.ok(
            "save_import_monitoring",
            json!({ "sessionId": sid, "index": 0, "parsed": monitoring }),
        ),
        "imported"
    );
    h.ok("end_import", json!({ "sessionId": sid }));

    let hr = h.ok(
        "get_heart_rate_summary",
        json!({ "range": "day1", "endDate": "2026-12-07" }),
    );
    assert_eq!(hr["source"], "monitoring");
    assert_eq!(hr["avgResting"], 51);

    let steps = h.ok(
        "get_steps_summary",
        json!({ "range": "day1", "endDate": "2026-12-07", "grouping": "daily" }),
    );
    assert_eq!(steps["source"], "monitoring");
    assert_eq!(steps["totalSteps"], 9500);

    let records = h.ok(
        "get_personal_records",
        json!({ "sportGroup": "steps", "period": "all_time", "referenceDate": "2026-12-07" }),
    );
    assert_eq!(records["tabCounts"]["steps"], 4);

    let started = h.ok("begin_rebuild", json!({ "id": id }));
    let rsid = started["sessionId"].as_str().unwrap().to_owned();
    assert_eq!(
        h.ok(
            "insert_rebuilt_monitoring",
            json!({ "sessionId": rsid, "index": 0, "parsed": monitoring }),
        ),
        "imported"
    );
    let counts = h.ok("commit_rebuild", json!({ "sessionId": rsid }));
    assert_eq!(counts["monitoringStored"], 1);
}

#[test]
fn garmin_connect_json_import_and_rebuild_round_trip() {
    let h = Harness::with_setup(|state, home| {
        let source = home.join("json_source/DI_CONNECT/DI-Connect-Wellness");
        fs::create_dir_all(&source).unwrap();
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../fixtures/json/DI-Connect-Wellness/1000001_AbnormalHrEvents.json");
        fs::copy(fixture, source.join("1000001_AbnormalHrEvents.json")).unwrap();
        let root = home.join("json_source");
        state.picker = Box::new(move |kind| (kind == PickKind::Folder).then(|| root.clone()));
    });
    let id = h.create("Alex");
    h.ok("open_profile", json!({ "id": id }));

    let plan = h.ok(
        "start_import",
        json!({ "source": { "kind": "folder" }, "onProgress": CHANNEL }),
    );
    assert_eq!(plan["newFiles"][0]["kind"], "json");
    assert_eq!(plan["newFiles"][0]["name"], "AbnormalHrEvents.json");
    let sid = plan["sessionId"].as_str().unwrap().to_owned();
    let saved = h.ok("import_json_file", json!({ "sessionId": sid, "index": 0 }));
    assert_eq!(saved, json!({ "kind": "saved", "outcome": "imported" }));
    h.ok("end_import", json!({ "sessionId": sid }));

    let started = h.ok("begin_rebuild", json!({ "id": id }));
    assert_eq!(started["fileKinds"], json!(["json"]));
    let rsid = started["sessionId"].as_str().unwrap().to_owned();
    let read = h.err(
        "read_rebuild_file",
        json!({ "sessionId": rsid, "index": 0 }),
    );
    assert_eq!(read["kind"], "invalid_input");
    let rebuilt = h.ok(
        "insert_rebuilt_json",
        json!({ "sessionId": rsid, "index": 0 }),
    );
    assert_eq!(rebuilt, json!({ "kind": "saved", "outcome": "imported" }));
    let counts = h.ok("commit_rebuild", json!({ "sessionId": rsid }));
    assert_eq!(counts["jsonStored"], 1);
}
