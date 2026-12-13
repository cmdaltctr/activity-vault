//! Atomic load and save of `profiles.json`.

use std::fs::{self, File};
use std::io::{ErrorKind, Write};
use std::path::Path;

use serde::Deserialize;

use super::model::{FORMAT_VERSION, Profile, ProfilesFile};
use crate::{Error, Result};

/// Only the version field, read first so a file from a newer app gives a clear message
/// even when the rest of its shape has changed.
#[derive(Deserialize)]
struct VersionOnly {
    version: u32,
}

/// The oldest `profiles.json` version this app still reads. Version 1 has no delete or watch
/// owner history; it loads with empty history.
const OLDEST_VERSION: u32 = 1;

/// Reads the profiles. A missing file means no profiles yet.
///
/// # Errors
/// As [`load_file`].
pub(crate) fn load(path: &Path) -> Result<Vec<Profile>> {
    Ok(load_file(path)?.profiles)
}

/// Reads the whole file: the profiles and the delete and watch owner history (ADR-026).
/// A missing file is an empty one. The result always has version [`FORMAT_VERSION`].
///
/// # Errors
/// [`crate::Error::Json`] when the file is damaged (it is never replaced silently);
/// [`crate::Error::InvalidInput`] when a newer app wrote it; [`crate::Error::Io`] when
/// it cannot be read.
pub(crate) fn load_file(path: &Path) -> Result<ProfilesFile> {
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(ProfilesFile::empty()),
        Err(err) => return Err(err.into()),
    };
    let VersionOnly { version } = serde_json::from_slice(&bytes)?;
    if !(OLDEST_VERSION..=FORMAT_VERSION).contains(&version) {
        return Err(Error::InvalidInput(
            "The profile list was saved by a newer version of Activity Vault. \
             Update Activity Vault to open it."
                .into(),
        ));
    }
    let mut file: ProfilesFile = serde_json::from_slice(&bytes)?;
    file.version = FORMAT_VERSION;
    Ok(file)
}

/// Writes the whole file atomically as version [`FORMAT_VERSION`]: `profiles.json.tmp`,
/// fsync, rename, fsync the folder. Creates the folder when it is missing.
///
/// # Errors
/// [`crate::Error::Io`] when a write, sync or rename fails. The old file is then unchanged.
pub(crate) fn save_file(path: &Path, file: &ProfilesFile) -> Result<()> {
    let bytes = serde_json::to_vec_pretty(&ProfilesFile {
        version: FORMAT_VERSION,
        ..file.clone()
    })?;
    let folder = path
        .parent()
        .ok_or_else(|| Error::Io(std::io::Error::other("profiles.json has no folder.")))?;
    fs::create_dir_all(folder)?;
    let tmp = path.with_file_name("profiles.json.tmp");
    let mut out = File::create(&tmp)?;
    out.write_all(&bytes)?;
    out.sync_all()?;
    drop(out);
    fs::rename(&tmp, path)?;
    // Makes the rename itself durable.
    File::open(folder)?.sync_all()?;
    Ok(())
}

/// Saves a file with these profiles and no history. Tests use it to seed `profiles.json`.
#[cfg(test)]
pub(crate) fn save(path: &Path, profiles: &[Profile]) -> Result<()> {
    save_file(
        path,
        &ProfilesFile {
            profiles: profiles.to_vec(),
            ..ProfilesFile::empty()
        },
    )
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::PathBuf;

    use tempfile::TempDir;
    use uuid::Uuid;

    use super::*;
    use crate::Error;
    use crate::domain::AgentAccess;
    use crate::profiles::Watch;
    use crate::profiles::model::{DeletedProfile, WatchOwner};

    /// A temporary folder and a `profiles.json` path in a data folder that does not exist yet.
    fn temp_file() -> (TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("data").join("profiles.json");
        (dir, path)
    }

    fn sample() -> Vec<Profile> {
        vec![Profile {
            id: Uuid::new_v4(),
            name: "Alex".into(),
            colour: "teal".into(),
            time_zone: "Europe/London".into(),
            agent_access: AgentAccess::Stats,
            agent_write_workouts: false,
            agent_write_routes: false,
            sex: None,
            birth_year: None,
            watches: vec![Watch {
                unit_id: 42,
                model: "fenix 5S".into(),
                auto_backup: false,
            }],
        }]
    }

    #[test]
    fn missing_file_loads_as_no_profiles() {
        let (_dir, path) = temp_file();
        assert_eq!(load(&path).unwrap(), Vec::new());
    }

    #[test]
    fn save_then_load_gives_the_same_profiles_and_version() {
        let (_dir, path) = temp_file();
        let profiles = sample();
        save(&path, &profiles).unwrap();
        let value: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(value["version"], 2);
        assert_eq!(value["profiles"][0]["name"], "Alex");
        // No history yet, so no history keys.
        assert!(value.get("deletedProfiles").is_none());
        assert!(value.get("watchOwners").is_none());
        assert_eq!(load(&path).unwrap(), profiles);
    }

    #[test]
    fn version_1_file_loads_with_empty_history() {
        let (_dir, path) = temp_file();
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, r#"{"version":1,"profiles":[]}"#).unwrap();
        assert_eq!(load_file(&path).unwrap(), ProfilesFile::empty());
    }

    #[test]
    fn history_round_trips_with_camel_case_keys() {
        let (_dir, path) = temp_file();
        let id = Uuid::new_v4();
        let file = ProfilesFile {
            profiles: sample(),
            deleted_profiles: vec![DeletedProfile { id, deleted_at: 5 }],
            watch_owners: vec![WatchOwner {
                unit_id: 42,
                owner: id,
                changed_at: 7,
            }],
            ..ProfilesFile::empty()
        };
        save_file(&path, &file).unwrap();
        let value: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(value["deletedProfiles"][0]["deletedAt"], 5);
        assert_eq!(value["watchOwners"][0]["unitId"], 42);
        assert_eq!(
            value["watchOwners"][0]["owner"],
            id.hyphenated().to_string()
        );
        assert_eq!(value["watchOwners"][0]["changedAt"], 7);
        assert_eq!(load_file(&path).unwrap(), file);
    }

    #[test]
    fn save_replaces_the_old_file_and_leaves_no_tmp() {
        let (_dir, path) = temp_file();
        save(&path, &sample()).unwrap();
        save(&path, &[]).unwrap();
        assert_eq!(load(&path).unwrap(), Vec::new());
        assert!(!path.with_file_name("profiles.json.tmp").exists());
    }

    #[test]
    fn stale_tmp_from_a_crash_is_ignored_and_replaced() {
        let (_dir, path) = temp_file();
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let tmp = path.with_file_name("profiles.json.tmp");
        fs::write(&tmp, "half a file").unwrap();
        assert_eq!(load(&path).unwrap(), Vec::new());
        let profiles = sample();
        save(&path, &profiles).unwrap();
        assert!(!tmp.exists());
        assert_eq!(load(&path).unwrap(), profiles);
    }

    #[test]
    fn damaged_file_is_a_json_error() {
        let (_dir, path) = temp_file();
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        for text in ["{not json", "[]", r#"{"version":1}"#, ""] {
            fs::write(&path, text).unwrap();
            assert!(matches!(load(&path), Err(Error::Json(_))), "{text:?}");
        }
    }

    #[test]
    fn unreadable_file_is_an_error_not_an_empty_list() {
        // An empty list here would let the next save wipe every profile.
        let (_dir, path) = temp_file();
        fs::create_dir_all(&path).unwrap();
        assert!(matches!(load(&path), Err(Error::Io(_))));
    }

    #[test]
    fn file_from_a_newer_app_is_refused() {
        let (_dir, path) = temp_file();
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        for text in [
            r#"{"version":3,"profiles":"a new shape"}"#,
            r#"{"version":0,"profiles":[]}"#,
        ] {
            fs::write(&path, text).unwrap();
            assert!(matches!(load(&path), Err(Error::InvalidInput(m)) if m.contains("newer")));
        }
    }

    #[test]
    fn failed_save_keeps_the_old_file() {
        let (_dir, path) = temp_file();
        let profiles = sample();
        save(&path, &profiles).unwrap();
        // A folder where the temporary file must go makes the write fail.
        fs::create_dir(path.with_file_name("profiles.json.tmp")).unwrap();
        assert!(matches!(save(&path, &[]), Err(Error::Io(_))));
        assert_eq!(load(&path).unwrap(), profiles);
    }
}
