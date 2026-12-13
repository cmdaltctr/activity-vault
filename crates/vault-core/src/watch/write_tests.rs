use std::fs;
use std::os::unix::fs::symlink;

use tempfile::TempDir;

use super::*;
use crate::Error;

fn watch_volume() -> (TempDir, std::path::PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let volume = dir.path().join("GARMIN_VOL");
    fs::create_dir_all(volume.join("GARMIN/ACTIVITY")).unwrap();
    fs::write(volume.join("GARMIN/GarminDevice.xml"), b"<Device/>").unwrap();
    (dir, volume)
}

fn file(name: &str, bytes: &[u8]) -> WriteFile {
    WriteFile {
        name: name.to_owned(),
        bytes: bytes.to_vec(),
    }
}

#[test]
fn creates_newfiles_and_writes_system_restore_keeping_names() {
    let (_dir, vol) = watch_volume();
    let batch = WriteBatch {
        kind: WriteKind::SystemRestore,
        files: vec![file("SETTINGS.FIT", b"settings-bytes")],
    };
    let outcome = write_to_newfiles(&vol, &batch).unwrap();
    assert_eq!(outcome.written.len(), 1);
    assert_eq!(outcome.written[0].watch_name, "SETTINGS.FIT");
    assert_eq!(
        fs::read(vol.join("GARMIN/NEWFILES/SETTINGS.FIT")).unwrap(),
        b"settings-bytes"
    );
}

#[test]
fn system_restore_refuses_path_traversal_subfolders_and_bad_names() {
    let (_dir, vol) = watch_volume();
    for bad in [
        "../SETTINGS.FIT",
        "sub/SETTINGS.FIT",
        "sub\\A.FIT",
        "",
        ".",
        "..",
        "a\0b.FIT",
    ] {
        let batch = WriteBatch {
            kind: WriteKind::SystemRestore,
            files: vec![file("TOTALS.FIT", b"ok"), file(bad, b"x")],
        };
        let err = write_to_newfiles_with_free_space(&vol, &batch, 10 * 1024 * 1024).unwrap_err();
        assert!(matches!(err, Error::InvalidInput(_)), "accepted {bad:?}");
    }
    assert!(!vol.join("GARMIN/NEWFILES").exists());
    assert!(!vol.join("GARMIN/SETTINGS.FIT").exists());
}

#[test]
fn refuses_symlink_volume_garmin_or_newfiles() {
    let dir = tempfile::tempdir().unwrap();
    let real = dir.path().join("real");
    fs::create_dir_all(real.join("GARMIN")).unwrap();
    let link = dir.path().join("link_vol");
    symlink(&real, &link).unwrap();
    let batch = WriteBatch {
        kind: WriteKind::Course,
        files: vec![file("course.fit", b"data")],
    };
    assert!(matches!(
        write_to_newfiles_with_free_space(&link, &batch, 10 * 1024 * 1024),
        Err(Error::InvalidInput(_))
    ));

    // Symlink NEWFILES inside a real volume is also refused without creating anything in target.
    let (_dir2, vol2) = watch_volume();
    let outside = dir.path().join("outside");
    fs::create_dir_all(&outside).unwrap();
    symlink(&outside, vol2.join("GARMIN/NEWFILES")).unwrap();
    assert!(matches!(
        write_to_newfiles_with_free_space(&vol2, &batch, 10 * 1024 * 1024),
        Err(Error::InvalidInput(_))
    ));
    assert!(fs::read_dir(&outside).unwrap().next().is_none());
}

#[test]
fn generated_name_kinds_write_labels_with_slashes_under_generated_names() {
    let (_dir, vol) = watch_volume();
    for kind in [
        WriteKind::Workout,
        WriteKind::Course,
        WriteKind::Schedule,
        WriteKind::ActivityRestore,
    ] {
        let batch = WriteBatch {
            kind,
            files: vec![
                file("5x1km @ 4:30/km", b"slash"),
                file("Hill\\Repeats", b"backslash"),
                file("../escape", b"dots"),
            ],
        };
        let outcome = write_to_newfiles_with_free_space(&vol, &batch, 10 * 1024 * 1024).unwrap();
        assert_eq!(outcome.written.len(), 3, "{kind:?}");
        for (written, input) in outcome.written.iter().zip(&batch.files) {
            assert_eq!(written.original_name, input.name);
            assert_eq!(written.watch_name.len(), 12);
            assert!(!written.watch_name.contains(['/', '\\']));
            assert_eq!(
                fs::read(vol.join("GARMIN/NEWFILES").join(&written.watch_name)).unwrap(),
                input.bytes
            );
        }
    }
    // Every entry in NEWFILES is a plain file: no sub-folder was created from a label.
    for entry in fs::read_dir(vol.join("GARMIN/NEWFILES")).unwrap() {
        assert!(entry.unwrap().file_type().unwrap().is_file());
    }
    assert!(!vol.join("GARMIN/escape").exists());
}

#[test]
fn generated_name_kinds_still_refuse_empty_or_nul_labels() {
    let (_dir, vol) = watch_volume();
    for bad in ["", "a\0b"] {
        let batch = WriteBatch {
            kind: WriteKind::Workout,
            files: vec![file("ok.fit", b"x"), file(bad, b"y")],
        };
        let err = write_to_newfiles_with_free_space(&vol, &batch, 10 * 1024 * 1024).unwrap_err();
        assert!(matches!(err, Error::InvalidInput(_)), "accepted {bad:?}");
    }
    assert!(!vol.join("GARMIN/NEWFILES").exists());
}

#[test]
fn checks_batch_size_plus_two_megabytes_before_writing_anything() {
    let (_dir, vol) = watch_volume();
    let batch = WriteBatch {
        kind: WriteKind::Course,
        files: vec![file("route.fit", b"1234567890")],
    };
    let insufficient = FREE_SPACE_BUFFER_BYTES + 9;
    let err = write_to_newfiles_with_free_space(&vol, &batch, insufficient).unwrap_err();
    assert!(matches!(err, Error::InvalidInput(_)));
    assert!(!vol.join("GARMIN/NEWFILES").exists());

    let exact = FREE_SPACE_BUFFER_BYTES + 10;
    assert!(write_to_newfiles_with_free_space(&vol, &batch, exact).is_ok());
}

#[test]
fn pending_system_restore_file_refuses_ignoring_case_without_partial_writes() {
    let (_dir, vol) = watch_volume();
    fs::create_dir_all(vol.join("garmin/newfiles")).unwrap();
    fs::write(vol.join("garmin/newfiles/settings.fit"), b"existing").unwrap();
    let batch = WriteBatch {
        kind: WriteKind::SystemRestore,
        files: vec![
            file("TOTALS.FIT", b"new-totals"),
            file("SETTINGS.FIT", b"new-settings"),
        ],
    };
    let err = write_to_newfiles_with_free_space(&vol, &batch, 10 * 1024 * 1024).unwrap_err();
    assert!(
        err.to_string()
            .contains("Eject the watch to load the earlier restore first")
    );
    assert!(!vol.join("garmin/newfiles/TOTALS.FIT").exists());
    assert_eq!(
        fs::read(vol.join("garmin/newfiles/settings.fit")).unwrap(),
        b"existing"
    );
}

#[test]
fn courses_workouts_and_activities_pick_unique_eight_char_fit_names() {
    let (_dir, vol) = watch_volume();
    let b1 = WriteBatch {
        kind: WriteKind::Course,
        files: vec![file("Arthurs Seat.fit", b"course-1")],
    };
    let b2 = WriteBatch {
        kind: WriteKind::Workout,
        files: vec![
            file("intervals.fit", b"workout-1"),
            file("intervals2.fit", b"workout-2"),
        ],
    };
    let o1 = write_to_newfiles_with_free_space(&vol, &b1, 10 * 1024 * 1024).unwrap();
    let o2 = write_to_newfiles_with_free_space(&vol, &b2, 10 * 1024 * 1024).unwrap();
    let all_names: Vec<&str> = o1
        .written
        .iter()
        .chain(o2.written.iter())
        .map(|w| w.watch_name.as_str())
        .collect();
    assert_eq!(all_names.len(), 3);
    for name in &all_names {
        assert_eq!(name.len(), 12, "expected 8 chars + .FIT, got {name}");
        assert!(name.ends_with(".FIT"));
        assert!(
            name[..8]
                .chars()
                .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
        );
    }
    let unique: std::collections::HashSet<&str> = all_names.iter().copied().collect();
    assert_eq!(unique.len(), 3);
}

#[test]
fn schedule_batch_writes_paired_workouts_and_schedule_with_unique_eight_char_names() {
    let (_dir, vol) = watch_volume();
    fs::create_dir_all(vol.join("GARMIN/NEWFILES")).unwrap();
    fs::write(vol.join("GARMIN/NEWFILES/SCHEDULE.FIT"), b"existing").unwrap();

    let batch = WriteBatch {
        kind: WriteKind::Schedule,
        files: vec![
            file("tempo.fit", b"workout-tempo"),
            file("intervals.fit", b"workout-intervals"),
            file("SCHEDULE.FIT", b"fit-type-7-schedule"),
        ],
    };
    let outcome = write_to_newfiles_with_free_space(&vol, &batch, 10 * 1024 * 1024).unwrap();
    assert_eq!(outcome.written.len(), 3);
    assert_eq!(
        serde_json::to_value(WriteKind::Schedule).unwrap(),
        "schedule"
    );

    let mut seen = std::collections::HashSet::new();
    for (written, input) in outcome.written.iter().zip(&batch.files) {
        assert_eq!(written.original_name, input.name);
        assert_eq!(written.bytes, input.bytes.len());
        assert_eq!(written.watch_name.len(), 12);
        assert!(written.watch_name.ends_with(".FIT"));
        assert!(
            written.watch_name[..8]
                .chars()
                .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
        );
        assert_ne!(written.watch_name, "SCHEDULE.FIT");
        assert!(seen.insert(written.watch_name.clone()));
        assert_eq!(
            fs::read(vol.join("GARMIN/NEWFILES").join(&written.watch_name)).unwrap(),
            input.bytes
        );
    }
    // Pre-existing file in NEWFILES stays untouched.
    assert_eq!(
        fs::read(vol.join("GARMIN/NEWFILES/SCHEDULE.FIT")).unwrap(),
        b"existing"
    );
}

#[test]
fn schedule_batch_enforces_free_space_empty_traversal_and_symlink_guards() {
    let (_dir, vol) = watch_volume();

    // Empty batch is refused.
    let empty = WriteBatch {
        kind: WriteKind::Schedule,
        files: vec![],
    };
    assert!(matches!(
        write_to_newfiles_with_free_space(&vol, &empty, 10 * 1024 * 1024),
        Err(Error::InvalidInput(_))
    ));

    // A file with no name is refused (folder-shaped labels are fine: the name is generated).
    let bad_name = WriteBatch {
        kind: WriteKind::Schedule,
        files: vec![file("", b"x")],
    };
    assert!(matches!(
        write_to_newfiles_with_free_space(&vol, &bad_name, 10 * 1024 * 1024),
        Err(Error::InvalidInput(_))
    ));

    // Multi-file free-space check refuses before creating NEWFILES or writing any file.
    let batch = WriteBatch {
        kind: WriteKind::Schedule,
        files: vec![
            file("workout.fit", b"123456"),
            file("schedule.fit", b"7890"),
        ],
    };
    assert!(matches!(
        write_to_newfiles_with_free_space(&vol, &batch, FREE_SPACE_BUFFER_BYTES + 9),
        Err(Error::InvalidInput(_))
    ));
    assert!(!vol.join("GARMIN/NEWFILES").exists());

    // Symlink NEWFILES is refused without writing to target.
    let outside_dir = tempfile::tempdir().unwrap();
    symlink(outside_dir.path(), vol.join("GARMIN/NEWFILES")).unwrap();
    assert!(matches!(
        write_to_newfiles_with_free_space(&vol, &batch, FREE_SPACE_BUFFER_BYTES + 10),
        Err(Error::InvalidInput(_))
    ));
    assert!(fs::read_dir(outside_dir.path()).unwrap().next().is_none());
}
