use std::fs::{self, File};
use std::os::unix::fs::PermissionsExt;
use std::time::{Duration, SystemTime};

use super::*;
use crate::Error;
use crate::archive::sha256_hex;
use crate::domain::FileStatus;
use crate::import::save::record_skipped;
use crate::import::test_support::test_profile;

/// Makes a file unreadable for the life of the guard. Its metadata stays readable.
struct Locked(PathBuf);

impl Locked {
    fn new(path: &Path) -> Self {
        fs::set_permissions(path, fs::Permissions::from_mode(0o000)).unwrap();
        Self(path.to_path_buf())
    }
}

impl Drop for Locked {
    fn drop(&mut self) {
        fs::set_permissions(&self.0, fs::Permissions::from_mode(0o644)).unwrap();
    }
}

fn files_in(dir: &Path, contents: &[(&str, &[u8])]) -> Vec<PathBuf> {
    contents
        .iter()
        .map(|(name, bytes)| {
            let path = dir.join(name);
            fs::write(&path, bytes).unwrap();
            path
        })
        .collect()
}

#[test]
fn hashes_match_the_file_contents_in_order() {
    let dir = tempfile::tempdir().unwrap();
    let files = files_in(dir.path(), &[("B.FIT", b"two"), ("A.FIT", b"one")]);
    let hashes = HashCache::new().hashes(&files).unwrap();
    assert_eq!(hashes, [sha256_hex(b"two"), sha256_hex(b"one")]);
}

#[test]
fn an_unchanged_file_is_not_read_again() {
    let dir = tempfile::tempdir().unwrap();
    let files = files_in(dir.path(), &[("A.FIT", b"one")]);
    let mut cache = HashCache::new();
    let first = cache.hashes(&files).unwrap();
    // Reading the file now fails, so a second answer can only come from the cache.
    let _locked = Locked::new(&files[0]);
    assert_eq!(cache.hashes(&files).unwrap(), first);
}

#[test]
fn a_file_with_a_new_size_is_read_again() {
    let dir = tempfile::tempdir().unwrap();
    let files = files_in(dir.path(), &[("A.FIT", b"one")]);
    let mut cache = HashCache::new();
    cache.hashes(&files).unwrap();
    let modified = fs::metadata(&files[0]).unwrap().modified().unwrap();
    fs::write(&files[0], b"longer").unwrap();
    File::options()
        .write(true)
        .open(&files[0])
        .unwrap()
        .set_modified(modified)
        .unwrap();
    assert_eq!(cache.hashes(&files).unwrap(), [sha256_hex(b"longer")]);
}

#[test]
fn a_file_with_a_new_modified_time_is_read_again() {
    let dir = tempfile::tempdir().unwrap();
    let files = files_in(dir.path(), &[("A.FIT", b"one")]);
    let mut cache = HashCache::new();
    cache.hashes(&files).unwrap();
    fs::write(&files[0], b"two").unwrap(); // same size
    let later = SystemTime::now() + Duration::from_secs(60);
    File::options()
        .write(true)
        .open(&files[0])
        .unwrap()
        .set_modified(later)
        .unwrap();
    assert_eq!(cache.hashes(&files).unwrap(), [sha256_hex(b"two")]);
}

#[test]
fn keep_only_forgets_files_that_are_gone() {
    let dir = tempfile::tempdir().unwrap();
    let files = files_in(dir.path(), &[("A.FIT", b"one"), ("B.FIT", b"two")]);
    let mut cache = HashCache::new();
    cache.hashes(&files).unwrap();
    cache.keep_only(&files[1..]);
    let _a = Locked::new(&files[0]);
    let _b = Locked::new(&files[1]);
    // B is still cached; A was forgotten, so it must be read and the read is refused.
    assert_eq!(cache.hashes(&files[1..]).unwrap(), [sha256_hex(b"two")]);
    let result = cache.hashes(&files[..1]);
    assert!(
        matches!(result, Err(Error::VolumeAccessDenied)),
        "{result:?}"
    );
}

#[test]
fn a_refused_read_gives_the_removable_volumes_error() {
    let dir = tempfile::tempdir().unwrap();
    let files = files_in(dir.path(), &[("A.FIT", b"one")]);
    let _locked = Locked::new(&files[0]);
    let result = HashCache::new().hashes(&files);
    assert!(
        matches!(result, Err(Error::VolumeAccessDenied)),
        "{result:?}"
    );
}

#[test]
fn a_missing_file_is_an_io_error() {
    let dir = tempfile::tempdir().unwrap();
    let result = HashCache::new().hashes(&[dir.path().join("gone.FIT")]);
    assert!(matches!(result, Err(Error::Io(_))), "{result:?}");
}

#[test]
fn count_unseen_ignores_hashes_seen_with_any_status() {
    let profile = test_profile();
    let hashes = [sha256_hex(b"a"), sha256_hex(b"b"), sha256_hex(b"c")];
    assert_eq!(count_unseen(&profile.conn, &hashes).unwrap(), 3);
    let duplicate = FileStatus::DuplicateActivity;
    record_skipped(&profile.conn, &hashes[0], "A.FIT", 1, duplicate).unwrap();
    assert_eq!(count_unseen(&profile.conn, &hashes).unwrap(), 2);
    record_skipped(&profile.conn, &hashes[2], "C.FIT", 1, FileStatus::Damaged).unwrap();
    assert_eq!(count_unseen(&profile.conn, &hashes).unwrap(), 1);
    assert_eq!(count_unseen(&profile.conn, &[]).unwrap(), 0);
}
