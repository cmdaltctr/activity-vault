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
fn activity_restore_twice_before_eject_writes_nothing_new() {
    let dir = TempDir::new().unwrap();
    let (vol, _) = setup_watch_and_snapshot(dir.path(), "fenix 3 HR");
    let archive = dir.path().join("archive");
    fs::create_dir_all(&archive).unwrap();
    let mut hashes = Vec::new();
    for bytes in [b"activity-a".as_slice(), b"activity-b".as_slice()] {
        let sha = sha256_hex(bytes);
        write_archive(&archive, &sha, bytes).unwrap();
        hashes.push(sha);
    }

    let first = restore_activities_to_watch(&vol, &archive, &hashes).unwrap();
    assert_eq!(first.written_files.len(), 2);
    assert_eq!(first.skipped_already_on_watch, 0);

    let second = restore_activities_to_watch(&vol, &archive, &hashes).unwrap();
    assert!(second.written_files.is_empty());
    assert_eq!(second.skipped_already_on_watch, 2);
    let waiting = fs::read_dir(vol.join("GARMIN/NEWFILES")).unwrap().count();
    assert_eq!(waiting, 2);
}

#[test]
fn activity_restore_skips_only_the_files_already_waiting_in_newfiles() {
    let dir = TempDir::new().unwrap();
    let (vol, _) = setup_watch_and_snapshot(dir.path(), "fenix 3 HR");
    let archive = dir.path().join("archive");
    fs::create_dir_all(&archive).unwrap();
    let waiting = b"waiting-in-newfiles";
    let fresh = b"fresh-activity";
    let sha_waiting = sha256_hex(waiting);
    let sha_fresh = sha256_hex(fresh);
    write_archive(&archive, &sha_waiting, waiting).unwrap();
    write_archive(&archive, &sha_fresh, fresh).unwrap();
    // Lower-case folder and file name: matched ignoring case, never changed.
    fs::create_dir_all(vol.join("GARMIN/newfiles")).unwrap();
    fs::write(vol.join("GARMIN/newfiles/abcd1234.fit"), waiting).unwrap();

    let outcome = restore_activities_to_watch(&vol, &archive, &[sha_waiting, sha_fresh]).unwrap();
    assert_eq!(outcome.skipped_already_on_watch, 1);
    assert_eq!(outcome.written_files.len(), 1);
    let written = vol.join("GARMIN/newfiles").join(&outcome.written_files[0]);
    assert_eq!(fs::read(written).unwrap(), fresh);
    assert_eq!(
        fs::read(vol.join("GARMIN/newfiles/abcd1234.fit")).unwrap(),
        waiting
    );
}

/// Writes each byte string to the archive and returns its hash.
fn archive_all(archive: &Path, files: &[&[u8]]) -> Vec<String> {
    fs::create_dir_all(archive).unwrap();
    files
        .iter()
        .map(|bytes| {
            let sha = sha256_hex(bytes);
            write_archive(archive, &sha, bytes).unwrap();
            sha
        })
        .collect()
}

#[test]
fn activity_restore_writes_a_repeated_hash_once_keeping_the_first() {
    // Two legs of one multisport file share one hash (design D7).
    let dir = TempDir::new().unwrap();
    let (vol, _) = setup_watch_and_snapshot(dir.path(), "fenix 3 HR");
    let archive = dir.path().join("archive");
    let shas = archive_all(&archive, &[b"triathlon-file", b"lone-run"]);
    let (tri, run) = (shas[0].clone(), shas[1].clone());

    let outcome =
        restore_activities_to_watch(&vol, &archive, &[tri.clone(), run, tri.clone(), tri]).unwrap();

    assert_eq!(outcome.skipped_already_on_watch, 0);
    assert_eq!(outcome.written_files.len(), 2);
    let newfiles = vol.join("GARMIN/NEWFILES");
    assert_eq!(fs::read_dir(&newfiles).unwrap().count(), 2);
    // The first entry keeps its place: the triathlon file is written first.
    assert_eq!(
        fs::read(newfiles.join(&outcome.written_files[0])).unwrap(),
        b"triathlon-file"
    );
    assert_eq!(
        fs::read(newfiles.join(&outcome.written_files[1])).unwrap(),
        b"lone-run"
    );
}

#[test]
fn activity_restore_counts_a_repeated_hash_already_on_watch_once() {
    let dir = TempDir::new().unwrap();
    let (vol, _) = setup_watch_and_snapshot(dir.path(), "fenix 3 HR");
    let archive = dir.path().join("archive");
    let shas = archive_all(&archive, &[b"triathlon-on-watch"]);
    fs::write(vol.join("GARMIN/ACTIVITY/TRI.FIT"), b"triathlon-on-watch").unwrap();

    let outcome =
        restore_activities_to_watch(&vol, &archive, &[shas[0].clone(), shas[0].clone()]).unwrap();

    assert_eq!(outcome.skipped_already_on_watch, 1);
    assert!(outcome.written_files.is_empty());
    assert!(!vol.join("GARMIN/NEWFILES").exists());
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
