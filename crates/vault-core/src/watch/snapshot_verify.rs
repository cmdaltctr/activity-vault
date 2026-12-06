//! Snapshot checksum verification against `SHA256SUMS` (task 3.2).

use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::Path;

use super::snapshot::{SnapshotStatus, SnapshotVerification};
use crate::archive::sha256_file;
use crate::{Error, Result};

/// Re-checks every file in `snapshot_dir` against its `SHA256SUMS` manifest.
///
/// # Errors
/// [`Error::NotFound`] when `SHA256SUMS` is missing; [`Error::Io`] / [`Error::InvalidInput`]
/// when the manifest cannot be read.
pub fn verify_snapshot(snapshot_dir: &Path) -> Result<SnapshotVerification> {
    let manifest_path = snapshot_dir.join("SHA256SUMS");
    if !manifest_path.is_file() {
        return Err(Error::NotFound(
            "Snapshot has no SHA256SUMS manifest.".into(),
        ));
    }
    let manifest = parse_manifest(&fs::read_to_string(&manifest_path)?)?;
    let snapshot_id = snapshot_dir
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default()
        .to_owned();

    let mut verified_files = 0_u32;
    let mut missing_files = Vec::new();
    let mut changed_files = Vec::new();
    for (rel, expected_sha) in &manifest {
        let path = snapshot_dir.join(rel);
        if !path.is_file() {
            missing_files.push(rel.clone());
        } else if sha256_file(&path)? == *expected_sha {
            verified_files += 1;
        } else {
            changed_files.push(rel.clone());
        }
    }

    let expected_keys: HashSet<&str> = manifest.keys().map(String::as_str).collect();
    let mut extra_files = Vec::new();
    let garmin_dir = snapshot_dir.join("GARMIN");
    if garmin_dir.is_dir() {
        collect_extras(&garmin_dir, "GARMIN", &expected_keys, &mut extra_files)?;
    }
    let ok = missing_files.is_empty() && changed_files.is_empty() && extra_files.is_empty();
    Ok(SnapshotVerification {
        snapshot_id,
        status: if ok {
            SnapshotStatus::Verified
        } else {
            SnapshotStatus::Damaged
        },
        verified_files,
        missing_files,
        changed_files,
        extra_files,
    })
}

pub(super) fn parse_manifest(text: &str) -> Result<BTreeMap<String, String>> {
    let mut out = BTreeMap::new();
    for line in text.lines() {
        if line.trim().is_empty() {
            continue;
        }
        let Some((sha, rel)) = line.split_once("  ") else {
            return Err(Error::InvalidInput("Damaged SHA256SUMS manifest.".into()));
        };
        if sha.len() != 64 || !sha.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(Error::InvalidInput("Damaged SHA256SUMS manifest.".into()));
        }
        out.insert(rel.to_owned(), sha.to_owned());
    }
    Ok(out)
}

fn collect_extras(
    dir: &Path,
    prefix: &str,
    expected: &HashSet<&str>,
    extras: &mut Vec<String>,
) -> Result<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let rel = format!("{prefix}/{name}");
        let path = entry.path();
        if entry.file_type()?.is_dir() {
            collect_extras(&path, &rel, expected, extras)?;
        } else if !expected.contains(rel.as_str()) {
            extras.push(rel);
        }
    }
    Ok(())
}
