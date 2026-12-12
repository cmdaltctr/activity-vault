//! Calls each Garmin Connect JSON read command through Tauri's IPC layer, with the same
//! camelCase keys the wrappers in `src/ipc/` send (ADR-017).

use std::fs;
use std::path::Path;

use serde_json::{Value, json};

use super::ipc_harness::*;
use crate::state::PickKind;

const CHANNEL: &str = "__CHANNEL__:1";

/// Every JSON read command with valid arguments.
fn calls() -> Vec<(&'static str, Value)> {
    vec![
        (
            "get_sleep_summary",
            json!({ "range": "days7", "endDate": "2024-03-03" }),
        ),
        (
            "list_abnormal_hr_events",
            json!({ "startDate": "2024-03-01", "endDate": "2024-03-31" }),
        ),
        (
            "get_training_fitness_summary",
            json!({ "sport": "running", "range": "weeks4", "endDate": "2024-03-10" }),
        ),
        (
            "get_hydration_summary",
            json!({ "range": "days7", "endDate": "2024-03-07" }),
        ),
        ("list_gear", json!({})),
        ("list_imported_workouts", json!({})),
        ("list_imported_training_plans", json!({})),
        ("list_weekly_training_reports", json!({})),
    ]
}

/// A profile with every synthetic JSON fixture imported through the IPC loop.
fn imported() -> Harness {
    let h = Harness::with_setup(|state, home| {
        let root = home.join("export");
        let fixtures = Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/json");
        for family in fs::read_dir(&fixtures).unwrap() {
            let family = family.unwrap().path();
            if !family.is_dir() {
                continue;
            }
            let target = root.join(family.file_name().unwrap());
            fs::create_dir_all(&target).unwrap();
            for file in fs::read_dir(&family).unwrap() {
                let file = file.unwrap().path();
                fs::copy(&file, target.join(file.file_name().unwrap())).unwrap();
            }
        }
        state.picker = Box::new(move |kind| (kind == PickKind::Folder).then(|| root.clone()));
    });
    let id = h.create("Alex");
    h.ok("open_profile", json!({ "id": id }));
    let plan = h.ok(
        "start_import",
        json!({ "source": { "kind": "folder" }, "onProgress": CHANNEL }),
    );
    let sid = plan["sessionId"].as_str().unwrap().to_owned();
    let files = plan["newFiles"].as_array().unwrap().clone();
    assert_eq!(
        files.len(),
        12,
        "the 12 allowlisted fixtures, not user_profile.json"
    );
    for file in files {
        assert_eq!(file["kind"], "json");
        let saved = h.ok(
            "import_json_file",
            json!({ "sessionId": sid, "index": file["index"] }),
        );
        assert_eq!(saved["kind"], "saved");
    }
    h.ok("end_import", json!({ "sessionId": sid }));
    h
}

#[test]
fn every_json_read_needs_an_open_profile() {
    let h = Harness::new();
    for (cmd, args) in calls() {
        let error = h.err(cmd, args);
        assert_error(&error, "invalid_input", "Open a profile first.");
    }
}

#[test]
fn json_reads_return_the_imported_data_without_account_fields() {
    let h = imported();
    for (cmd, args) in calls() {
        let reply = h.ok(cmd, args);
        let text = reply.to_string();
        assert!(!text.contains("1000001"), "{cmd}: {text}");
        assert!(
            !text.contains("deviceId") && !text.contains("3999000001"),
            "{cmd}: {text}"
        );
    }
    let sleep = h.ok("get_sleep_summary", calls()[0].1.clone());
    assert_eq!(sleep["nights"], 3);
    assert_eq!(sleep["granularity"], "daily");
    let training = h.ok("get_training_fitness_summary", calls()[2].1.clone());
    assert_eq!(training["latestVo2Max"]["value"], 48.5);
    let water = h.ok("get_hydration_summary", calls()[3].1.clone());
    assert_eq!(water["hasData"], true);
    let gear = h.ok("list_gear", json!({}));
    assert_eq!(gear.as_array().unwrap().len(), 2);
    let workouts = h.ok("list_imported_workouts", json!({}));
    assert_eq!(workouts[0]["steps"][1]["kind"], "repeat");
    let plans = h.ok("list_imported_training_plans", json!({}));
    assert_eq!(plans[0]["sessions"][0]["workoutKey"], "4000001");
}

#[test]
fn a_bad_range_is_refused_with_a_plain_message() {
    let h = imported();
    let error = h.err(
        "list_abnormal_hr_events",
        json!({ "startDate": "2024-03-31", "endDate": "2024-03-01" }),
    );
    assert_eq!(error["kind"], "invalid_input");
}

#[test]
fn deleting_imported_workouts_needs_an_open_profile() {
    let h = Harness::new();
    let error = h.err(
        "hide_imported_workouts",
        json!({ "workoutKeys": ["4000001"] }),
    );
    assert_error(&error, "invalid_input", "Open a profile first.");
}

#[test]
fn deleted_imported_workouts_leave_the_list() {
    let h = imported();
    let before = h.ok("list_imported_workouts", json!({}));
    assert_eq!(before.as_array().unwrap().len(), 2);
    let key = before[0]["workoutKey"].as_str().unwrap().to_owned();
    h.ok("hide_imported_workouts", json!({ "workoutKeys": [key] }));
    let after = h.ok("list_imported_workouts", json!({}));
    let keys: Vec<_> = after
        .as_array()
        .unwrap()
        .iter()
        .map(|w| w["workoutKey"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(keys.len(), 1);
    assert!(!keys.contains(&key));
    let empty = h.err("hide_imported_workouts", json!({ "workoutKeys": [] }));
    assert_eq!(empty["kind"], "invalid_input");
}
