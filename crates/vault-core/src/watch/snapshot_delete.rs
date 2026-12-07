//! Deleting saved watch backup snapshots (moves snapshot folder to macOS Bin).

use std::path::Path;

use crate::{Error, Result};

/// Moves `snapshot_dir` to the macOS Bin after verifying it is a watch snapshot folder.
///
/// # Errors
/// [`Error::NotFound`] when `snapshot_dir` is missing or lacks `snapshot.json`;
/// [`Error::Io`] when macOS refuses to move the folder to the Bin.
pub fn delete_snapshot(snapshot_dir: &Path) -> Result<()> {
    delete_snapshot_with(snapshot_dir, move_snapshot_to_bin)
}

/// Removes `snapshot_dir` using `remover` after verifying it holds `snapshot.json`.
///
/// # Errors
/// [`Error::NotFound`] when `snapshot_dir` is missing or is not a snapshot folder;
/// any error returned by `remover`.
pub fn delete_snapshot_with(
    snapshot_dir: &Path,
    remover: impl FnOnce(&Path) -> Result<()>,
) -> Result<()> {
    if !snapshot_dir.is_dir() || !snapshot_dir.join("snapshot.json").is_file() {
        return Err(Error::NotFound(
            "Selected watch snapshot could not be found.".into(),
        ));
    }
    remover(snapshot_dir)
}

fn move_snapshot_to_bin(folder: &Path) -> Result<()> {
    trash::delete(folder).map_err(|_| {
        Error::Io(std::io::Error::other(
            "The watch backup could not be moved to the Bin.",
        ))
    })
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    #[test]
    fn delete_snapshot_refuses_missing_or_non_snapshot_folder() {
        let dir = tempfile::tempdir().unwrap();
        let missing = dir.path().join("no-such-snapshot");
        assert!(matches!(
            delete_snapshot_with(&missing, |_| panic!("must not remove missing folder")),
            Err(Error::NotFound(_))
        ));

        let plain = dir.path().join("not-a-snapshot");
        fs::create_dir(&plain).unwrap();
        assert!(matches!(
            delete_snapshot_with(&plain, |_| panic!("must not remove non-snapshot folder")),
            Err(Error::NotFound(_))
        ));
    }

    #[test]
    fn delete_snapshot_removes_verified_snapshot_folder() {
        let dir = tempfile::tempdir().unwrap();
        let snap = dir.path().join("2026-12-06T161602");
        fs::create_dir(&snap).unwrap();
        fs::write(snap.join("snapshot.json"), b"{}").unwrap();

        delete_snapshot_with(&snap, |path| {
            fs::remove_dir_all(path)?;
            Ok(())
        })
        .unwrap();

        assert!(!snap.exists());
    }

    #[test]
    fn move_snapshot_to_bin_reports_failure_without_path() {
        let dir = tempfile::tempdir().unwrap();
        let missing = dir.path().join("secret-unit-snap");
        let err = move_snapshot_to_bin(&missing).unwrap_err();
        assert!(matches!(err, Error::Io(_)));
        assert!(err.to_string().contains("could not be moved to the Bin"));
        assert!(!err.to_string().contains("secret-unit-snap"));
    }
}
