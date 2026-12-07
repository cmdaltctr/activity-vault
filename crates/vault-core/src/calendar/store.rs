//! Atomic load and save of `training-calendar.json` (design D1).

use std::fs::{self, File};
use std::io::{ErrorKind, Write};
use std::path::Path;

use serde::Deserialize;

use super::model::{FORMAT_VERSION, TrainingCalendar};
use crate::{Error, Result};

/// Read only the format version first so files from a newer app give a clear message.
#[derive(Deserialize)]
struct VersionOnly {
    version: u32,
}

/// Loads `training-calendar.json`. A missing file returns an empty version-1 calendar.
///
/// # Errors
/// [`Error::Json`] when the file is corrupt (it is never overwritten silently);
/// [`Error::InvalidInput`] when the format version is unsupported;
/// [`Error::Io`] when the file cannot be read.
pub(crate) fn load(path: &Path) -> Result<TrainingCalendar> {
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(TrainingCalendar::default()),
        Err(err) => return Err(err.into()),
    };
    let VersionOnly { version } = serde_json::from_slice(&bytes)?;
    if version != FORMAT_VERSION {
        return Err(Error::InvalidInput(
            "The training calendar was saved by a newer version of Activity Vault. \
             Update Activity Vault to open it."
                .into(),
        ));
    }
    let calendar: TrainingCalendar = serde_json::from_slice(&bytes)?;
    Ok(calendar)
}

/// Writes `training-calendar.json` atomically: sibling `.tmp`, `sync_all()`, rename,
/// then fsync the parent folder.
///
/// # Errors
/// [`Error::Io`] when any write, sync or rename fails. The existing file stays intact.
pub(crate) fn save(path: &Path, calendar: &TrainingCalendar) -> Result<()> {
    let bytes = serde_json::to_vec_pretty(calendar)?;
    let folder = path.parent().ok_or_else(|| {
        Error::Io(std::io::Error::other(
            "training-calendar.json has no folder.",
        ))
    })?;
    fs::create_dir_all(folder)?;
    let tmp = path.with_file_name("training-calendar.json.tmp");
    let mut out = File::create(&tmp)?;
    out.write_all(&bytes)?;
    out.sync_all()?;
    drop(out);
    fs::rename(&tmp, path)?;
    File::open(folder)?.sync_all()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use tempfile::TempDir;

    use super::*;
    use crate::calendar::{
        CalendarEntry, SavedWorkoutBlock, SavedWorkoutDuration, SavedWorkoutIntensity,
        SavedWorkoutTarget, SavedWorkoutTemplate,
    };

    fn temp_file() -> (TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("profile").join("training-calendar.json");
        (dir, path)
    }

    fn sample() -> TrainingCalendar {
        TrainingCalendar {
            version: FORMAT_VERSION,
            templates: vec![SavedWorkoutTemplate {
                id: "tpl-1".into(),
                name: "Easy 5k".into(),
                sport: "running".into(),
                blocks: vec![SavedWorkoutBlock::Step {
                    label: "Run".into(),
                    intensity: SavedWorkoutIntensity::Active,
                    duration: SavedWorkoutDuration::Distance { metres: 5000 },
                    target: SavedWorkoutTarget::Open,
                }],
                serial_number: 42,
                time_created: 1_000_000,
                updated_at: 1_700_000_000,
            }],
            entries: vec![CalendarEntry {
                id: "ent-1".into(),
                template_id: "tpl-1".into(),
                date: "2026-12-07".into(),
            }],
        }
    }

    #[test]
    fn missing_file_loads_as_empty_v1_calendar() {
        let (_dir, path) = temp_file();
        assert_eq!(load(&path).unwrap(), TrainingCalendar::default());
    }

    #[test]
    fn save_then_load_round_trips_and_leaves_no_tmp() {
        let (_dir, path) = temp_file();
        let cal = sample();
        save(&path, &cal).unwrap();
        assert!(!path.with_file_name("training-calendar.json.tmp").exists());
        assert_eq!(load(&path).unwrap(), cal);
    }

    #[test]
    fn corrupt_json_and_unknown_version_are_refused() {
        let (_dir, path) = temp_file();
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        for text in ["{not json", "[]", r#"{"version":1}"#, ""] {
            fs::write(&path, text).unwrap();
            assert!(matches!(load(&path), Err(Error::Json(_))), "{text:?}");
        }
        fs::write(&path, r#"{"version":2,"templates":[],"entries":[]}"#).unwrap();
        assert!(matches!(load(&path), Err(Error::InvalidInput(m)) if m.contains("newer")));
    }

    #[test]
    fn unreadable_file_is_an_io_error_not_an_empty_calendar() {
        let (_dir, path) = temp_file();
        fs::create_dir_all(&path).unwrap();
        assert!(matches!(load(&path), Err(Error::Io(_))));
    }

    #[test]
    fn failed_save_keeps_the_previous_file() {
        let (_dir, path) = temp_file();
        let cal = sample();
        save(&path, &cal).unwrap();
        fs::create_dir(path.with_file_name("training-calendar.json.tmp")).unwrap();
        assert!(matches!(
            save(&path, &TrainingCalendar::default()),
            Err(Error::Io(_))
        ));
        assert_eq!(load(&path).unwrap(), cal);
    }
}
