//! Static and runtime guards proving watch code never deletes or renames watch files (task 2.2).
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use vault_core::watch::restore::{RestoreGroup, execute_restore};
use vault_core::watch::schedule::{read_watch_schedule, watch_schedule_support};
use vault_core::watch::snapshot::take_snapshot;
use vault_core::watch::write::{WriteBatch, WriteFile, WriteKind, write_to_newfiles};

const FORBIDDEN_PATTERNS: &[&str] = &[
    "remove_file",
    "remove_dir",
    "remove_dir_all",
    "fs::rename",
    "std::fs::rename",
    "truncate(true)",
];

#[test]
fn watch_modules_contain_no_delete_or_rename_calls_on_watch_code()
-> Result<(), Box<dyn std::error::Error>> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("src/watch");
    let checked = ["mod.rs", "poll.rs", "write.rs", "restore.rs", "schedule.rs"];
    for file in checked {
        let text = fs::read_to_string(root.join(file))?;
        for pat in FORBIDDEN_PATTERNS {
            assert!(
                !text.contains(pat),
                "watch module {file} must never call {pat}"
            );
        }
    }
    Ok(())
}

fn tree_contents(dir: &Path) -> std::io::Result<BTreeMap<PathBuf, Vec<u8>>> {
    let mut map = BTreeMap::new();
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        if path.is_dir() {
            map.extend(tree_contents(&path)?);
        } else {
            let data = fs::read(&path)?;
            map.insert(path, data);
        }
    }
    Ok(map)
}

#[test]
fn snapshot_restore_and_write_never_delete_or_alter_existing_watch_files()
-> Result<(), Box<dyn std::error::Error>> {
    let dir = tempfile::tempdir()?;
    let vol = dir.path().join("GARMIN_VOL");
    fs::create_dir_all(vol.join("GARMIN/ACTIVITY"))?;
    fs::create_dir_all(vol.join("GARMIN/SETTINGS"))?;
    fs::create_dir_all(vol.join("GARMIN/NEWFILES"))?;
    fs::write(
        vol.join("GARMIN/GarminDevice.xml"),
        b"<Device><Id>42</Id><Model><Description>fenix 3 HR</Description></Model></Device>",
    )?;
    fs::write(vol.join("GARMIN/ACTIVITY/A.FIT"), b"activity")?;
    fs::write(vol.join("GARMIN/SETTINGS/Settings.fit"), b"settings")?;
    fs::write(vol.join("GARMIN/NEWFILES/KEEPME.FIT"), b"keep-me")?;

    let before = tree_contents(&vol)?;

    let backups = dir.path().join("backups/42");
    let summary = take_snapshot(&vol, &backups, Duration::ZERO)?;
    // Snapshot alone changes nothing on the watch.
    assert_eq!(tree_contents(&vol)?, before);

    // Writing a course leaves all previous files untouched and only adds under NEWFILES.
    write_to_newfiles(
        &vol,
        &WriteBatch {
            kind: WriteKind::Course,
            files: vec![WriteFile {
                name: "course.fit".into(),
                bytes: b"course-bytes".to_vec(),
            }],
        },
    )?;

    let vol2 = dir.path().join("GARMIN_VOL_2");
    fs::create_dir_all(vol2.join("GARMIN/ACTIVITY"))?;
    fs::write(
        vol2.join("GARMIN/GarminDevice.xml"),
        b"<Device><Id>42</Id><Model><Description>fenix 3 HR</Description></Model></Device>",
    )?;
    fs::write(vol2.join("GARMIN/ACTIVITY/A.FIT"), b"activity")?;
    let before2 = tree_contents(&vol2)?;
    execute_restore(&vol2, &backups.join(&summary.id), &[RestoreGroup::Settings])?;

    let after = tree_contents(&vol)?;
    for (path, bytes) in &before {
        assert_eq!(
            after.get(path),
            Some(bytes),
            "existing watch file modified: {path:?}"
        );
    }
    let after2 = tree_contents(&vol2)?;
    for (path, bytes) in &before2 {
        assert_eq!(
            after2.get(path),
            Some(bytes),
            "existing watch2 file modified: {path:?}"
        );
    }
    Ok(())
}

#[test]
fn schedule_support_read_and_write_never_delete_or_alter_existing_watch_files()
-> Result<(), Box<dyn std::error::Error>> {
    let dir = tempfile::tempdir()?;
    let vol = dir.path().join("GARMIN_VOL");
    fs::create_dir_all(vol.join("GARMIN/ACTIVITY"))?;
    fs::create_dir_all(vol.join("GARMIN/SCHEDULE"))?;
    fs::create_dir_all(vol.join("GARMIN/NEWFILES"))?;
    fs::write(
        vol.join("GARMIN/GarminDevice.xml"),
        concat!(
            "<Device><Id>42</Id><Model><Description>fenix 3 HR</Description></Model>",
            "<MassStorageMode><DataType><Name>FIT_TYPE_7</Name>",
            "<File><Location><Path>GARMIN/NEWFILES</Path></Location>",
            "<TransferDirection>InputToUnit</TransferDirection></File>",
            "</DataType></MassStorageMode></Device>"
        ),
    )?;
    fs::write(vol.join("GARMIN/ACTIVITY/A.FIT"), b"activity")?;
    fs::write(
        vol.join("GARMIN/SCHEDULE/SCHEDULE.FIT"),
        b"existing-schedule",
    )?;
    fs::write(vol.join("GARMIN/NEWFILES/KEEPME.FIT"), b"keep-me")?;

    let before = tree_contents(&vol)?;

    let support = watch_schedule_support(&vol)?;
    assert!(support.supported);
    assert!(support.has_existing_schedule);
    assert_eq!(
        read_watch_schedule(&vol)?,
        Some(b"existing-schedule".to_vec())
    );
    assert_eq!(tree_contents(&vol)?, before);

    let outcome = write_to_newfiles(
        &vol,
        &WriteBatch {
            kind: WriteKind::Schedule,
            files: vec![
                WriteFile {
                    name: "workout.fit".into(),
                    bytes: b"workout-bytes".to_vec(),
                },
                WriteFile {
                    name: "SCHEDULE.FIT".into(),
                    bytes: b"schedule-bytes".to_vec(),
                },
            ],
        },
    )?;
    assert_eq!(outcome.written.len(), 2);

    let after = tree_contents(&vol)?;
    for (path, bytes) in &before {
        assert_eq!(
            after.get(path),
            Some(bytes),
            "existing watch file modified: {path:?}"
        );
    }
    let newfiles_dir = vol.join("GARMIN/NEWFILES");
    for path in after.keys() {
        if !before.contains_key(path) {
            assert_eq!(
                path.parent(),
                Some(newfiles_dir.as_path()),
                "new watch file created outside flat GARMIN/NEWFILES: {path:?}"
            );
        }
    }
    Ok(())
}
