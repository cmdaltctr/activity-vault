//! Can the app replace itself? (task 11.1, spec app-updates "App not in Applications").
//!
//! The updater moves the `.app` bundle aside and renames the new one into its folder, so
//! that folder must be writable. It is not when the app runs:
//!
//! - from the disk image (a read-only volume under `/Volumes`);
//! - under App Translocation (macOS runs a quarantined app from a random read-only path
//!   whose folders include `AppTranslocation`);
//! - from any other folder the user cannot write.
//!
//! A build that runs outside a `.app` bundle (for example `cargo run`) cannot update either.

use std::ffi::OsStr;
use std::fs::{self, OpenOptions};
use std::io::ErrorKind;
use std::path::Path;

/// True when the app at `exe` cannot replace itself. `can_write` tells whether a folder is
/// writable; the app passes [`can_write`].
pub fn cannot_self_update(exe: &Path, can_write: impl Fn(&Path) -> bool) -> bool {
    let translocated = exe
        .components()
        .any(|part| part.as_os_str() == OsStr::new("AppTranslocation"));
    let bundle = exe
        .ancestors()
        .find(|dir| dir.extension() == Some(OsStr::new("app")));
    match bundle.and_then(Path::parent) {
        Some(folder) => translocated || !can_write(folder),
        None => true,
    }
}

/// True when the app can create a file in `dir`. It creates and deletes one empty probe file.
pub fn can_write(dir: &Path) -> bool {
    let probe = dir.join(format!(
        ".activity-vault-write-check-{}",
        std::process::id()
    ));
    match OpenOptions::new().write(true).create_new(true).open(&probe) {
        Ok(_) => fs::remove_file(&probe).is_ok(),
        // A probe left by an earlier run was written, so the folder was writable.
        Err(error) if error.kind() == ErrorKind::AlreadyExists => fs::remove_file(&probe).is_ok(),
        Err(_) => false,
    }
}

#[cfg(test)]
mod tests {
    use std::os::unix::fs::PermissionsExt;
    use std::path::PathBuf;

    use super::*;

    /// A new empty folder under the system temp folder, removed on drop.
    struct TempDir(PathBuf);

    impl TempDir {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!(
                "activity-vault-location-{name}-{}",
                std::process::id()
            ));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    const INSTALLED: &str = "/Applications/Activity Vault.app/Contents/MacOS/activity-vault";

    #[test]
    fn an_app_in_a_writable_folder_can_update() {
        assert!(!cannot_self_update(Path::new(INSTALLED), |_| true));
    }

    #[test]
    fn the_folder_that_holds_the_bundle_is_the_one_checked() {
        let checked = std::cell::RefCell::new(Vec::new());
        cannot_self_update(Path::new(INSTALLED), |dir| {
            checked.borrow_mut().push(dir.to_path_buf());
            true
        });
        assert_eq!(*checked.borrow(), [PathBuf::from("/Applications")]);
    }

    #[test]
    fn an_app_in_a_read_only_folder_cannot_update() {
        assert!(cannot_self_update(Path::new(INSTALLED), |_| false));
        let dmg = "/Volumes/Activity Vault/Activity Vault.app/Contents/MacOS/activity-vault";
        assert!(cannot_self_update(Path::new(dmg), |_| false));
    }

    #[test]
    fn a_translocated_app_cannot_update_even_if_the_folder_is_writable() {
        let path = "/private/var/folders/ab/T/AppTranslocation/0F8FAD5B/d/Activity Vault.app/\
                    Contents/MacOS/activity-vault";
        assert!(cannot_self_update(Path::new(path), |_| true));
    }

    #[test]
    fn a_build_outside_an_app_bundle_cannot_update() {
        let dev = "/work/activity-vault/target/debug/activity-vault";
        assert!(cannot_self_update(Path::new(dev), |_| true));
    }

    #[test]
    fn can_write_is_true_for_a_writable_folder_and_leaves_nothing_behind() {
        let dir = TempDir::new("writable");
        assert!(can_write(dir.path()));
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
    }

    #[test]
    fn a_probe_left_by_an_earlier_run_still_means_writable_and_is_removed() {
        let dir = TempDir::new("leftover");
        let probe = format!(".activity-vault-write-check-{}", std::process::id());
        fs::write(dir.path().join(probe), b"").unwrap();
        assert!(can_write(dir.path()));
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
    }

    #[test]
    fn can_write_is_false_for_a_read_only_or_missing_folder() {
        let dir = TempDir::new("read-only");
        let locked = dir.path().join("locked");
        fs::create_dir(&locked).unwrap();
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o555)).unwrap();
        let result = can_write(&locked);
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(!result);
        assert!(!can_write(&dir.path().join("missing")));
    }
}
