use std::fs;
use std::path::Path;
use std::time::{Duration, Instant};

use serde_json::json;

use super::ipc_harness::{Harness, UNIT};

const CHANNEL: &str = "__CHANNEL__:1";

fn setup_fake_watch(home: &Path, unit_id: u32, model: &str) {
    let vol = home.join("Volumes/GARMIN");
    fs::create_dir_all(vol.join("GARMIN/ACTIVITY")).unwrap();
    fs::create_dir_all(vol.join("GARMIN/SETTINGS")).unwrap();
    let xml = format!(
        "<Device><Id>{unit_id}</Id><Model><Description>{model}</Description><SoftwareVersion>540</SoftwareVersion></Model></Device>"
    );
    fs::write(vol.join("GARMIN/GarminDevice.xml"), xml).unwrap();
    fs::write(vol.join("GARMIN/SETTINGS/Settings.fit"), b"watch-settings").unwrap();
}

#[test]
fn snapshot_verify_plan_and_restore_work_over_ipc() {
    let h = Harness::with_setup(|state, home| {
        state.watch_mount_delay = Duration::ZERO;
        setup_fake_watch(home, UNIT, "fenix 3 HR");
    });
    let pid = h.create("Alex");
    h.ok("open_profile", json!({ "id": pid }));
    h.ok(
        "link_watch",
        json!({ "id": pid, "unitId": UNIT, "model": "fenix 3 HR" }),
    );

    let snap = h.ok(
        "take_watch_snapshot",
        json!({ "unitId": UNIT, "onProgress": CHANNEL }),
    );
    let snap_id = snap["id"].as_str().unwrap().to_owned();
    assert_eq!(snap["status"], "verified");

    let list = h.ok("list_watch_snapshots", json!({ "unitId": UNIT }));
    assert_eq!(list.as_array().unwrap().len(), 1);

    let verified = h.ok(
        "verify_watch_snapshot",
        json!({ "unitId": UNIT, "snapshotId": snap_id }),
    );
    assert_eq!(verified["status"], "verified");

    let plan = h.ok(
        "plan_watch_restore",
        json!({ "unitId": UNIT, "snapshotId": snap_id, "groups": ["settings"] }),
    );
    assert_eq!(plan["fileNames"], json!(["Settings.fit"]));

    let outcome = h.ok(
        "restore_watch_snapshot",
        json!({ "unitId": UNIT, "snapshotId": snap_id, "groups": ["settings"], "onProgress": CHANNEL }),
    );
    assert_eq!(outcome["writtenFiles"], json!(["Settings.fit"]));
    assert_eq!(
        fs::read(
            h.paths
                .home()
                .join("Volumes/GARMIN/GARMIN/NEWFILES/Settings.fit")
        )
        .unwrap(),
        b"watch-settings"
    );

    // Path traversal in snapshotId is refused.
    let bad = h.err(
        "verify_watch_snapshot",
        json!({ "unitId": UNIT, "snapshotId": "../evil" }),
    );
    assert_eq!(bad["kind"], "invalid_input");
}

#[test]
fn auto_backup_runs_once_per_day_on_detect_watches() {
    let h = Harness::with_setup(|state, home| {
        state.watch_mount_delay = Duration::ZERO;
        setup_fake_watch(home, UNIT, "fenix 3 HR");
    });
    let pid = h.create("Alex");
    h.ok("open_profile", json!({ "id": pid }));
    h.ok(
        "link_watch",
        json!({ "id": pid, "unitId": UNIT, "model": "fenix 3 HR" }),
    );
    let updated = h.ok(
        "set_watch_auto_backup",
        json!({ "id": pid, "unitId": UNIT, "enabled": true }),
    );
    assert_eq!(updated["watches"][0]["autoBackup"], true);

    h.ok("detect_watches", json!({}));
    let deadline = Instant::now() + Duration::from_secs(3);
    loop {
        let snaps = h.ok("list_watch_snapshots", json!({ "unitId": UNIT }));
        if snaps.as_array().unwrap().len() == 1 {
            break;
        }
        assert!(Instant::now() < deadline, "auto backup did not complete");
        std::thread::sleep(Duration::from_millis(20));
    }

    // Subsequent poll on the same day never duplicates today's snapshot.
    h.ok("detect_watches", json!({}));
    std::thread::sleep(Duration::from_millis(50));
    let snaps = h.ok("list_watch_snapshots", json!({ "unitId": UNIT }));
    assert_eq!(snaps.as_array().unwrap().len(), 1);
}

#[test]
fn course_workout_and_experimental_activity_restore_check_guard_and_write() {
    let h = Harness::with_setup(|state, home| {
        state.watch_mount_delay = Duration::ZERO;
        setup_fake_watch(home, UNIT, "fenix 3 HR");
    });
    let pid = h.create("Alex");
    h.insert_activity(&pid);
    h.ok("open_profile", json!({ "id": pid }));
    h.ok(
        "link_watch",
        json!({ "id": pid, "unitId": UNIT, "model": "fenix 3 HR" }),
    );

    let acts = h.ok("list_activities", json!({ "filter": {} }));
    let act_id = acts[0]["id"].as_i64().unwrap();

    let act_res = h.ok(
        "restore_watch_activities",
        json!({ "unitId": UNIT, "activityIds": [act_id], "onProgress": CHANNEL }),
    );
    assert_eq!(act_res["writtenFiles"].as_array().unwrap().len(), 1);
    assert_eq!(act_res["skippedAlreadyOnWatch"], 0);

    let course_res = h.ok(
        "send_course_to_watch",
        json!({ "unitId": UNIT, "name": "Arthurs Seat", "bytes": [1, 2, 3, 4] }),
    );
    assert_eq!(course_res["written"].as_array().unwrap().len(), 1);

    let workout_res = h.ok(
        "send_workout_to_watch",
        json!({ "unitId": UNIT, "name": "Intervals", "bytes": [5, 6, 7, 8] }),
    );
    assert_eq!(workout_res["written"].as_array().unwrap().len(), 1);

    // A workout and its route's course go to NEWFILES in one batch (ADR-025).
    let both = h.ok(
        "send_workout_with_course_to_watch",
        json!({
            "unitId": UNIT,
            "workout": { "name": "Z2 Walk.FIT", "bytes": [9, 9] },
            "course": { "name": "Park Loop.FIT", "bytes": [7, 7, 7] }
        }),
    );
    let written = both["written"].as_array().unwrap();
    assert_eq!(written.len(), 2);
    assert_eq!(written[0]["originalName"], "Z2 Walk.FIT");
    assert_eq!(written[1]["originalName"], "Park Loop.FIT");
    assert_eq!(written[1]["bytes"], 3);

    // Update guard blocks watch writes and snapshots once an update is queued.
    h.state.guard.queue_update();
    let blocked_both = h.err(
        "send_workout_with_course_to_watch",
        json!({
            "unitId": UNIT,
            "workout": { "name": "a.FIT", "bytes": [1] },
            "course": { "name": "b.FIT", "bytes": [1] }
        }),
    );
    assert_eq!(blocked_both["kind"], "update_pending");
    let blocked_write = h.err(
        "send_course_to_watch",
        json!({ "unitId": UNIT, "name": "Blocked", "bytes": [1, 2] }),
    );
    assert_eq!(blocked_write["kind"], "update_pending");
    let blocked_snap = h.err(
        "take_watch_snapshot",
        json!({ "unitId": UNIT, "onProgress": CHANNEL }),
    );
    assert_eq!(blocked_snap["kind"], "update_pending");
}

#[test]
fn a_path_shaped_file_name_is_only_a_label_and_an_empty_one_is_refused() {
    let h = Harness::with_setup(|state, home| {
        state.watch_mount_delay = Duration::ZERO;
        setup_fake_watch(home, UNIT, "fenix 3 HR");
    });
    let pid = h.create("Alex");
    h.ok("open_profile", json!({ "id": pid }));
    h.ok(
        "link_watch",
        json!({ "id": pid, "unitId": UNIT, "model": "fenix 3 HR" }),
    );

    // The file is written under a generated name, so the label cannot leave NEWFILES.
    let labelled = h.ok(
        "send_workout_with_course_to_watch",
        json!({
            "unitId": UNIT,
            "workout": { "name": "5x1km @ 4:30/km.FIT", "bytes": [1] },
            "course": { "name": "../escape.FIT", "bytes": [1] }
        }),
    );
    for (file, label) in labelled["written"]
        .as_array()
        .unwrap()
        .iter()
        .zip(["5x1km @ 4:30/km.FIT", "../escape.FIT"])
    {
        assert_eq!(file["originalName"], label);
        let watch_name = file["watchName"].as_str().unwrap();
        assert_eq!(watch_name.len(), 12);
        assert!(watch_name.ends_with(".FIT"));
        assert!(!watch_name.contains(['/', '\\']));
    }
    let bad_name = h.err(
        "send_workout_with_course_to_watch",
        json!({
            "unitId": UNIT,
            "workout": { "name": "ok.FIT", "bytes": [1] },
            "course": { "name": "", "bytes": [1] }
        }),
    );
    assert_eq!(bad_name["kind"], "invalid_input");
}

#[test]
fn export_snapshot_and_icloud_sync_work_over_ipc() {
    let h = Harness::with_setup(|state, home| {
        state.watch_mount_delay = Duration::ZERO;
        setup_fake_watch(home, UNIT, "fenix 3 HR");
        fs::create_dir_all(state.paths().icloud_drive_dir()).unwrap();
        let dest = home.join("exports/snapshot.zip");
        state.save_picker = Box::new(move |_| Some(dest.clone()));
    });
    let dest_zip = h.paths.home().join("exports/snapshot.zip");
    let pid = h.create("Runner");
    h.ok("open_profile", json!({ "id": pid }));
    h.ok(
        "link_watch",
        json!({ "id": pid, "unitId": UNIT, "model": "fenix 3 HR" }),
    );
    let initial = h.ok("icloud_sync_status", json!({}));
    assert_eq!(initial["available"], true);
    assert_eq!(initial["enabled"], true);
    assert_eq!(initial["autoSync"], true);

    // Turn off auto-sync to test manual sync deterministically.
    let manual_only = h.ok(
        "set_icloud_sync_settings",
        json!({ "enabled": true, "autoSync": false }),
    );
    assert_eq!(manual_only["enabled"], true);
    assert_eq!(manual_only["autoSync"], false);

    let snap = h.ok(
        "take_watch_snapshot",
        json!({ "unitId": UNIT, "onProgress": CHANNEL }),
    );
    let snap_id = snap["id"].as_str().unwrap().to_owned();

    let exported = h.ok(
        "export_watch_snapshot",
        json!({ "unitId": UNIT, "snapshotId": snap_id }),
    );
    assert_eq!(exported["fileName"], "snapshot.zip");
    assert!(dest_zip.is_file());

    let before = h.ok("icloud_sync_status", json!({}));
    assert_eq!(before["available"], true);
    assert_eq!(before["hasBackupFolder"], false);

    let synced = h.ok("sync_icloud_backup", json!({}));
    assert_eq!(synced["profilesPushed"], 1);
    assert_eq!(synced["snapshotsPushed"], 1);

    let after = h.ok("icloud_sync_status", json!({}));
    assert_eq!(after["hasBackupFolder"], true);
    assert_eq!(after["remoteSnapshots"], 1);

    // Disabling iCloud Drive sync blocks manual sync cleanly.
    let disabled = h.ok(
        "set_icloud_sync_settings",
        json!({ "enabled": false, "autoSync": false }),
    );
    assert_eq!(disabled["enabled"], false);
    let disabled_sync = h.err("sync_icloud_backup", json!({}));
    assert_eq!(disabled_sync["kind"], "invalid_input");

    h.ok(
        "set_icloud_sync_settings",
        json!({ "enabled": true, "autoSync": false }),
    );
    h.state.guard.queue_update();
    let blocked_sync = h.err("sync_icloud_backup", json!({}));
    assert_eq!(blocked_sync["kind"], "update_pending");
}
