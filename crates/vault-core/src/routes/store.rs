//! Atomic load and save of `routes.json` (design D2).
//!
//! Locking and atomic writes come from the shared [`crate::storage`] helpers: sibling
//! `routes.lock` and unique `routes.<pid>.<uuid>.tmp` files.

use std::path::Path;

use serde::Deserialize;

use super::model::{FORMAT_VERSION, RoutesFile};
use crate::storage::{read_optional, with_file_lock, write_json_atomic};
use crate::{Error, Result};

/// Read only the format version first so files from a newer app give a clear message.
#[derive(Deserialize)]
struct VersionOnly {
    version: u32,
}

/// Loads `routes.json`. A missing file returns an empty file. This read takes no lock:
/// writes replace the file by atomic rename, so a reader always sees a whole file.
///
/// # Errors
/// [`Error::Json`] when the file is corrupt (it is never overwritten);
/// [`Error::InvalidInput`] when the format version is not [`FORMAT_VERSION`];
/// [`Error::Io`] when the file cannot be read.
pub(crate) fn load(path: &Path) -> Result<RoutesFile> {
    let Some(bytes) = read_optional(path)? else {
        return Ok(RoutesFile::default());
    };
    let VersionOnly { version } = serde_json::from_slice(&bytes)?;
    if version > FORMAT_VERSION {
        return Err(Error::InvalidInput(
            "The saved routes were written by a newer version of Activity Vault. \
             Update Activity Vault to open them."
                .into(),
        ));
    }
    if version < FORMAT_VERSION {
        return Err(Error::InvalidInput(
            "The saved routes file has an unknown format, so it was not opened.".into(),
        ));
    }
    Ok(serde_json::from_slice(&bytes)?)
}

/// Serialises route mutations across processes with an exclusive lock on `routes.lock`.
///
/// # Errors
/// [`Error::Io`] when the lock cannot be taken, or any error returned by `f`.
pub(crate) fn with_lock<T>(path: &Path, f: impl FnOnce() -> Result<T>) -> Result<T> {
    with_file_lock(path, "routes.lock", f)
}

/// Writes `routes.json` atomically.
///
/// # Errors
/// [`Error::Io`] when any write, sync or rename fails; the old file stays intact.
pub(crate) fn save(path: &Path, file: &RoutesFile) -> Result<()> {
    write_json_atomic(path, "routes", file)
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::PathBuf;

    use tempfile::TempDir;

    use super::*;

    fn temp_file() -> (TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("profile").join("routes.json");
        (dir, path)
    }

    fn write(path: &Path, text: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    #[test]
    fn missing_file_loads_empty_and_save_round_trips() {
        let (_dir, path) = temp_file();
        assert_eq!(load(&path).unwrap(), RoutesFile::default());
        assert!(!path.exists());
        let file = RoutesFile {
            version: FORMAT_VERSION,
            routes: vec![crate::routes::model::tests::route()],
        };
        with_lock(&path, || save(&path, &file)).unwrap();
        assert_eq!(load(&path).unwrap(), file);
        assert!(path.with_file_name("routes.lock").exists());
        let names: Vec<String> = fs::read_dir(path.parent().unwrap())
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|n| n.ends_with(".tmp"))
            .collect();
        assert!(names.is_empty());
    }

    #[test]
    fn corrupt_newer_and_unknown_versions_are_refused_and_left_alone() {
        let (_dir, path) = temp_file();
        for text in ["{not json", "[]", "", r#"{"version":1}"#] {
            write(&path, text);
            assert!(matches!(load(&path), Err(Error::Json(_))), "{text:?}");
            assert_eq!(fs::read_to_string(&path).unwrap(), text);
        }
        for (text, word) in [
            (r#"{"version":2,"routes":[]}"#, "newer"),
            (r#"{"version":0,"routes":[]}"#, "unknown format"),
        ] {
            write(&path, text);
            assert!(
                matches!(load(&path), Err(Error::InvalidInput(m)) if m.contains(word)),
                "{text}"
            );
            assert_eq!(fs::read_to_string(&path).unwrap(), text);
        }
        write(&path, r#"{"version":1,"routes":[]}"#);
        assert!(load(&path).unwrap().routes.is_empty());
    }
}
