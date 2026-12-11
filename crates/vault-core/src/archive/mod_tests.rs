use std::path::Path;

use rusqlite::{Connection, params};
use tempfile::TempDir;

use super::*;

/// SHA-256 test vectors (FIPS 180-2).
const SHA_EMPTY: &str = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const SHA_ABC: &str = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

fn temp_conn() -> (TempDir, Connection) {
    let dir = tempfile::tempdir().unwrap();
    let conn = crate::db::open_app(&dir.path().join("activities.db")).unwrap();
    (dir, conn)
}

#[test]
fn sha256_hex_matches_known_vectors() {
    assert_eq!(sha256_hex(b""), SHA_EMPTY);
    assert_eq!(sha256_hex(b"abc"), SHA_ABC);
}

#[test]
fn sha256_file_streams_and_matches_the_in_memory_hash() {
    let dir = tempfile::tempdir().unwrap();
    // Larger than one 64 KiB read block, and not a multiple of it.
    let bytes: Vec<u8> = (0..200_003_u32).map(|i| (i % 251) as u8).collect();
    let path = dir.path().join("big.fit");
    std::fs::write(&path, &bytes).unwrap();
    assert_eq!(sha256_file(&path).unwrap(), sha256_hex(&bytes));

    let empty = dir.path().join("empty.fit");
    std::fs::write(&empty, b"").unwrap();
    assert_eq!(sha256_file(&empty).unwrap(), SHA_EMPTY);
}

#[test]
fn sha256_file_of_a_missing_file_is_an_io_error() {
    let dir = tempfile::tempdir().unwrap();
    let err = sha256_file(&dir.path().join("missing.fit")).unwrap_err();
    assert_eq!(err.kind(), "io");
}

#[test]
fn only_64_lower_case_hex_digits_are_a_valid_hash() {
    assert!(is_sha256_hex(SHA_ABC));
    assert!(is_sha256_hex(&"0".repeat(64)));
    assert!(is_sha256_hex(
        &"9af".repeat(21).chars().chain(['f']).collect::<String>()
    ));
    let upper = SHA_ABC.to_uppercase();
    let bad = [
        "",
        &SHA_ABC[..63],
        &format!("{SHA_ABC}0"),
        upper.as_str(),
        &format!("g{}", &SHA_ABC[1..]),
        &format!("/{}", &SHA_ABC[1..]),
        &format!(":{}", &SHA_ABC[1..]),
        &format!("`{}", &SHA_ABC[1..]),
        &format!("{}.", &SHA_ABC[..63]),
    ];
    for text in bad {
        assert!(!is_sha256_hex(text), "{text:?} was accepted");
    }
}

#[test]
fn archive_path_is_two_digit_folder_then_hash_dot_fit() {
    let path = archive_path(Path::new("/vault/archive"), SHA_ABC).unwrap();
    assert_eq!(
        path,
        Path::new("/vault/archive/ba").join(format!("{SHA_ABC}.fit"))
    );
}

#[test]
fn archive_path_refuses_bad_input_before_building_a_path() {
    for bad in ["../../etc/passwd", "ab", &SHA_ABC.to_uppercase(), ""] {
        let err = archive_path(Path::new("/vault/archive"), bad).unwrap_err();
        assert_eq!(err.kind(), "invalid_input", "{bad:?}");
    }
}

#[test]
fn seen_status_is_none_for_a_new_hash() {
    let (_dir, conn) = temp_conn();
    assert_eq!(seen_status(&conn, SHA_ABC).unwrap(), None);
}

#[test]
fn seen_status_returns_every_stored_status() {
    let (_dir, conn) = temp_conn();
    for (i, status) in FileStatus::ALL.into_iter().enumerate() {
        let sha = format!("{i}").repeat(64);
        conn.execute(
            "INSERT INTO files (sha256, source_name, size, status, seen_at) \
             VALUES (?1, 'a.fit', 1, ?2, 0)",
            params![sha, status.as_str()],
        )
        .unwrap();
        assert_eq!(seen_status(&conn, &sha).unwrap(), Some(status));
    }
    // Another hash is still new.
    assert_eq!(seen_status(&conn, SHA_ABC).unwrap(), None);
}

#[test]
fn seen_status_refuses_a_bad_hash() {
    let (_dir, conn) = temp_conn();
    let err = seen_status(&conn, "not-a-hash").unwrap_err();
    assert_eq!(err.kind(), "invalid_input");
}

#[test]
fn seen_status_reports_an_unknown_stored_status_as_a_database_error() {
    let (_dir, conn) = temp_conn();
    conn.pragma_update(None, "ignore_check_constraints", true)
        .unwrap();
    conn.execute(
        "INSERT INTO files (sha256, source_name, size, status, seen_at) \
         VALUES (?1, 'a.fit', 1, 'mystery', 0)",
        [SHA_ABC],
    )
    .unwrap();
    let err = seen_status(&conn, SHA_ABC).unwrap_err();
    assert_eq!(err.kind(), "sqlite");
}

#[test]
fn archive_kind_names_each_extension_and_reads_it_back() {
    assert_eq!(ArchiveKind::Fit.extension(), "fit");
    assert_eq!(ArchiveKind::Json.extension(), "json");
    assert_eq!(ArchiveKind::from_extension("fit"), Some(ArchiveKind::Fit));
    assert_eq!(ArchiveKind::from_extension("json"), Some(ArchiveKind::Json));
    assert_eq!(ArchiveKind::from_extension("FIT"), None);
    assert_eq!(ArchiveKind::from_extension("zip"), None);
}

#[test]
fn archive_path_kind_uses_the_kind_extension_in_the_hash_bucket() {
    let dir = Path::new("/archive");
    assert_eq!(
        archive_path_kind(dir, SHA_ABC, ArchiveKind::Json).unwrap(),
        dir.join("ba").join(format!("{SHA_ABC}.json"))
    );
    assert_eq!(
        archive_path_kind(dir, SHA_ABC, ArchiveKind::Fit).unwrap(),
        archive_path(dir, SHA_ABC).unwrap()
    );
    let err = archive_path_kind(dir, "../x", ArchiveKind::Json).unwrap_err();
    assert_eq!(err.kind(), "invalid_input");
}

#[test]
fn split_archive_name_accepts_only_a_hash_with_a_known_extension() {
    assert_eq!(
        split_archive_name(&format!("{SHA_ABC}.json")),
        Some((SHA_ABC, ArchiveKind::Json))
    );
    assert_eq!(
        split_archive_name(&format!("{SHA_ABC}.fit")),
        Some((SHA_ABC, ArchiveKind::Fit))
    );
    assert_eq!(split_archive_name(&format!("{SHA_ABC}.json.tmp")), None);
    assert_eq!(split_archive_name(&format!("{SHA_ABC}.zip")), None);
    assert_eq!(split_archive_name("short.json"), None);
    assert_eq!(
        split_archive_name(&format!("{}.json", SHA_ABC.to_uppercase())),
        None
    );
}
