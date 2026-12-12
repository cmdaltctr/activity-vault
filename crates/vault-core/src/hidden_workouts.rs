//! Imported Garmin Connect workouts the owner deleted from the Workouts page (ADR-021).
//!
//! The rows come from archived Garmin Connect JSON, which is never changed (AGENTS.md
//! section 2). A rebuild or a second import of the same export would write the rows again,
//! so "delete" records the workout keys in `<profile>/hidden-imported-workouts.json`,
//! outside `activities.db`, and the workout list leaves them out.

use std::collections::BTreeSet;
use std::fs;
use std::io::ErrorKind;
use std::path::Path;

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::maps::storage::write_atomic;
use crate::paths::VaultPaths;
use crate::{Error, Result};

/// The format version this app writes.
pub const FORMAT_VERSION: u32 = 1;

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HiddenFile {
    version: u32,
    workout_keys: BTreeSet<String>,
}

/// The keys of the profile's deleted imported workouts. Empty when none were deleted.
///
/// # Errors
/// [`Error::Json`] when the file is corrupt; [`Error::InvalidInput`] when a newer app
/// wrote it; [`Error::Io`] when it cannot be read.
pub fn load_hidden_workouts(paths: &VaultPaths, profile_id: Uuid) -> Result<BTreeSet<String>> {
    Ok(load(&paths.hidden_workouts_file(profile_id))?.workout_keys)
}

/// Adds `keys` to the profile's deleted imported workouts. Keys already listed are kept
/// once, so the same delete twice changes nothing. Returns every deleted key.
///
/// # Errors
/// [`Error::InvalidInput`] when `keys` is empty or holds an empty key; the errors of
/// [`load_hidden_workouts`] (a corrupt file is never overwritten); [`Error::Io`] when the
/// write fails (the old file stays intact).
pub fn hide_workouts(
    paths: &VaultPaths,
    profile_id: Uuid,
    keys: &[String],
) -> Result<BTreeSet<String>> {
    if keys.is_empty() {
        return Err(Error::InvalidInput("Choose at least one workout.".into()));
    }
    if keys.iter().any(|k| k.trim().is_empty()) {
        return Err(Error::InvalidInput(
            "One of the chosen workouts has no ID.".into(),
        ));
    }
    let path = paths.hidden_workouts_file(profile_id);
    let mut file = load(&path)?;
    let before = file.workout_keys.len();
    file.workout_keys.extend(keys.iter().cloned());
    if file.workout_keys.len() != before {
        file.version = FORMAT_VERSION;
        write_atomic(&path, &serde_json::to_vec_pretty(&file)?)?;
    }
    Ok(file.workout_keys)
}

fn load(path: &Path) -> Result<HiddenFile> {
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(err) if err.kind() == ErrorKind::NotFound => {
            return Ok(HiddenFile {
                version: FORMAT_VERSION,
                workout_keys: BTreeSet::new(),
            });
        }
        Err(err) => return Err(err.into()),
    };
    let file: HiddenFile = serde_json::from_slice(&bytes)?;
    if file.version > FORMAT_VERSION {
        return Err(Error::InvalidInput(
            "The list of deleted workouts was saved by a newer version of Activity Vault. \
             Update Activity Vault to open it."
                .into(),
        ));
    }
    Ok(file)
}

#[cfg(test)]
mod tests {
    use tempfile::TempDir;

    use super::*;

    fn setup() -> (TempDir, VaultPaths, Uuid) {
        let dir = TempDir::new().unwrap();
        let paths = VaultPaths::new(dir.path());
        (dir, paths, Uuid::new_v4())
    }

    fn keys(list: &[&str]) -> Vec<String> {
        list.iter().map(|k| (*k).to_owned()).collect()
    }

    #[test]
    fn a_profile_with_no_file_has_no_deleted_workouts() {
        let (_dir, paths, id) = setup();
        assert!(load_hidden_workouts(&paths, id).unwrap().is_empty());
        assert!(!paths.hidden_workouts_file(id).exists());
    }

    #[test]
    fn deleted_keys_are_saved_and_merged_once() {
        let (_dir, paths, id) = setup();
        hide_workouts(&paths, id, &keys(&["4000001", "4000002"])).unwrap();
        let all = hide_workouts(&paths, id, &keys(&["4000002", "4000003"])).unwrap();
        let expected: BTreeSet<String> = keys(&["4000001", "4000002", "4000003"])
            .into_iter()
            .collect();
        assert_eq!(all, expected);
        assert_eq!(load_hidden_workouts(&paths, id).unwrap(), expected);
    }

    #[test]
    fn deleting_the_same_keys_again_does_not_rewrite_the_file() {
        let (_dir, paths, id) = setup();
        hide_workouts(&paths, id, &keys(&["4000001"])).unwrap();
        let path = paths.hidden_workouts_file(id);
        fs::write(
            &path,
            r#"{ "version": 1, "workoutKeys": ["4000001"], "note": "kept" }"#,
        )
        .unwrap();
        hide_workouts(&paths, id, &keys(&["4000001"])).unwrap();
        assert!(fs::read_to_string(&path).unwrap().contains("kept"));
    }

    #[test]
    fn empty_input_and_empty_keys_are_refused() {
        let (_dir, paths, id) = setup();
        assert_eq!(
            hide_workouts(&paths, id, &[]).unwrap_err().kind(),
            "invalid_input"
        );
        let err = hide_workouts(&paths, id, &keys(&["4000001", " "])).unwrap_err();
        assert_eq!(err.kind(), "invalid_input");
        assert!(!paths.hidden_workouts_file(id).exists());
    }

    #[test]
    fn a_corrupt_file_is_reported_and_never_overwritten() {
        let (_dir, paths, id) = setup();
        let path = paths.hidden_workouts_file(id);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, "not json").unwrap();
        assert_eq!(load_hidden_workouts(&paths, id).unwrap_err().kind(), "json");
        let err = hide_workouts(&paths, id, &keys(&["4000001"])).unwrap_err();
        assert_eq!(err.kind(), "json");
        assert_eq!(fs::read_to_string(&path).unwrap(), "not json");
    }

    #[test]
    fn a_file_that_cannot_be_read_is_an_error_not_an_empty_list() {
        let (_dir, paths, id) = setup();
        fs::create_dir_all(paths.hidden_workouts_file(id)).unwrap();
        assert_eq!(load_hidden_workouts(&paths, id).unwrap_err().kind(), "io");
    }

    #[test]
    fn a_file_from_a_newer_app_is_refused() {
        let (_dir, paths, id) = setup();
        let path = paths.hidden_workouts_file(id);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, r#"{ "version": 2, "workoutKeys": [] }"#).unwrap();
        let err = load_hidden_workouts(&paths, id).unwrap_err();
        assert_eq!(err.kind(), "invalid_input");
    }

    #[test]
    fn profiles_keep_their_own_deleted_workouts() {
        let (_dir, paths, a) = setup();
        let b = Uuid::new_v4();
        hide_workouts(&paths, a, &keys(&["4000001"])).unwrap();
        assert!(load_hidden_workouts(&paths, b).unwrap().is_empty());
    }
}
