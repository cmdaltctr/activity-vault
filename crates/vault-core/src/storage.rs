//! Shared cross-process locked, atomic JSON file storage (design D2 of saved routes).
//!
//! `training-calendar.json` and `routes.json` both live in a profile folder and are
//! written by the GUI and by `--mcp` processes. Both use these two helpers:
//!
//! - [`with_file_lock`] serialises read-modify-write cycles with an exclusive advisory
//!   `flock` on a sibling lock file.
//! - [`write_json_atomic`] writes a unique sibling `.tmp` file, syncs it, renames it over
//!   the target and syncs the folder, so readers never see a half-written file.

use std::fs::{self, File, OpenOptions};
use std::io::{ErrorKind, Write};
use std::path::Path;

use rustix::fs::{FlockOperation, flock};
use rustix::io::Errno;
use serde::Serialize;
use uuid::Uuid;

use crate::{Error, Result};

fn parent_folder(path: &Path) -> Result<&Path> {
    path.parent()
        .filter(|folder| !folder.as_os_str().is_empty())
        .ok_or_else(|| Error::Io(std::io::Error::other("The data file has no folder.")))
}

/// Reads `path`, returning `None` when the file does not exist yet.
///
/// # Errors
/// [`Error::Io`] when the file exists but cannot be read.
pub(crate) fn read_optional(path: &Path) -> Result<Option<Vec<u8>>> {
    match fs::read(path) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(err) if err.kind() == ErrorKind::NotFound => Ok(None),
        Err(err) => Err(err.into()),
    }
}

/// Runs `f` while holding an exclusive advisory lock on the sibling file `lock_name`
/// next to `path`. Creates the folder and the lock file when missing.
///
/// # Errors
/// [`Error::Io`] when creating the folder, opening the lock file or acquiring the lock
/// fails, or any error returned by `f`.
pub(crate) fn with_file_lock<T>(
    path: &Path,
    lock_name: &str,
    f: impl FnOnce() -> Result<T>,
) -> Result<T> {
    let folder = parent_folder(path)?;
    fs::create_dir_all(folder)?;
    let lock_file = OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(folder.join(lock_name))?;
    loop {
        match flock(&lock_file, FlockOperation::LockExclusive) {
            Ok(()) => break,
            Err(Errno::INTR) => {}
            Err(err) => return Err(Error::Io(std::io::Error::from(err))),
        }
    }
    let out = f();
    drop(lock_file);
    out
}

/// Writes `value` as pretty JSON to `path` atomically: a unique sibling
/// `<tmp_prefix>.<pid>.<uuid>.tmp`, `sync_all()`, rename, then fsync the parent folder.
///
/// # Errors
/// [`Error::Json`] when `value` cannot be serialised; [`Error::Io`] when any write, sync
/// or rename fails. Any temporary file is removed and the existing file stays intact.
pub(crate) fn write_json_atomic<T: Serialize>(
    path: &Path,
    tmp_prefix: &str,
    value: &T,
) -> Result<()> {
    let bytes = serde_json::to_vec_pretty(value)?;
    let folder = parent_folder(path)?;
    fs::create_dir_all(folder)?;
    let tmp = folder.join(format!(
        "{tmp_prefix}.{}.{}.tmp",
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

    fn temp_file() -> (TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("profile").join("data.json");
        (dir, path)
    }

    fn tmp_files(folder: &Path) -> Vec<String> {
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

    #[test]
    fn read_optional_returns_none_for_missing_and_errors_for_unreadable() {
        let (_dir, path) = temp_file();
        assert!(read_optional(&path).unwrap().is_none());
        fs::create_dir_all(&path).unwrap();
        assert!(matches!(read_optional(&path), Err(Error::Io(_))));
    }

    #[test]
    fn write_json_atomic_writes_pretty_json_and_leaves_no_tmp() {
        let (_dir, path) = temp_file();
        write_json_atomic(&path, "data", &json!({ "a": 1 })).unwrap();
        let text = fs::read_to_string(&path).unwrap();
        assert_eq!(text, "{\n  \"a\": 1\n}");
        assert_eq!(read_optional(&path).unwrap().unwrap(), text.as_bytes());
        assert!(tmp_files(path.parent().unwrap()).is_empty());
    }

    #[test]
    fn failed_write_keeps_the_previous_file_and_cleans_up_tmp() {
        let (_dir, path) = temp_file();
        write_json_atomic(&path, "data", &json!({ "keep": true })).unwrap();
        let before = fs::read(&path).unwrap();

        let folder = path.parent().unwrap().to_path_buf();
        let orig_mode = fs::metadata(&folder).unwrap().permissions().mode();
        let guard = RestoreDirMode {
            folder: folder.clone(),
            mode: orig_mode,
        };
        fs::set_permissions(&folder, fs::Permissions::from_mode(0o555)).unwrap();
        assert!(matches!(
            write_json_atomic(&path, "data", &json!({ "keep": false })),
            Err(Error::Io(_))
        ));
        drop(guard);
        assert!(tmp_files(&folder).is_empty());
        assert_eq!(fs::read(&path).unwrap(), before);

        // When rename fails after the unique .tmp file is created, the .tmp file is removed.
        let (_dir2, target_dir) = temp_file();
        fs::create_dir_all(&target_dir).unwrap();
        assert!(matches!(
            write_json_atomic(&target_dir, "data", &json!({})),
            Err(Error::Io(_))
        ));
        assert!(tmp_files(target_dir.parent().unwrap()).is_empty());
    }

    #[test]
    fn with_file_lock_serialises_concurrent_callers() {
        let (_dir, path) = temp_file();
        let (entered_tx, entered_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let second_entered = Arc::new(AtomicBool::new(false));

        let p1 = path.clone();
        let t1 = thread::spawn(move || {
            with_file_lock(&p1, "data.lock", || {
                entered_tx.send(()).unwrap();
                release_rx.recv().unwrap();
                Ok(42usize)
            })
        });

        entered_rx.recv().unwrap();

        let p2 = path.clone();
        let flag = Arc::clone(&second_entered);
        let t2 = thread::spawn(move || {
            with_file_lock(&p2, "data.lock", || {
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
        assert!(path.with_file_name("data.lock").exists());
    }

    #[test]
    fn helpers_reject_path_without_parent_and_propagate_errors() {
        for bare in [Path::new(""), Path::new("data.json")] {
            assert!(matches!(
                with_file_lock(bare, "data.lock", || Ok(())),
                Err(Error::Io(_))
            ));
            assert!(matches!(
                write_json_atomic(bare, "data", &json!({})),
                Err(Error::Io(_))
            ));
        }

        let (_dir, path) = temp_file();
        let err: Result<()> = with_file_lock(&path, "data.lock", || {
            Err(Error::InvalidInput("boom".into()))
        });
        assert!(matches!(err, Err(Error::InvalidInput(m)) if m == "boom"));
        assert_eq!(
            with_file_lock(&path, "data.lock", || Ok(7usize)).unwrap(),
            7
        );
    }
}
