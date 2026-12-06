use std::collections::BTreeMap;
use std::fs;
use std::io::Read;
use std::time::Duration;

use tempfile::TempDir;
use zip::ZipArchive;

use super::*;
use crate::watch::snapshot::take_snapshot;

fn sample_snapshot(root: &std::path::Path) -> std::path::PathBuf {
    let vol = root.join("vol");
    fs::create_dir_all(vol.join("GARMIN/ACTIVITY")).unwrap();
    fs::create_dir_all(vol.join("GARMIN/SETTINGS")).unwrap();
    fs::write(
        vol.join("GARMIN/GarminDevice.xml"),
        b"<Device><Id>42</Id><Model><Description>fenix 3 HR</Description></Model></Device>",
    )
    .unwrap();
    fs::write(vol.join("GARMIN/ACTIVITY/A.FIT"), b"activity-fit-bytes").unwrap();
    fs::write(vol.join("GARMIN/SETTINGS/SETTINGS.FIT"), b"settings-bytes").unwrap();

    let backups = root.join("backups/42");
    let summary = take_snapshot(&vol, &backups, Duration::ZERO).unwrap();
    backups.join(summary.id)
}

#[test]
fn exports_complete_snapshot_tree_to_zip_and_matches_bytes() {
    let dir = TempDir::new().unwrap();
    let snap_dir = sample_snapshot(dir.path());
    let dest = dir.path().join("exports/fenix-backup.zip");

    let outcome = export_snapshot_zip(&snap_dir, &dest).unwrap();
    assert_eq!(outcome.file_name, "fenix-backup.zip");
    assert_eq!(outcome.file_count, 5);
    assert!(outcome.total_bytes > 0);
    assert!(dest.is_file());

    // No stray .tmp files left behind.
    let leftovers: Vec<_> = fs::read_dir(dir.path().join("exports"))
        .unwrap()
        .filter_map(std::result::Result::ok)
        .filter(|e| e.file_name().to_string_lossy().contains(".tmp-"))
        .collect();
    assert!(leftovers.is_empty());

    let mut archive = ZipArchive::new(fs::File::open(&dest).unwrap()).unwrap();
    let mut seen = BTreeMap::new();
    for i in 0..archive.len() {
        let mut file = archive.by_index(i).unwrap();
        let name = file.name().unwrap().into_owned();
        let mut buf = Vec::new();
        file.read_to_end(&mut buf).unwrap();
        seen.insert(name, buf);
    }
    assert!(seen.contains_key("snapshot.json"));
    assert!(seen.contains_key("SHA256SUMS"));
    assert_eq!(
        seen.get("GARMIN/ACTIVITY/A.FIT").map(Vec::as_slice),
        Some(b"activity-fit-bytes".as_slice())
    );
    assert_eq!(
        seen.get("GARMIN/SETTINGS/SETTINGS.FIT").map(Vec::as_slice),
        Some(b"settings-bytes".as_slice())
    );
}

#[test]
fn missing_snapshot_returns_not_found_and_creates_no_zip() {
    let dir = TempDir::new().unwrap();
    let dest = dir.path().join("missing.zip");
    let err = export_snapshot_zip(&dir.path().join("does-not-exist"), &dest).unwrap_err();
    assert_eq!(err.kind(), "not_found");
    assert!(!dest.exists());
}
