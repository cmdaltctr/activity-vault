use std::io::Write;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;

use tempfile::TempDir;

use super::*;
use crate::archive::{ArchiveKind, archive_path, sha256_hex};

const BYTES: &[u8] = b"synthetic FIT bytes for the archive tests";

fn archive_dir() -> TempDir {
    tempfile::tempdir().unwrap()
}

/// Every file under `dir`, at any depth.
fn all_files(dir: &Path) -> Vec<std::path::PathBuf> {
    let mut found = Vec::new();
    let Ok(entries) = std::fs::read_dir(dir) else {
        return found;
    };
    for entry in entries {
        let path = entry.unwrap().path();
        if path.is_dir() {
            found.extend(all_files(&path));
        } else {
            found.push(path);
        }
    }
    found
}

#[test]
fn write_stores_the_bytes_at_the_hash_path_with_the_same_checksum() {
    let dir = archive_dir();
    let sha = sha256_hex(BYTES);
    let path = write_archive(dir.path(), &sha, BYTES).unwrap();
    assert_eq!(path, archive_path(dir.path(), &sha).unwrap());
    assert_eq!(std::fs::read(&path).unwrap(), BYTES);
    assert_eq!(crate::archive::sha256_file(&path).unwrap(), sha);
    // Only the final file is left: no .tmp.
    assert_eq!(all_files(dir.path()), vec![path]);
}

#[test]
fn write_refuses_a_bad_hash_and_writes_nothing() {
    let dir = archive_dir();
    let err = write_archive(dir.path(), "../escape", BYTES).unwrap_err();
    assert_eq!(err.kind(), "invalid_input");
    assert!(all_files(dir.path()).is_empty());
}

#[test]
fn write_with_a_checksum_mismatch_leaves_no_file() {
    let dir = archive_dir();
    let other_sha = sha256_hex(b"different bytes");
    let err = write_archive(dir.path(), &other_sha, BYTES).unwrap_err();
    assert_eq!(err.kind(), "io");
    assert!(err.to_string().contains("checksum"), "{err}");
    assert!(
        all_files(dir.path()).is_empty(),
        "{:?}",
        all_files(dir.path())
    );
}

#[test]
fn a_write_that_fails_part_way_leaves_no_partial_file() {
    // Simulates "disk full" during the copy: half the bytes land, then the write fails.
    let dir = archive_dir();
    let sha = sha256_hex(BYTES);
    let half_then_fail = |file: &mut std::fs::File, bytes: &[u8]| {
        file.write_all(&bytes[..bytes.len() / 2])?;
        Err(std::io::Error::other("no space left on device"))
    };
    let err =
        write_archive_with(dir.path(), &sha, ArchiveKind::Fit, BYTES, half_then_fail).unwrap_err();
    assert_eq!(err.kind(), "io");
    assert!(
        all_files(dir.path()).is_empty(),
        "{:?}",
        all_files(dir.path())
    );
}

#[test]
fn a_read_only_archive_folder_fails_and_leaves_no_file() {
    let dir = archive_dir();
    let sha = sha256_hex(BYTES);
    let folder = dir.path().join(&sha[..2]);
    std::fs::create_dir(&folder).unwrap();
    std::fs::set_permissions(&folder, std::fs::Permissions::from_mode(0o555)).unwrap();
    let result = write_archive(dir.path(), &sha, BYTES);
    std::fs::set_permissions(&folder, std::fs::Permissions::from_mode(0o755)).unwrap();
    assert_eq!(result.unwrap_err().kind(), "io");
    assert!(all_files(dir.path()).is_empty());
}

/// Writes `BYTES` into an archive folder that can be written and searched but not opened
/// (mode 0o311), so it cannot be fsynced. Creates the bucket folder first when `bucket_exists`.
fn write_into_unopenable_archive(bucket_exists: bool) -> Result<PathBuf> {
    let dir = archive_dir();
    let sha = sha256_hex(BYTES);
    if bucket_exists {
        std::fs::create_dir(dir.path().join(&sha[..2])).unwrap();
    }
    std::fs::set_permissions(dir.path(), std::fs::Permissions::from_mode(0o311)).unwrap();
    let result = write_archive(dir.path(), &sha, BYTES);
    std::fs::set_permissions(dir.path(), std::fs::Permissions::from_mode(0o755)).unwrap();
    result
}

#[test]
fn a_new_bucket_folder_is_fsynced_into_the_archive_folder() {
    // The archive folder is fsynced only when the bucket is new: the sync needs to open it.
    let err = write_into_unopenable_archive(false).unwrap_err();
    assert_eq!(err.kind(), "io");
    write_into_unopenable_archive(true).unwrap();
}

#[test]
fn a_leftover_tmp_file_from_a_crash_is_replaced() {
    let dir = archive_dir();
    let sha = sha256_hex(BYTES);
    let final_path = archive_path(dir.path(), &sha).unwrap();
    std::fs::create_dir_all(final_path.parent().unwrap()).unwrap();
    let tmp = final_path.with_extension("fit.tmp");
    std::fs::write(
        &tmp,
        b"half a file from an earlier crash, longer than the real one",
    )
    .unwrap();
    write_archive(dir.path(), &sha, BYTES).unwrap();
    assert_eq!(std::fs::read(&final_path).unwrap(), BYTES);
    assert_eq!(all_files(dir.path()), vec![final_path]);
}

#[test]
fn a_repeat_copy_succeeds_without_rewriting_the_archived_file() {
    let dir = archive_dir();
    let sha = sha256_hex(BYTES);
    let path = write_archive(dir.path(), &sha, BYTES).unwrap();
    // Make the file read-only: a rewrite through it would fail, a rename would change the inode.
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o444)).unwrap();
    let inode_before = std::fs::metadata(&path).unwrap();
    let again = write_archive(dir.path(), &sha, BYTES).unwrap();
    assert_eq!(again, path);
    let inode_after = std::fs::metadata(&path).unwrap();
    assert_eq!(
        std::os::unix::fs::MetadataExt::ino(&inode_before),
        std::os::unix::fs::MetadataExt::ino(&inode_after)
    );
    assert_eq!(all_files(dir.path()), vec![path]);
}

#[test]
fn a_damaged_file_at_the_hash_path_is_replaced_by_the_verified_copy() {
    let dir = archive_dir();
    let sha = sha256_hex(BYTES);
    let path = archive_path(dir.path(), &sha).unwrap();
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(&path, b"damaged").unwrap();
    write_archive(dir.path(), &sha, BYTES).unwrap();
    assert_eq!(std::fs::read(&path).unwrap(), BYTES);
    assert_eq!(all_files(dir.path()), vec![path]);
}

#[test]
fn read_archived_returns_the_verified_bytes() {
    let dir = archive_dir();
    let sha = sha256_hex(BYTES);
    write_archive(dir.path(), &sha, BYTES).unwrap();
    assert_eq!(read_archived(dir.path(), &sha).unwrap(), BYTES);
}

#[test]
fn read_archived_refuses_a_file_that_no_longer_matches_its_hash() {
    let dir = archive_dir();
    let sha = sha256_hex(BYTES);
    let path = write_archive(dir.path(), &sha, BYTES).unwrap();
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
    std::fs::write(&path, b"changed on disk").unwrap();
    let err = read_archived(dir.path(), &sha).unwrap_err();
    assert_eq!(err.kind(), "io");
    assert!(err.to_string().contains("checksum"), "{err}");
}

#[test]
fn read_archived_refuses_a_bad_hash_and_reports_a_missing_file() {
    let dir = archive_dir();
    assert_eq!(
        read_archived(dir.path(), "../x").unwrap_err().kind(),
        "invalid_input"
    );
    let missing = sha256_hex(b"never archived");
    assert_eq!(
        read_archived(dir.path(), &missing).unwrap_err().kind(),
        "io"
    );
}

#[test]
fn write_archive_kind_stores_json_bytes_at_the_json_path_and_reads_them_back() {
    let dir = archive_dir();
    let bytes = br#"[{"calendarDate":"2024-03-02"}]"#;
    let sha = sha256_hex(bytes);
    let path = write_archive_kind(dir.path(), &sha, ArchiveKind::Json, bytes).unwrap();
    assert_eq!(
        path,
        crate::archive::archive_path_kind(dir.path(), &sha, ArchiveKind::Json).unwrap()
    );
    assert_eq!(std::fs::read(&path).unwrap(), bytes);
    // Only the .json copy exists: no .fit copy and no .tmp left behind.
    assert_eq!(all_files(dir.path()), vec![path]);
    assert_eq!(
        read_archived_kind(dir.path(), &sha, ArchiveKind::Json).unwrap(),
        bytes
    );
    assert_eq!(read_archived(dir.path(), &sha).unwrap_err().kind(), "io");
}

#[test]
fn write_archive_kind_refuses_bytes_that_do_not_match_and_leaves_nothing() {
    let dir = archive_dir();
    let sha = sha256_hex(b"other bytes");
    let err = write_archive_kind(dir.path(), &sha, ArchiveKind::Json, BYTES).unwrap_err();
    assert_eq!(err.kind(), "io");
    assert!(all_files(dir.path()).is_empty());
}

#[test]
fn read_archived_kind_refuses_a_changed_json_file() {
    let dir = archive_dir();
    let sha = sha256_hex(BYTES);
    let path = write_archive_kind(dir.path(), &sha, ArchiveKind::Json, BYTES).unwrap();
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
    std::fs::write(&path, b"changed").unwrap();
    let err = read_archived_kind(dir.path(), &sha, ArchiveKind::Json).unwrap_err();
    assert!(err.to_string().contains("checksum"), "{err}");
}
