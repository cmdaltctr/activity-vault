use std::fs;
use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::Duration;

use serde_json::{Value, json};
use vault_core::watch::write::WriteFile;

use vault_core::domain::{MultisportKind, ParsedActivity};

use super::ipc_harness::{Harness, NO_OPEN_PROFILE, UNIT, assert_error, sample_activity};

fn setup_watch(home: &Path, unit_id: u32, supports_schedule: bool, schedule_bytes: Option<&[u8]>) {
    let vol = home.join("Volumes/GARMIN");
    fs::create_dir_all(vol.join("GARMIN/ACTIVITY")).unwrap();
    let fit_type_7 = if supports_schedule {
        r#"<DataType>
            <Name>FIT_TYPE_7</Name>
            <File>
                <Location><Path>GARMIN/SCHEDULE</Path><FileExtension>FIT</FileExtension></Location>
                <TransferDirection>OutputFromUnit</TransferDirection>
            </File>
            <File>
                <Location><Path>GARMIN/NEWFILES</Path><FileExtension>FIT</FileExtension></Location>
                <TransferDirection>InputToUnit</TransferDirection>
            </File>
        </DataType>"#
    } else {
        ""
    };
    let xml = format!(
        "<Device><Id>{unit_id}</Id><Model><Description>fenix 3 HR</Description><SoftwareVersion>540</SoftwareVersion></Model><MassStorageMode>{fit_type_7}</MassStorageMode></Device>"
    );
    fs::write(vol.join("GARMIN/GarminDevice.xml"), xml).unwrap();
    if let Some(bytes) = schedule_bytes {
        fs::create_dir_all(vol.join("GARMIN/SCHEDULE")).unwrap();
        fs::write(vol.join("GARMIN/SCHEDULE/SCHEDULE.FIT"), bytes).unwrap();
    }
}

fn sample_template_input(name: &str) -> Value {
    json!({
        "name": name,
        "sport": "running",
        "notes": "Track session",
        "blocks": [
            {
                "kind": "step",
                "stepType": "warmup",
                "notes": "",
                "duration": { "kind": "time", "seconds": 600 },
                "target": { "kind": "open" }
            },
            {
                "kind": "repeat",
                "repeatCount": 4,
                "steps": [
                    {
                        "stepType": "active",
                        "notes": "Strong",
                        "duration": { "kind": "distance", "metres": 400 },
                        "target": { "kind": "pace", "fastSecondsPerKm": 240, "slowSecondsPerKm": 255 }
                    },
                    {
                        "stepType": "recovery",
                        "notes": "",
                        "duration": { "kind": "time", "seconds": 90 },
                        "target": { "kind": "heart_rate_zone", "zone": 1 }
                    }
                ]
            },
            {
                "kind": "step",
                "stepType": "cooldown",
                "notes": "",
                "duration": { "kind": "open" },
                "target": { "kind": "cadence", "low": 160, "high": 175 }
            }
        ]
    })
}

#[test]
fn calendar_queries_return_local_dates_and_validate_inputs() {
    let h = Harness::new();

    // No open profile -> invalid_input.
    assert_error(
        &h.err(
            "list_calendar_activities",
            json!({ "startDate": "2026-03-01", "endDate": "2026-03-31" }),
        ),
        "invalid_input",
        NO_OPEN_PROFILE,
    );
    assert_error(
        &h.err("get_calendar_year_days", json!({ "year": 2026 })),
        "invalid_input",
        NO_OPEN_PROFILE,
    );

    let pid = h.create("Alex");
    h.insert_activity(&pid);
    h.ok("open_profile", json!({ "id": pid }));

    let rows = h.ok(
        "list_calendar_activities",
        json!({ "startDate": "2026-03-01", "endDate": "2026-03-31" }),
    );
    let rows_arr = rows.as_array().unwrap();
    assert_eq!(rows_arr.len(), 1);
    assert_eq!(rows_arr[0]["localDate"], "2026-03-15");
    assert_eq!(rows_arr[0]["sport"], "running");
    assert_eq!(rows_arr[0]["distance"], 5000.0);
    assert_eq!(rows_arr[0]["calories"], 300);
    assert!(rows_arr[0].get("lat").is_none());
    assert!(rows_arr[0].get("lon").is_none());

    let year_days = h.ok("get_calendar_year_days", json!({ "year": 2026 }));
    assert_eq!(
        year_days,
        json!([{ "localDate": "2026-03-15", "activityCount": 1, "sports": ["running"] }])
    );

    // Invalid date range and invalid year fail cleanly.
    let bad_date = h.err(
        "list_calendar_activities",
        json!({ "startDate": "2026-03-31", "endDate": "2026-03-01" }),
    );
    assert_eq!(bad_date["kind"], "invalid_input");

    let bad_year = h.err("get_calendar_year_days", json!({ "year": 0 }));
    assert_eq!(bad_year["kind"], "invalid_input");
}

#[test]
fn calendar_command_returns_every_leg_of_a_file_with_a_leg_in_the_range() {
    let h = Harness::new();
    let pid = h.create("Alex");
    let run = ParsedActivity {
        multisport: Some(MultisportKind::Multisport),
        ..sample_activity()
    };
    // The ride leg starts a day later, outside a one-day range on the run's date.
    let ride = ParsedActivity {
        session_index: 1,
        sport: "cycling".into(),
        start_time_utc: run.start_time_utc + 86_400,
        ..run.clone()
    };
    h.insert_legs(&pid, &[run, ride]);
    h.ok("open_profile", json!({ "id": pid }));

    let rows = h.ok(
        "list_calendar_activities",
        json!({ "startDate": "2026-03-15", "endDate": "2026-03-15" }),
    );
    let got: Vec<(&str, &str)> = rows
        .as_array()
        .unwrap()
        .iter()
        .map(|r| {
            (
                r["sport"].as_str().unwrap(),
                r["localDate"].as_str().unwrap(),
            )
        })
        .collect();
    assert_eq!(got, [("running", "2026-03-15"), ("cycling", "2026-03-16")]);
}

#[test]
fn training_calendar_crud_works_and_isolates_profiles() {
    let h = Harness::new();
    assert_error(
        &h.err("get_training_calendar", json!({})),
        "invalid_input",
        NO_OPEN_PROFILE,
    );

    let p1 = h.create("Alex");
    let p2 = h.create("Sam");
    h.ok("open_profile", json!({ "id": p1 }));

    let empty = h.ok("get_training_calendar", json!({}));
    assert_eq!(
        empty,
        json!({ "version": 2, "templates": [], "entries": [] })
    );

    // Save new workout template.
    let created = h.ok(
        "save_workout_template",
        json!({ "input": sample_template_input("4x400 Intervals") }),
    );
    let template_id = created["id"].as_str().unwrap().to_owned();
    // The saved template echoes the input shape, so it passes straight into `encodeWorkout`.
    let input = sample_template_input("4x400 Intervals");
    assert_eq!(created["notes"], input["notes"]);
    assert_eq!(created["blocks"], input["blocks"]);
    let serial = created["serialNumber"].as_u64().unwrap();
    let initial_time = created["timeCreated"].as_u64().unwrap();
    assert!(serial >= 1);
    assert!(initial_time >= 1);

    // Update template bumps timeCreated while preserving serialNumber.
    let mut update_input = sample_template_input("4x400 Fast");
    update_input["id"] = json!(template_id);
    let updated = h.ok("save_workout_template", json!({ "input": update_input }));

    // Out-of-range values are refused with a plain message.
    let mut bad_input = sample_template_input("Bad");
    bad_input["blocks"][1]["steps"][1]["target"]["zone"] = json!(6);
    let refused = h.err("save_workout_template", json!({ "input": bad_input }));
    assert_eq!(refused["kind"], "invalid_input");
    assert_eq!(
        refused["message"],
        "Heart rate zone must be between 1 and 5."
    );
    assert_eq!(updated["id"], template_id);
    assert_eq!(updated["serialNumber"], serial);
    assert!(updated["timeCreated"].as_u64().unwrap() > initial_time);

    // Pin two entries and move one of them.
    let entry1 = h.ok(
        "set_calendar_entry",
        json!({ "input": { "templateId": template_id, "date": "2026-04-01" } }),
    );
    let entry1_id = entry1["id"].as_str().unwrap().to_owned();
    let entry2 = h.ok(
        "set_calendar_entry",
        json!({ "input": { "templateId": template_id, "date": "2026-04-05" } }),
    );
    let entry2_id = entry2["id"].as_str().unwrap().to_owned();

    let moved = h.ok(
        "set_calendar_entry",
        json!({ "input": { "id": entry1_id, "templateId": template_id, "date": "2026-04-02" } }),
    );
    assert_eq!(moved["id"], entry1_id);
    assert_eq!(moved["date"], "2026-04-02");

    // Profile B sees an empty calendar (profile isolation).
    h.ok("open_profile", json!({ "id": p2 }));
    let p2_cal = h.ok("get_training_calendar", json!({}));
    assert_eq!(p2_cal["templates"].as_array().unwrap().len(), 0);
    assert_eq!(p2_cal["entries"].as_array().unwrap().len(), 0);

    // Back to Profile A: delete one entry, then delete template (cascades remaining entry).
    h.ok("open_profile", json!({ "id": p1 }));
    h.ok("delete_calendar_entry", json!({ "entryId": entry1_id }));
    let after_del_entry = h.ok("get_training_calendar", json!({}));
    assert_eq!(after_del_entry["entries"].as_array().unwrap().len(), 1);
    assert_eq!(after_del_entry["entries"][0]["id"], entry2_id);

    let missing_entry = h.err("delete_calendar_entry", json!({ "entryId": entry1_id }));
    assert_eq!(missing_entry["kind"], "not_found");

    h.ok(
        "delete_workout_template",
        json!({ "templateId": template_id }),
    );
    let after_del_tpl = h.ok("get_training_calendar", json!({}));
    assert_eq!(after_del_tpl["templates"].as_array().unwrap().len(), 0);
    assert_eq!(after_del_tpl["entries"].as_array().unwrap().len(), 0);

    let missing_tpl = h.err(
        "delete_workout_template",
        json!({ "templateId": template_id }),
    );
    assert_eq!(missing_tpl["kind"], "not_found");
}

#[test]
fn watch_schedule_support_and_read_watch_schedule_handle_supported_unsupported_and_missing() {
    // 1. Unmounted watch: support reports not connected, read returns not_found.
    let h_unmounted = Harness::new();
    let pid = h_unmounted.create("Alex");
    h_unmounted.ok("open_profile", json!({ "id": pid }));
    let unlinked = h_unmounted.err("watch_schedule_support", json!({ "unitId": UNIT }));
    assert_eq!(unlinked["kind"], "invalid_input");

    h_unmounted.ok(
        "link_watch",
        json!({ "id": pid, "unitId": UNIT, "model": "fenix 3 HR" }),
    );
    let disconnected = h_unmounted.ok("watch_schedule_support", json!({ "unitId": UNIT }));
    assert_eq!(
        disconnected,
        json!({
            "supported": false,
            "reason": "Watch is not connected.",
            "hasExistingSchedule": false
        })
    );
    let read_disconnected = h_unmounted.err("read_watch_schedule", json!({ "unitId": UNIT }));
    assert_eq!(read_disconnected["kind"], "not_found");

    // 2. Mounted watch without FIT_TYPE_7.
    let h_unsupported = Harness::with_setup(|_, home| {
        setup_watch(home, UNIT, false, None);
    });
    let pid = h_unsupported.create("Alex");
    h_unsupported.ok("open_profile", json!({ "id": pid }));
    h_unsupported.ok(
        "link_watch",
        json!({ "id": pid, "unitId": UNIT, "model": "fenix 3 HR" }),
    );
    let unsupported = h_unsupported.ok("watch_schedule_support", json!({ "unitId": UNIT }));
    assert_eq!(unsupported["supported"], false);
    assert!(
        unsupported["reason"]
            .as_str()
            .unwrap()
            .contains("FIT_TYPE_7")
    );
    assert_eq!(unsupported["hasExistingSchedule"], false);
    assert!(
        h_unsupported
            .bytes("read_watch_schedule", json!({ "unitId": UNIT }))
            .is_empty()
    );

    // 3. Mounted watch with FIT_TYPE_7 and existing SCHEDULE.FIT (read-only).
    let schedule_bytes = b"\x0e\x10.FIT-schedule-payload";
    let h_supported = Harness::with_setup(|_, home| {
        setup_watch(home, UNIT, true, Some(schedule_bytes));
    });
    let pid = h_supported.create("Alex");
    h_supported.ok("open_profile", json!({ "id": pid }));
    h_supported.ok(
        "link_watch",
        json!({ "id": pid, "unitId": UNIT, "model": "fenix 3 HR" }),
    );
    let supported = h_supported.ok("watch_schedule_support", json!({ "unitId": UNIT }));
    assert_eq!(
        supported,
        json!({
            "supported": true,
            "reason": null,
            "hasExistingSchedule": true
        })
    );
    let got = h_supported.bytes("read_watch_schedule", json!({ "unitId": UNIT }));
    assert_eq!(got, schedule_bytes);
    assert!(
        !h_supported
            .paths
            .home()
            .join("Volumes/GARMIN/GARMIN/NEWFILES")
            .exists()
    );
}

#[test]
fn sync_training_calendar_to_watch_refuses_unsupported_watch() {
    let h = Harness::with_setup(|_, home| {
        setup_watch(home, UNIT, false, None);
    });
    let pid = h.create("Alex");
    h.ok("open_profile", json!({ "id": pid }));
    h.ok(
        "link_watch",
        json!({ "id": pid, "unitId": UNIT, "model": "fenix 3 HR" }),
    );
    let refused = h.err(
        "sync_training_calendar_to_watch",
        json!({
            "unitId": UNIT,
            "files": [
                { "name": "workout.fit", "bytes": [1, 2, 3] },
                { "name": "schedule.fit", "bytes": [4, 5, 6] }
            ]
        }),
    );
    assert_eq!(refused["kind"], "invalid_input");
    assert!(
        !h.paths
            .home()
            .join("Volumes/GARMIN/GARMIN/NEWFILES")
            .exists()
    );
}

#[test]
fn sync_training_calendar_to_watch_writes_batch_and_enforces_guards() {
    let h = Harness::with_setup(|_, home| {
        setup_watch(home, UNIT, true, None);
    });
    let pid = h.create("Alex");
    h.ok("open_profile", json!({ "id": pid }));
    h.ok(
        "link_watch",
        json!({ "id": pid, "unitId": UNIT, "model": "fenix 3 HR" }),
    );
    let outcome = h.ok(
        "sync_training_calendar_to_watch",
        json!({
            "unitId": UNIT,
            "files": [
                { "name": "workout.fit", "bytes": [10, 20, 30] },
                { "name": "schedule.fit", "bytes": [40, 50, 60, 70] }
            ]
        }),
    );
    let written = outcome["written"].as_array().unwrap();
    assert_eq!(written.len(), 2);
    let newfiles_dir = h.paths.home().join("Volumes/GARMIN/GARMIN/NEWFILES");
    let w0 = written[0]["watchName"].as_str().unwrap();
    let w1 = written[1]["watchName"].as_str().unwrap();
    assert_eq!(fs::read(newfiles_dir.join(w0)).unwrap(), vec![10, 20, 30]);
    assert_eq!(
        fs::read(newfiles_dir.join(w1)).unwrap(),
        vec![40, 50, 60, 70]
    );

    // Privacy check on diagnostic log: count recorded, no paths/names/serials.
    let logs = h.ok("get_app_logs", json!({ "target": "watch" }));
    let entries = logs["entries"].as_array().unwrap();
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0]["message"], "Training calendar synced to watch");
    assert_eq!(entries[0]["fields"], "{\"files\":2}");
    let log_raw = fs::read_to_string(h.paths.log_file()).unwrap();
    assert!(!log_raw.contains(&UNIT.to_string()));
    assert!(!log_raw.contains("workout.fit"));
    assert!(!log_raw.contains("Volumes"));

    // Watch queue serialisation: sync waits while another watch job holds the unit lease.
    let lease = h.state.watch_queue.acquire(UNIT).unwrap();
    let state = Arc::clone(&h.state);
    let finished = Arc::new(AtomicBool::new(false));
    let finished_flag = Arc::clone(&finished);
    let worker = thread::spawn(move || {
        let res = state.sync_training_calendar_to_watch(
            UNIT,
            vec![WriteFile {
                name: "queued.fit".into(),
                bytes: vec![9, 9],
            }],
        );
        finished_flag.store(true, Ordering::SeqCst);
        res
    });
    thread::sleep(Duration::from_millis(40));
    assert!(
        !finished.load(Ordering::SeqCst),
        "calendar sync must wait while another watch job holds the unit lease"
    );
    drop(lease);
    let queued_outcome = worker.join().unwrap().unwrap();
    assert_eq!(queued_outcome.written.len(), 1);
    assert!(finished.load(Ordering::SeqCst));

    // UpdateGuard blocks sync once an update is queued.
    h.state.guard.queue_update();
    let blocked = h.err(
        "sync_training_calendar_to_watch",
        json!({
            "unitId": UNIT,
            "files": [{ "name": "blocked.fit", "bytes": [1] }]
        }),
    );
    assert_eq!(blocked["kind"], "update_pending");
}
