//! Atomic load and save of `training-calendar.json` (design D1, D3).

use std::fs::{self, File, OpenOptions};
use std::io::{ErrorKind, Write};
use std::path::Path;

use rustix::fs::{FlockOperation, flock};
use rustix::io::Errno;
use serde::Deserialize;
use uuid::Uuid;

use super::model::{FORMAT_VERSION, TrainingCalendar};
use super::v1;
use crate::{Error, Result};

/// Read only the format version first so files from a newer app give a clear message.
#[derive(Deserialize)]
struct VersionOnly {
    version: u32,
}

/// Loads `training-calendar.json`. A missing file returns an empty calendar. A version 1
/// file is converted in memory; the file itself is never written here (design D3).
///
/// # Errors
/// [`Error::Json`] when the file is corrupt (it is never overwritten silently);
/// [`Error::InvalidInput`] when the format version is newer than [`FORMAT_VERSION`];
/// [`Error::Io`] when the file cannot be read.
pub(crate) fn load(path: &Path) -> Result<TrainingCalendar> {
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(TrainingCalendar::default()),
        Err(err) => return Err(err.into()),
    };
    let VersionOnly { version } = serde_json::from_slice(&bytes)?;
    match version {
        v1::FORMAT_VERSION_V1 => v1::upgrade(&bytes),
        FORMAT_VERSION => Ok(serde_json::from_slice(&bytes)?),
        _ => Err(Error::InvalidInput(
            "The training calendar was saved by a newer version of Activity Vault. \
             Update Activity Vault to open it."
                .into(),
        )),
    }
}

fn parent_folder(path: &Path) -> Result<&Path> {
    path.parent().ok_or_else(|| {
        Error::Io(std::io::Error::other(
            "training-calendar.json has no folder.",
        ))
    })
}

/// Serialises calendar mutations across processes (GUI and `--mcp`) using an
/// exclusive advisory lock on the sibling `training-calendar.lock` file.
///
/// # Errors
/// [`Error::Io`] when creating the folder, opening the lock file or acquiring the lock
/// fails, or any error returned by `f`.
pub(crate) fn with_lock<T>(path: &Path, f: impl FnOnce() -> Result<T>) -> Result<T> {
    let folder = parent_folder(path)?;
    fs::create_dir_all(folder)?;
    let lock_path = path.with_file_name("training-calendar.lock");
    let lock_file = OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(&lock_path)?;
    loop {
        match flock(&lock_file, FlockOperation::LockExclusive) {
            Ok(()) => break,
            Err(Errno::INTR) => continue,
            Err(err) => return Err(Error::Io(std::io::Error::from(err))),
        }
    }
    let out = f();
    drop(lock_file);
    out
}

/// Writes `training-calendar.json` atomically: unique sibling `.tmp`, `sync_all()`,
/// rename, then fsync the parent folder. [`load`] always returns version [`FORMAT_VERSION`],
/// so a version 1 file is written as the current version on its next save.
///
/// # Errors
/// [`Error::Io`] when any write, sync or rename fails. Any temporary file is removed and
/// the existing file stays intact.
pub(crate) fn save(path: &Path, calendar: &TrainingCalendar) -> Result<()> {
    let bytes = serde_json::to_vec_pretty(calendar)?;
    let folder = parent_folder(path)?;
    fs::create_dir_all(folder)?;
    let tmp = path.with_file_name(format!(
        "training-calendar.{}.{}.tmp",
        std::process::id(),
        Uuid::new_v4().hyphenated(),
    ));
    let write_and_rename = || -> std::io::Result<()> {
        let mut out = File::create(&tmp)?;
        out.write_all(&bytes)?;
        out.sync_all()?;
        drop(out);
        fs::rename(&tmp, path)?;
        Ok(())
    };
    if let Err(err) = write_and_rename() {
        let _ = fs::remove_file(&tmp);
        return Err(err.into());
    }
    File::open(folder)?.sync_all()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::os::unix::fs::PermissionsExt;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, mpsc};
    use std::thread;
    use std::time::Duration;

    use serde_json::json;
    use tempfile::TempDir;

    use super::*;
    use crate::calendar::{
        CalendarEntry, SavedWorkoutBlock, SavedWorkoutDuration, SavedWorkoutStep,
        SavedWorkoutStepType, SavedWorkoutTarget, SavedWorkoutTemplate,
    };

    fn temp_file() -> (TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("profile").join("training-calendar.json");
        (dir, path)
    }

    fn tmp_files(path: &Path) -> Vec<String> {
        let Some(folder) = path.parent() else {
            return Vec::new();
        };
        if !folder.exists() {
            return Vec::new();
        }
        fs::read_dir(folder)
            .unwrap()
            .filter_map(|entry| {
                let name = entry.unwrap().file_name().to_string_lossy().into_owned();
                name.ends_with(".tmp").then_some(name)
            })
            .collect()
    }

    struct RestoreDirMode {
        folder: PathBuf,
        mode: u32,
    }

    impl Drop for RestoreDirMode {
        fn drop(&mut self) {
            let _ = fs::set_permissions(&self.folder, fs::Permissions::from_mode(self.mode));
        }
    }

    fn write(path: &Path, text: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    fn step(
        step_type: SavedWorkoutStepType,
        duration: SavedWorkoutDuration,
        target: SavedWorkoutTarget,
    ) -> SavedWorkoutStep {
        SavedWorkoutStep {
            step_type,
            notes: String::new(),
            duration,
            target,
        }
    }

    fn entry() -> CalendarEntry {
        CalendarEntry {
            id: "ent-1".into(),
            template_id: "tpl-1".into(),
            date: "2026-12-07".into(),
        }
    }

    fn sample() -> TrainingCalendar {
        TrainingCalendar {
            version: FORMAT_VERSION,
            templates: vec![SavedWorkoutTemplate {
                id: "tpl-1".into(),
                name: "Easy 5k".into(),
                sport: "running".into(),
                notes: "Keep it easy".into(),
                blocks: vec![SavedWorkoutBlock::Step(SavedWorkoutStep {
                    step_type: SavedWorkoutStepType::Active,
                    notes: "Relax".into(),
                    duration: SavedWorkoutDuration::Distance { metres: 5000 },
                    target: SavedWorkoutTarget::Cadence {
                        low: 170,
                        high: 180,
                    },
                })],
                serial_number: 42,
                time_created: 1_000_000,
                updated_at: 1_700_000_000,
            }],
            entries: vec![entry()],
        }
    }

    /// A synthetic version 1 file: warm-up, 4 x (400 m work, 90 s rest), cool-down.
    fn v1_text() -> String {
        json!({
            "version": 1,
            "templates": [{
                "id": "tpl-1",
                "name": "4x400",
                "sport": "running",
                "blocks": [
                    {
                        "kind": "step",
                        "label": "Warm up",
                        "intensity": "warmup",
                        "duration": { "kind": "time", "seconds": 600 },
                        "target": { "kind": "open" }
                    },
                    {
                        "kind": "repeat",
                        "repeatCount": 4,
                        "work": {
                            "duration": { "kind": "distance", "metres": 400 },
                            "target": {
                                "kind": "pace",
                                "fastSecondsPerKm": 240,
                                "slowSecondsPerKm": 255
                            }
                        },
                        "rest": {
                            "duration": { "kind": "time", "seconds": 90 },
                            "target": { "kind": "open" }
                        }
                    },
                    {
                        "kind": "step",
                        "label": "Cool down",
                        "intensity": "cooldown",
                        "duration": { "kind": "open" },
                        "target": { "kind": "heart_rate", "lowBpm": 100, "highBpm": 130 }
                    }
                ],
                "serialNumber": 123_456_789,
                "timeCreated": 1_100_000_000,
                "updatedAt": 1_731_000_000
            }],
            "entries": [{ "id": "ent-1", "templateId": "tpl-1", "date": "2026-12-07" }]
        })
        .to_string()
    }

    fn v1_upgraded() -> TrainingCalendar {
        TrainingCalendar {
            version: FORMAT_VERSION,
            templates: vec![SavedWorkoutTemplate {
                id: "tpl-1".into(),
                name: "4x400".into(),
                sport: "running".into(),
                notes: String::new(),
                blocks: vec![
                    SavedWorkoutBlock::Step(step(
                        SavedWorkoutStepType::Warmup,
                        SavedWorkoutDuration::Time { seconds: 600 },
                        SavedWorkoutTarget::Open,
                    )),
                    SavedWorkoutBlock::Repeat {
                        repeat_count: 4,
                        steps: vec![
                            step(
                                SavedWorkoutStepType::Active,
                                SavedWorkoutDuration::Distance { metres: 400 },
                                SavedWorkoutTarget::Pace {
                                    fast_seconds_per_km: 240,
                                    slow_seconds_per_km: 255,
                                },
                            ),
                            step(
                                SavedWorkoutStepType::Rest,
                                SavedWorkoutDuration::Time { seconds: 90 },
                                SavedWorkoutTarget::Open,
                            ),
                        ],
                    },
                    SavedWorkoutBlock::Step(step(
                        SavedWorkoutStepType::Cooldown,
                        SavedWorkoutDuration::Open,
                        SavedWorkoutTarget::HeartRate {
                            low_bpm: 100,
                            high_bpm: 130,
                        },
                    )),
                ],
                serial_number: 123_456_789,
                time_created: 1_100_000_000,
                updated_at: 1_731_000_000,
            }],
            entries: vec![entry()],
        }
    }

    #[test]
    fn missing_file_loads_as_empty_current_calendar() {
        let (_dir, path) = temp_file();
        let empty = load(&path).unwrap();
        assert_eq!(empty, TrainingCalendar::default());
        assert_eq!(empty.version, 2);
        assert!(!path.exists());
    }

    #[test]
    fn save_then_load_round_trips_and_leaves_no_tmp() {
        let (_dir, path) = temp_file();
        let cal = sample();
        save(&path, &cal).unwrap();
        assert!(tmp_files(&path).is_empty());
        assert_eq!(load(&path).unwrap(), cal);
        let on_disk: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(on_disk["version"], 2);
    }

    #[test]
    fn version_1_file_upgrades_in_memory_without_writing() {
        let (_dir, path) = temp_file();
        let text = v1_text();
        write(&path, &text);
        assert_eq!(load(&path).unwrap(), v1_upgraded());
        assert_eq!(fs::read_to_string(&path).unwrap(), text);
        assert!(tmp_files(&path).is_empty());
    }

    #[test]
    fn version_1_file_is_written_as_version_2_on_the_next_save() {
        let (_dir, path) = temp_file();
        write(&path, &v1_text());
        let loaded = load(&path).unwrap();
        save(&path, &loaded).unwrap();
        let on_disk: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(on_disk["version"], 2);
        assert_eq!(on_disk["templates"][0]["notes"], "");
        assert_eq!(
            on_disk["templates"][0]["blocks"][1]["steps"][1]["stepType"],
            "rest"
        );
        assert_eq!(load(&path).unwrap(), v1_upgraded());
    }

    #[test]
    fn version_2_file_without_template_notes_loads_with_empty_notes() {
        let (_dir, path) = temp_file();
        write(
            &path,
            r#"{"version":2,"templates":[{"id":"t","name":"Run","sport":"running","blocks":[],"serialNumber":1,"timeCreated":1,"updatedAt":1}],"entries":[]}"#,
        );
        assert_eq!(load(&path).unwrap().templates[0].notes, "");
    }

    #[test]
    fn corrupt_json_and_newer_versions_are_refused_and_left_alone() {
        let (_dir, path) = temp_file();
        for text in [
            "{not json",
            "[]",
            r#"{"version":1}"#,
            r#"{"version":2}"#,
            "",
        ] {
            write(&path, text);
            assert!(matches!(load(&path), Err(Error::Json(_))), "{text:?}");
        }
        // A version 2 template in a version 1 file is not a version 1 template.
        let mut mixed: serde_json::Value = serde_json::to_value(sample()).unwrap();
        mixed["version"] = json!(1);
        write(&path, &mixed.to_string());
        assert!(matches!(load(&path), Err(Error::Json(_))));

        for text in [
            r#"{"version":3,"templates":[],"entries":[]}"#,
            r#"{"version":99}"#,
        ] {
            write(&path, text);
            assert!(
                matches!(load(&path), Err(Error::InvalidInput(m)) if m.contains("newer")),
                "{text}"
            );
            assert_eq!(fs::read_to_string(&path).unwrap(), text);
        }
    }

    #[test]
    fn unreadable_file_is_an_io_error_not_an_empty_calendar() {
        let (_dir, path) = temp_file();
        fs::create_dir_all(&path).unwrap();
        assert!(matches!(load(&path), Err(Error::Io(_))));
    }

    #[test]
    fn failed_save_keeps_the_previous_file_and_cleans_up_tmp() {
        let (_dir, path) = temp_file();
        let cal = sample();
        save(&path, &cal).unwrap();

        let folder = path.parent().unwrap().to_path_buf();
        let orig_mode = fs::metadata(&folder).unwrap().permissions().mode();
        let guard = RestoreDirMode {
            folder: folder.clone(),
            mode: orig_mode,
        };
        fs::set_permissions(&folder, fs::Permissions::from_mode(0o555)).unwrap();
        assert!(matches!(
            save(&path, &TrainingCalendar::default()),
            Err(Error::Io(_))
        ));
        drop(guard);
        assert!(tmp_files(&path).is_empty());
        assert_eq!(load(&path).unwrap(), cal);

        // When rename fails after the unique .tmp file is created, the .tmp file is removed.
        let (_dir2, target_dir) = temp_file();
        fs::create_dir_all(&target_dir).unwrap();
        assert!(matches!(
            save(&target_dir, &TrainingCalendar::default()),
            Err(Error::Io(_))
        ));
        assert!(tmp_files(&target_dir).is_empty());
    }

    #[test]
    fn with_lock_serialises_concurrent_callers() {
        let (_dir, path) = temp_file();
        let (entered_tx, entered_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let second_entered = Arc::new(AtomicBool::new(false));

        let p1 = path.clone();
        let t1 = thread::spawn(move || {
            with_lock(&p1, || {
                entered_tx.send(()).unwrap();
                release_rx.recv().unwrap();
                Ok(42usize)
            })
        });

        entered_rx.recv().unwrap();

        let p2 = path.clone();
        let flag = Arc::clone(&second_entered);
        let t2 = thread::spawn(move || {
            with_lock(&p2, || {
                flag.store(true, Ordering::SeqCst);
                Ok(())
            })
        });

        thread::sleep(Duration::from_millis(50));
        assert!(!second_entered.load(Ordering::SeqCst));

        release_tx.send(()).unwrap();
        assert_eq!(t1.join().unwrap().unwrap(), 42);
        t2.join().unwrap().unwrap();
        assert!(second_entered.load(Ordering::SeqCst));
        assert!(path.with_file_name("training-calendar.lock").exists());
    }

    #[test]
    fn with_lock_rejects_path_without_parent_and_propagates_errors() {
        assert!(matches!(
            with_lock(Path::new(""), || Ok(())),
            Err(Error::Io(_))
        ));
        assert!(matches!(
            save(Path::new(""), &TrainingCalendar::default()),
            Err(Error::Io(_))
        ));

        let (_dir, path) = temp_file();
        let err: Result<()> = with_lock(&path, || Err(Error::InvalidInput("boom".into())));
        assert!(matches!(err, Err(Error::InvalidInput(m)) if m == "boom"));
        assert_eq!(with_lock(&path, || Ok(7usize)).unwrap(), 7);
    }
}
