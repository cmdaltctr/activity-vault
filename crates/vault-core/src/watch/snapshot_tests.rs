use std::fs;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tempfile::TempDir;

use super::*;
use crate::Error;

fn make_watch(root: &Path) -> std::path::PathBuf {
    let vol = root.join("GARMIN_VOL");
    fs::create_dir_all(vol.join("GARMIN/ACTIVITY")).unwrap();
    fs::create_dir_all(vol.join("GARMIN/SETTINGS")).unwrap();
    fs::create_dir_all(vol.join("GARMIN/EDM")).unwrap();
    fs::write(
        vol.join("GARMIN/GarminDevice.xml"),
        br#"<Device><Id>3900000001</Id><Model><Description>fenix 3 HR</Description><SoftwareVersion>540</SoftwareVersion></Model></Device>"#,
    )
    .unwrap();
    fs::write(vol.join("GARMIN/ACTIVITY/RUN1.FIT"), b"activity-1").unwrap();
    fs::write(vol.join("GARMIN/SETTINGS/SETTINGS.FIT"), b"settings-1").unwrap();
    fs::write(vol.join("GARMIN/EDM/HASH.BIN"), b"initial-hash").unwrap();
    fs::write(vol.join("GARMIN/._IGNORE.FIT"), b"appledouble").unwrap();
    vol
}

#[test]
fn takes_complete_verified_snapshot_and_lists_newest_first() {
    let dir = TempDir::new().unwrap();
    let vol = make_watch(dir.path());
    let backups = dir.path().join("backups/3900000001");

    let summary = take_snapshot(&vol, &backups, Duration::ZERO).unwrap();
    assert_eq!(summary.unit_id, 3_900_000_001);
    assert_eq!(summary.model, "fenix 3 HR");
    assert_eq!(summary.firmware.as_deref(), Some("540"));
    assert_eq!(summary.status, SnapshotStatus::Verified);
    assert_eq!(summary.file_count, 4);
    assert!(summary.changed_during_backup.is_empty());

    let snap_dir = backups.join(&summary.id);
    assert!(snap_dir.join("SHA256SUMS").is_file());
    assert!(snap_dir.join("snapshot.json").is_file());
    assert!(snap_dir.join("GARMIN/SETTINGS/SETTINGS.FIT").is_file());
    assert!(!snap_dir.join("GARMIN/._IGNORE.FIT").exists());

    let listed = list_snapshots(&backups).unwrap();
    assert_eq!(listed, vec![summary.clone()]);
    assert!(has_snapshot_for_date(&backups, &summary.created_at[..10]).unwrap());
    assert!(!has_snapshot_for_date(&backups, "1999-01-01").unwrap());
}

#[test]
fn has_snapshot_for_date_reads_metadata_only_and_survives_damaged_neighbours() {
    let dir = TempDir::new().unwrap();
    let vol = make_watch(dir.path());
    let backups = dir.path().join("backups/3900000001");
    let summary = take_snapshot(&vol, &backups, Duration::ZERO).unwrap();
    let today = &summary.created_at[..10];
    let snap_dir = backups.join(&summary.id);

    // Damage the data and drop the manifest: the date answer comes from snapshot.json alone.
    fs::write(snap_dir.join("GARMIN/SETTINGS/SETTINGS.FIT"), b"tampered").unwrap();
    fs::remove_file(snap_dir.join("SHA256SUMS")).unwrap();
    // A neighbour whose metadata cannot be parsed must not break the answer for the others,
    // and its folder name alone never counts as a snapshot for that date.
    let broken = backups.join("1999-01-01T000000");
    fs::create_dir_all(&broken).unwrap();
    fs::write(broken.join("snapshot.json"), b"{not json").unwrap();

    assert!(has_snapshot_for_date(&backups, today).unwrap());
    assert!(!has_snapshot_for_date(&backups, "1999-01-01").unwrap());
    assert!(!has_snapshot_for_date(&dir.path().join("missing"), today).unwrap());
}

#[test]
fn list_snapshots_shows_unreadable_metadata_as_damaged_after_readable_ones() {
    let dir = TempDir::new().unwrap();
    let vol = make_watch(dir.path());
    let backups = dir.path().join("backups/3900000001");
    let summary = take_snapshot(&vol, &backups, Duration::ZERO).unwrap();
    let broken = backups.join("2001-02-03T040506");
    fs::create_dir_all(&broken).unwrap();
    fs::write(broken.join("snapshot.json"), b"{not json").unwrap();

    let listed = list_snapshots(&backups).unwrap();
    assert_eq!(listed.len(), 2);
    assert_eq!(listed[0], summary);
    let damaged = &listed[1];
    assert_eq!(damaged.id, "2001-02-03T040506");
    assert_eq!(damaged.created_at, "2001-02-03T040506");
    assert_eq!(damaged.unit_id, 3_900_000_001);
    assert_eq!(damaged.status, SnapshotStatus::Damaged);
    assert_eq!(damaged.file_count, 0);
    assert_eq!(damaged.created_at_utc, 0);
}

#[test]
fn list_and_date_check_ignore_staging_folders_and_folders_without_metadata() {
    let dir = TempDir::new().unwrap();
    let vol = make_watch(dir.path());
    let backups = dir.path().join("backups/3900000001");
    let summary = take_snapshot(&vol, &backups, Duration::ZERO).unwrap();
    // A staging folder holding complete metadata from another day is not a snapshot yet.
    let staging = backups.join(".tmp-abc");
    fs::create_dir_all(&staging).unwrap();
    let mut meta: serde_json::Value =
        serde_json::from_slice(&fs::read(backups.join(&summary.id).join("snapshot.json")).unwrap())
            .unwrap();
    meta["createdAt"] = "1999-01-01T000000".into();
    fs::write(staging.join("snapshot.json"), meta.to_string()).unwrap();
    // A folder with no snapshot.json is not a snapshot either.
    fs::create_dir_all(backups.join("2000-01-01T000000/GARMIN")).unwrap();

    assert_eq!(list_snapshots(&backups).unwrap(), vec![summary]);
    assert!(!has_snapshot_for_date(&backups, "1999-01-01").unwrap());
}

#[test]
fn verifies_missing_changed_and_extra_files_as_damaged() {
    let dir = TempDir::new().unwrap();
    let vol = make_watch(dir.path());
    let backups = dir.path().join("backups/3900000001");
    let summary = take_snapshot(&vol, &backups, Duration::ZERO).unwrap();
    let snap_dir = backups.join(&summary.id);

    let ok = verify_snapshot(&snap_dir).unwrap();
    assert_eq!(ok.status, SnapshotStatus::Verified);
    assert_eq!(ok.verified_files, 4);

    // Tamper with one file, remove one file, and add an extra unexpected file.
    fs::write(snap_dir.join("GARMIN/SETTINGS/SETTINGS.FIT"), b"tampered").unwrap();
    fs::remove_file(snap_dir.join("GARMIN/ACTIVITY/RUN1.FIT")).unwrap();
    fs::write(snap_dir.join("GARMIN/ROGUE.BIN"), b"extra").unwrap();

    let report = verify_snapshot(&snap_dir).unwrap();
    assert_eq!(report.status, SnapshotStatus::Damaged);
    assert!(
        report
            .changed_files
            .iter()
            .any(|p| p.contains("SETTINGS.FIT"))
    );
    assert!(report.missing_files.iter().any(|p| p.contains("RUN1.FIT")));
    assert!(report.extra_files.iter().any(|p| p.contains("ROGUE.BIN")));

    let listed = list_snapshots(&backups).unwrap();
    assert_eq!(listed[0].status, SnapshotStatus::Damaged);
}

#[test]
fn re_copies_file_changed_during_backup_and_flags_if_changed_twice() {
    let dir = TempDir::new().unwrap();
    let vol = make_watch(dir.path());
    let backups = dir.path().join("backups/3900000001");

    let count = Arc::new(Mutex::new(0_u32));
    let count_hook = Arc::clone(&count);
    let vol_copy = vol.clone();
    let summary = take_snapshot_with_hook(&vol, &backups, Duration::ZERO, move || {
        let mut n = count_hook.lock().unwrap();
        *n += 1;
        // Mutate EDM/HASH.BIN after initial copy AND again during re-copy check.
        fs::write(
            vol_copy.join("GARMIN/EDM/HASH.BIN"),
            format!("rewritten-{}", *n),
        )
        .unwrap();
    })
    .unwrap();
    assert_eq!(summary.changed_during_backup, vec!["EDM/HASH.BIN"]);
    assert_eq!(
        verify_snapshot(&backups.join(&summary.id)).unwrap().status,
        SnapshotStatus::Verified
    );
}

#[test]
fn refuses_non_watch_volume_without_leaving_staging_folder() {
    let dir = TempDir::new().unwrap();
    let empty = dir.path().join("EMPTY");
    fs::create_dir_all(&empty).unwrap();
    let backups = dir.path().join("backups/1");
    assert!(matches!(
        take_snapshot(&empty, &backups, Duration::ZERO),
        Err(Error::NotFound(_))
    ));
    if backups.exists() {
        assert!(fs::read_dir(&backups).unwrap().next().is_none());
    }
}

#[test]
fn formats_utc_stamps_across_epoch_and_leap_years() {
    assert_eq!(format_utc_stamp(0), "1970-01-01T000000");
    // 2024-02-29T23:59:59Z
    assert_eq!(format_utc_stamp(1_709_251_199), "2024-02-29T235959");
    // 2026-12-06T10:50:45Z
    assert_eq!(format_utc_stamp(1_796_554_245), "2026-12-06T105045");

    let today = utc_date_today();
    assert_eq!(today.len(), 10);
    assert_eq!(&today[4..5], "-");
    assert_eq!(&today[7..8], "-");
}

#[test]
fn parse_manifest_rejects_malformed_and_non_hex_entries() {
    assert!(parse_manifest("not-a-valid-line").is_err());
    assert!(parse_manifest("abc  GARMIN/FILE.FIT").is_err());
    let non_hex = format!("{}  GARMIN/FILE.FIT", "z".repeat(64));
    assert!(parse_manifest(&non_hex).is_err());
    let valid = format!("\n{}  GARMIN/A.FIT\n", "a".repeat(64));
    let parsed = parse_manifest(&valid).unwrap();
    assert_eq!(
        parsed.get("GARMIN/A.FIT").map(String::as_str),
        Some("a".repeat(64).as_str())
    );
}

#[test]
fn finalize_snapshot_disambiguates_same_second_collisions() {
    let dir = TempDir::new().unwrap();
    let backups = dir.path().join("backups/3900000001");
    fs::create_dir_all(&backups).unwrap();

    for expected_suffix in [
        "2026-12-06T105045",
        "2026-12-06T105045-2",
        "2026-12-06T105045-3",
    ] {
        let staging = dir.path().join(format!(".tmp-{expected_suffix}"));
        fs::create_dir_all(staging.join("GARMIN")).unwrap();
        let meta = SnapshotMetadata {
            id: "2026-12-06T105045".into(),
            unit_id: 3_900_000_001,
            model: "fenix 3 HR".into(),
            firmware: Some("540".into()),
            created_at: "2026-12-06T105045".into(),
            created_at_utc: 1_796_554_245,
            file_count: 0,
            total_bytes: 0,
            changed_during_backup: Vec::new(),
        };
        let summary = finalize_snapshot(&backups, &staging, meta).unwrap();
        assert_eq!(summary.id, expected_suffix);
        assert!(
            backups
                .join(expected_suffix)
                .join("snapshot.json")
                .is_file()
        );
    }
}

#[test]
fn take_snapshot_reports_scanning_copying_verifying_and_finalising_progress() {
    let dir = TempDir::new().unwrap();
    let vol = make_watch(dir.path());
    let backups = dir.path().join("backups");
    let mut events = Vec::new();
    let summary =
        take_snapshot_with_progress(&vol, &backups, Duration::ZERO, |p| events.push(p)).unwrap();
    assert_eq!(summary.file_count, 4);
    assert_eq!(events.first().unwrap().phase, WatchProgressPhase::Scanning);
    assert!(events.contains(&WatchProgress {
        phase: WatchProgressPhase::Copying,
        done: 4,
        total: 4,
    }));
    assert!(events.contains(&WatchProgress {
        phase: WatchProgressPhase::Verifying,
        done: 4,
        total: 4,
    }));
    assert_eq!(events.last().unwrap().phase, WatchProgressPhase::Finalising);
}
