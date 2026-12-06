use std::fs;
use std::time::Duration;

use tempfile::TempDir;

use super::*;
use crate::Error;
use crate::archive::{sha256_hex, write_archive};
use crate::watch::snapshot::take_snapshot;

fn setup_watch_and_snapshot(root: &Path, model: &str) -> (std::path::PathBuf, std::path::PathBuf) {
    let vol = root.join(format!("VOL_{model}"));
    fs::create_dir_all(vol.join("GARMIN/ACTIVITY")).unwrap();
    fs::create_dir_all(vol.join("GARMIN/SETTINGS")).unwrap();
    fs::create_dir_all(vol.join("GARMIN/SPORTS")).unwrap();
    fs::create_dir_all(vol.join("GARMIN/Locations")).unwrap();
    fs::create_dir_all(vol.join("GARMIN/RECORDS")).unwrap();
    fs::create_dir_all(vol.join("GARMIN/TOTALS")).unwrap();
    let xml = format!(
        "<Device><Id>3900000001</Id><Model><Description>{model}</Description></Model></Device>"
    );
    fs::write(vol.join("GARMIN/GarminDevice.xml"), xml).unwrap();
    fs::write(vol.join("GARMIN/SETTINGS/Settings.fit"), b"settings-data").unwrap();
    fs::write(vol.join("GARMIN/SPORTS/RUN.FIT"), b"sport-run").unwrap();
    fs::write(vol.join("GARMIN/Locations/LCTNS.FIT"), b"locs").unwrap();
    fs::write(vol.join("GARMIN/RECORDS/RECORDS.FIT"), b"recs").unwrap();
    fs::write(vol.join("GARMIN/TOTALS/TOTALS.FIT"), b"tots").unwrap();

    let backups = root.join(format!("backups/{model}"));
    let summary = take_snapshot(&vol, &backups, Duration::ZERO).unwrap();
    (vol, backups.join(summary.id))
}

#[test]
fn plans_and_restores_allowed_groups_ignoring_case_to_flat_newfiles() {
    let dir = TempDir::new().unwrap();
    let (vol, snap) = setup_watch_and_snapshot(dir.path(), "fenix 3 HR");

    let plan = plan_restore(
        &vol,
        &snap,
        &[RestoreGroup::Settings, RestoreGroup::Locations],
    )
    .unwrap();
    assert_eq!(plan.model, "fenix 3 HR");
    assert_eq!(plan.file_names, vec!["Settings.fit", "LCTNS.FIT"]);

    let outcome = execute_restore(
        &vol,
        &snap,
        &[RestoreGroup::Settings, RestoreGroup::Locations],
    )
    .unwrap();
    assert_eq!(outcome.written_files, vec!["Settings.fit", "LCTNS.FIT"]);
    assert_eq!(
        fs::read(vol.join("GARMIN/NEWFILES/Settings.fit")).unwrap(),
        b"settings-data"
    );
    assert_eq!(
        fs::read(vol.join("GARMIN/NEWFILES/LCTNS.FIT")).unwrap(),
        b"locs"
    );
}

#[test]
fn refuses_cross_model_and_damaged_snapshots() {
    let dir = TempDir::new().unwrap();
    let (_vol3, snap3) = setup_watch_and_snapshot(dir.path(), "fenix 3 HR");
    let (vol5, _snap5) = setup_watch_and_snapshot(dir.path(), "fenix 5S");

    let err = execute_restore(&vol5, &snap3, &[RestoreGroup::Settings]).unwrap_err();
    assert!(
        err.to_string().contains("cannot move between models")
            || matches!(err, Error::InvalidInput(_))
    );

    // Corrupt a file inside the Fenix 5S snapshot and verify restore refuses.
    let (_vol5b, snap5_bad) = setup_watch_and_snapshot(&dir.path().join("second"), "fenix 5S");
    fs::write(snap5_bad.join("GARMIN/SETTINGS/Settings.fit"), b"corrupted").unwrap();
    let err2 = execute_restore(&vol5, &snap5_bad, &[RestoreGroup::Settings]).unwrap_err();
    assert!(matches!(err2, Error::InvalidInput(_)));
    assert!(!vol5.join("GARMIN/NEWFILES").exists());
}

#[test]
fn activity_restore_skips_hashes_already_on_watch() {
    let dir = TempDir::new().unwrap();
    let (vol, _) = setup_watch_and_snapshot(dir.path(), "fenix 3 HR");
    let archive = dir.path().join("archive");
    fs::create_dir_all(&archive).unwrap();

    let on_watch = b"already-here";
    let missing = b"restore-me";
    let sha_on_watch = sha256_hex(on_watch);
    let sha_missing = sha256_hex(missing);
    write_archive(&archive, &sha_on_watch, on_watch).unwrap();
    write_archive(&archive, &sha_missing, missing).unwrap();

    fs::write(vol.join("GARMIN/ACTIVITY/OLD.FIT"), on_watch).unwrap();

    let outcome =
        restore_activities_to_watch(&vol, &archive, &[sha_on_watch, sha_missing]).unwrap();
    assert_eq!(outcome.skipped_already_on_watch, 1);
    assert_eq!(outcome.written_files.len(), 1);
    let written = vol.join("GARMIN/NEWFILES").join(&outcome.written_files[0]);
    assert_eq!(fs::read(written).unwrap(), missing);
}

#[test]
fn execute_restore_reports_verifying_and_writing_progress() {
    let dir = TempDir::new().unwrap();
    let (vol, snap) = setup_watch_and_snapshot(dir.path(), "fenix 5S");
    let mut events = Vec::new();
    let outcome = execute_restore_with_progress(
        &vol,
        &snap,
        &[RestoreGroup::Settings, RestoreGroup::Locations],
        |p| events.push(p),
    )
    .unwrap();
    assert_eq!(outcome.written_files.len(), 2);
    assert_eq!(events.first().unwrap().phase, WatchProgressPhase::Verifying);
    assert_eq!(
        events.last().unwrap(),
        &WatchProgress {
            phase: WatchProgressPhase::Writing,
            done: 2,
            total: 2,
        }
    );
}
