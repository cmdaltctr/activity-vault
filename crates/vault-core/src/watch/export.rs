//! Export a verified watch snapshot directory into a portable `.zip` archive (design D5).

use std::fs::{self, File};
use std::io::Write;
use std::path::Path;

use serde::Serialize;
use ts_rs::TS;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

use crate::{Error, Result};

/// Summary returned after writing a snapshot `.zip` archive (file name only, no paths).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SnapshotExportOutcome {
    pub file_name: String,
    pub file_count: usize,
    #[ts(type = "number")]
    pub total_bytes: u64,
}

/// Packages `snapshot_dir` (`GARMIN/`, `SHA256SUMS`, `snapshot.json`) into `dest_zip` atomically.
///
/// # Errors
/// [`Error::NotFound`] if the snapshot folder does not exist; [`Error::InvalidInput`] if
/// `dest_zip` has no file name; [`Error::Io`] on zip or filesystem errors.
pub fn export_snapshot_zip(snapshot_dir: &Path, dest_zip: &Path) -> Result<SnapshotExportOutcome> {
    if !snapshot_dir.is_dir() || !snapshot_dir.join("snapshot.json").is_file() {
        return Err(Error::NotFound(
            "Selected watch snapshot could not be found.".into(),
        ));
    }
    let file_name = dest_zip
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|n| !n.is_empty())
        .ok_or_else(|| Error::InvalidInput("Choose a valid .zip file name.".into()))?
        .to_owned();
    let parent = dest_zip
        .parent()
        .ok_or_else(|| Error::InvalidInput("Choose a valid folder for the .zip file.".into()))?;
    fs::create_dir_all(parent)?;

    let tmp_path = parent.join(format!(".{file_name}.tmp-{}", uuid::Uuid::new_v4()));
    let write_res = write_zip_contents(snapshot_dir, &tmp_path);
    match write_res {
        Ok((file_count, total_bytes)) => {
            if let Err(err) = fs::rename(&tmp_path, dest_zip) {
                let _ = fs::remove_file(&tmp_path);
                return Err(err.into());
            }
            File::open(parent)?.sync_all()?;
            Ok(SnapshotExportOutcome {
                file_name,
                file_count,
                total_bytes,
            })
        }
        Err(err) => {
            let _ = fs::remove_file(&tmp_path);
            Err(err)
        }
    }
}

fn write_zip_contents(snapshot_dir: &Path, tmp_path: &Path) -> Result<(usize, u64)> {
    let out = File::create(tmp_path)?;
    let mut writer = ZipWriter::new(out);
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    let mut entries = Vec::new();
    collect_files(snapshot_dir, snapshot_dir, &mut entries)?;
    entries.sort();

    let mut total_bytes = 0_u64;
    for rel in &entries {
        let data = fs::read(snapshot_dir.join(rel))?;
        total_bytes = total_bytes.saturating_add(data.len() as u64);
        writer
            .start_file(rel, options)
            .map_err(|err| Error::Io(std::io::Error::other(err)))?;
        writer.write_all(&data)?;
    }

    let file = writer
        .finish()
        .map_err(|err| Error::Io(std::io::Error::other(err)))?;
    file.sync_all()?;
    Ok((entries.len(), total_bytes))
}

fn collect_files(root: &Path, current: &Path, out: &mut Vec<String>) -> Result<()> {
    for entry in fs::read_dir(current)? {
        let entry = entry?;
        let path = entry.path();
        if entry.file_type()?.is_dir() {
            collect_files(root, &path, out)?;
        } else if entry.file_type()?.is_file() {
            let rel = path
                .strip_prefix(root)
                .map_err(|err| Error::Io(std::io::Error::other(err)))?;
            out.push(rel.to_string_lossy().replace('\\', "/"));
        }
    }
    Ok(())
}

#[cfg(test)]
#[path = "export_tests.rs"]
mod tests;
