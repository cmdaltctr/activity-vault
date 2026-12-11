//! Scanning Garmin Connect JSON files (ADR-017): the allowlist, clean names and zip safety.

use std::fs;
use std::io::{Cursor, Write};
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};

use zip::ZipWriter;
use zip::write::SimpleFileOptions;

use super::*;
use crate::archive::ArchiveKind;

fn json_fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/json")
}

fn zip_bytes(entries: &[(&str, &[u8])]) -> Vec<u8> {
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    for (name, data) in entries {
        writer.start_file(*name, options).unwrap();
        writer.write_all(data).unwrap();
    }
    writer.finish().unwrap().into_inner()
}

fn sorted_names(scan: &Scan) -> Vec<String> {
    let mut names: Vec<String> = scan
        .candidates()
        .iter()
        .map(|c| c.source_name.clone())
        .collect();
    names.sort();
    names
}

/// Every file named `name` under `root`, at any depth.
fn find_named(root: &Path, name: &str) -> Vec<PathBuf> {
    let mut found = Vec::new();
    for entry in fs::read_dir(root).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            found.extend(find_named(&path, name));
        } else if path.file_name().is_some_and(|n| n == name) {
            found.push(path);
        }
    }
    found
}

fn email() -> String {
    format!("runner.one{}example.invalid", '@')
}

#[test]
fn a_folder_export_yields_the_allowlisted_json_files_with_clean_names() {
    let dir = tempfile::tempdir().unwrap();
    let scan = scan_source(&json_fixtures(), &dir.path().join("cache")).unwrap();
    assert_eq!(
        sorted_names(&scan),
        [
            "2024-02-01_2024-03-02_sleepData.json",
            "2024-03-02_2024-04-01_sleepData.json",
            "AbnormalHrEvents.json",
            "ActivityVo2Max_2024-01-01_2024-04-01.json",
            "HydrationLogFile_2024-03-01_2024-03-05.json",
            "HydrationLogFile_2024-03-03_2024-03-07.json",
            "MetricsMaxMetData_2024-01-01_2024-04-01.json",
            "TrainingHistory_2024-01-01_2024-04-01.json",
            "gear.json",
            "trainingPlan.json",
            "weekly_training_report.json",
            "workout.json",
        ]
    );
    assert!(
        scan.candidates()
            .iter()
            .all(|c| c.kind == ArchiveKind::Json)
    );
    assert!(sorted_names(&scan).iter().all(|n| !n.contains("1000001")));
}

#[test]
fn a_mixed_export_zip_keeps_fit_and_allowlisted_json_and_never_extracts_account_files() {
    let dir = tempfile::tempdir().unwrap();
    let sleep_name = format!(
        "DI_CONNECT/DI-Connect-Wellness/{}_0_sleepData.json",
        email()
    );
    let zip = zip_bytes(&[
        ("DI_CONNECT/DI-Connect-Uploaded-Files/run.fit", b"fit"),
        (sleep_name.as_str(), b"[]"),
        (
            "DI_CONNECT/DI-Connect-Aggregator/HydrationLogFile_2024-03-01.json",
            b"[]",
        ),
        ("DI_CONNECT/DI-Connect-User/user_profile.json", b"{}"),
        ("DI_CONNECT/DI-Connect-User/notes.txt", b"x"),
    ]);
    let zip_path = dir.path().join("export.zip");
    fs::write(&zip_path, zip).unwrap();
    let scan = scan_source(&zip_path, &dir.path().join("cache")).unwrap();

    assert_eq!(
        sorted_names(&scan),
        [
            "HydrationLogFile_2024-03-01.json",
            "run.fit",
            "sleepData.json"
        ]
    );
    let kinds: Vec<_> = scan
        .candidates()
        .iter()
        .map(|c| (c.source_name.as_str(), c.kind))
        .collect();
    assert!(kinds.contains(&("run.fit", ArchiveKind::Fit)));
    assert!(kinds.contains(&("sleepData.json", ArchiveKind::Json)));
    assert!(find_named(dir.path(), "user_profile.json").is_empty());
    assert!(find_named(dir.path(), "notes.txt").is_empty());
    // The extracted file keeps the email only inside the temporary folder, never in a name
    // that leaves the scan.
    assert!(
        scan.candidates()
            .iter()
            .all(|c| !c.source_name.contains('@'))
    );
    scan.finish().unwrap();
}

#[test]
fn unsafe_json_entries_are_skipped_and_counted() {
    let dir = tempfile::tempdir().unwrap();
    let zip = zip_bytes(&[
        ("../evil_sleepData.json", b"[]"),
        ("/abs/1_gear.json", b"[]"),
        ("ok/1_gear.json", b"[]"),
    ]);
    let zip_path = dir.path().join("export.zip");
    fs::write(&zip_path, zip).unwrap();
    let scan = scan_source(&zip_path, &dir.path().join("cache")).unwrap();
    assert_eq!(sorted_names(&scan), ["gear.json"]);
    assert_eq!(scan.skipped_entries(), 2);
    assert!(find_named(dir.path(), "evil_sleepData.json").is_empty());
}

#[test]
fn a_json_symlink_entry_is_skipped() {
    let dir = tempfile::tempdir().unwrap();
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    let options = SimpleFileOptions::default();
    writer
        .add_symlink("link_sleepData.json", "/etc/hosts", options)
        .unwrap();
    let zip_path = dir.path().join("export.zip");
    fs::write(&zip_path, writer.finish().unwrap().into_inner()).unwrap();
    let scan = scan_source(&zip_path, &dir.path().join("cache")).unwrap();
    assert!(scan.candidates().is_empty());
    assert_eq!(scan.skipped_entries(), 1);
}

#[test]
fn a_folder_symlink_to_json_outside_the_folder_is_not_followed() {
    let dir = tempfile::tempdir().unwrap();
    let outside = dir.path().join("outside_sleepData.json");
    fs::write(&outside, b"[]").unwrap();
    let chosen = dir.path().join("chosen");
    fs::create_dir_all(&chosen).unwrap();
    symlink(&outside, chosen.join("1_sleepData.json")).unwrap();
    let scan = scan_source(&chosen, &dir.path().join("cache")).unwrap();
    assert!(scan.candidates().is_empty());
}

#[test]
fn json_entries_count_towards_the_size_limit() {
    let dir = tempfile::tempdir().unwrap();
    let zip = zip_bytes(&[("a_gear.json", b"[1,2,3,4]"), ("b_gear.json", b"[5,6,7,8]")]);
    let zip_path = dir.path().join("export.zip");
    fs::write(&zip_path, zip).unwrap();
    let small = Limits {
        depth: MAX_ZIP_DEPTH,
        entries: 10,
        bytes: 10,
    };
    let err = scan_with_limits(&zip_path, &dir.path().join("cache"), small).unwrap_err();
    assert!(err.to_string().contains("4 GB"), "{err}");
}

#[test]
fn a_folder_skips_apple_double_copies_of_allowlisted_json() {
    let dir = tempfile::tempdir().unwrap();
    let wellness = dir.path().join("export/DI_CONNECT/DI-Connect-Wellness");
    fs::create_dir_all(&wellness).unwrap();
    fs::write(
        wellness.join("2024-03-01_2024-03-31_1000001_sleepData.json"),
        b"[]",
    )
    .unwrap();
    fs::write(
        wellness.join("._2024-03-01_2024-03-31_1000001_sleepData.json"),
        b"\0\x05\x16\x07",
    )
    .unwrap();
    let scan = scan_source(&dir.path().join("export"), &dir.path().join("cache")).unwrap();
    assert_eq!(
        sorted_names(&scan),
        ["2024-03-01_2024-03-31_sleepData.json"]
    );
}

/// Sets an encrypted flag on `name`'s local and central headers, so `by_index` refuses it.
fn encrypt(bytes: &mut [u8], name: &[u8]) {
    for (signature, name_at, at) in [(b"PK\x03\x04", 30, 6), (b"PK\x01\x02", 46, 8)] {
        let header = (0..bytes.len() - name_at)
            .find(|&i| bytes[i..].starts_with(signature) && bytes[i + name_at..].starts_with(name))
            .unwrap();
        bytes[header + at..header + at + 2].copy_from_slice(&1u16.to_le_bytes());
    }
}

#[test]
fn damaged_json_entries_are_reported_by_their_clean_names() {
    let dir = tempfile::tempdir().unwrap();
    let broken = format!("{}_0_sleepData.json", email());
    let locked = "12345678_2024-01-01_2024-02-01_gear.json".to_owned();
    let mut zip = zip_bytes(&[
        (broken.as_str(), b"BROKEN-JSON-DATA"),
        (locked.as_str(), b"[]"),
    ]);
    // A bad checksum on one entry, an encrypted flag on the other.
    let at = zip
        .windows(16)
        .position(|w| w == b"BROKEN-JSON-DATA")
        .unwrap();
    zip[at] = b'X';
    encrypt(&mut zip, locked.as_bytes());
    let zip_path = dir.path().join("export.zip");
    fs::write(&zip_path, zip).unwrap();

    let scan = scan_source(&zip_path, &dir.path().join("cache")).unwrap();
    let mut damaged = scan.damaged_entries().to_vec();
    damaged.sort();
    assert_eq!(
        damaged,
        ["2024-01-01_2024-02-01_gear.json", "sleepData.json"]
    );
    assert!(
        damaged
            .iter()
            .all(|n| !n.contains('@') && !n.contains("12345678"))
    );
}
