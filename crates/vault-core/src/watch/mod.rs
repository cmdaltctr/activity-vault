//! Watch detection: find a mounted Garmin watch and count its new files (task 5.6, design D5).
//!
//! The 3-second polling loop and the banner live in the app. This module does one pass:
//!
//! - [`find_watches`] lists the volumes folder (`/Volumes` in the app) and reads
//!   `GARMIN/GarminDevice.xml` on each volume that also has a `GARMIN/ACTIVITY` folder.
//!   Folder and file names are matched ignoring letter case.
//! - [`activity_files`] lists the `.fit` files in the activity folder, without the
//!   AppleDouble `._` files macOS writes on FAT volumes.
//! - [`count_new`] hashes them and counts the hashes the profile has not seen, with any
//!   status, so a file skipped once (for example as a duplicate activity) is not new again.
//! - [`poll`] keeps file hashes between polls, so a repeat count reads only new files.
//!
//! **Read only.** Nothing here creates, writes, renames or deletes anything on a volume:
//! files are only listed and opened for reading. When macOS refuses access
//! (`PermissionDenied`), the error is [`Error::VolumeAccessDenied`], whose text tells the
//! user to allow "Removable Volumes". [`find_watches`] reports it only for the volumes
//! folder and for a volume named `GARMIN`; other denied volumes are skipped.

pub mod export;
pub mod poll;
pub mod restore;
pub mod schedule;
pub mod snapshot;
mod snapshot_delete;
mod snapshot_list;
mod snapshot_verify;
pub mod write;

pub use schedule::{
    WatchScheduleSupport, read_watch_schedule, watch_schedule_support, xml_supports_fit_type_7,
};

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use roxmltree::{Document, Node};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::archive::{seen_status, sha256_file};
use crate::{Error, Result};

/// Stage of a watch backup or restore job reported over a Tauri progress channel.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum WatchProgressPhase {
    Scanning,
    Copying,
    Verifying,
    Writing,
    Finalising,
}

/// Progress update streamed during a watch snapshot or restore operation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct WatchProgress {
    pub phase: WatchProgressPhase,
    pub done: u32,
    pub total: u32,
}

/// A Garmin watch found on a mounted volume.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MountedWatch {
    /// The volume folder, for example `/Volumes/GARMIN`.
    pub volume: PathBuf,
    /// `<Id>` in `GARMIN/GarminDevice.xml`. Equals the serial number in the watch's FIT files.
    pub unit_id: u32,
    /// `<Model><Description>` in `GARMIN/GarminDevice.xml`, for example `fenix 3 HR`.
    pub model: String,
    /// `<Model><SoftwareVersion>` in `GARMIN/GarminDevice.xml`, when present.
    pub firmware: Option<String>,
    /// The `GARMIN/ACTIVITY` folder, with the letter case found on the volume.
    pub activity_dir: PathBuf,
}

/// Reads the mounted watch metadata from `volume`, returning `None` if it is not a watch.
///
/// # Errors
/// [`Error::VolumeAccessDenied`] when macOS refuses access; [`Error::Io`] on read errors.
pub fn read_mounted_watch(volume: &Path) -> Result<Option<MountedWatch>> {
    match read_watch(volume) {
        Ok(found) => Ok(found),
        Err(error) => Err(access_error(error)),
    }
}

/// Finds the watches mounted under `volumes_root`, sorted by volume name.
///
/// A volume counts as a watch when it has a `GARMIN/ACTIVITY` folder and a
/// `GARMIN/GarminDevice.xml` with a numeric `<Id>` and a model `<Description>`. Other
/// volumes, and volumes that cannot be read for another reason (for example one being
/// unmounted), are skipped. A missing `volumes_root` means no watch.
///
/// A volume that refuses access is skipped unless it is named `GARMIN` (any letter case),
/// so a denied USB stick never shows a "watch denied" banner.
///
/// # Errors
/// [`Error::VolumeAccessDenied`] when macOS refuses to let the app list `volumes_root` or
/// read a volume named `GARMIN`.
pub fn find_watches(volumes_root: &Path) -> Result<Vec<MountedWatch>> {
    let entries = match fs::read_dir(volumes_root) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(access_error(error)),
    };
    let mut volumes = entries
        .map(|entry| entry.map(|e| e.path()))
        .collect::<io::Result<Vec<_>>>()
        .map_err(access_error)?;
    volumes.sort();
    let mut watches = Vec::new();
    for volume in volumes {
        match read_watch(&volume) {
            Ok(Some(watch)) => watches.push(watch),
            Err(error) if error.kind() == io::ErrorKind::PermissionDenied && is_garmin(&volume) => {
                return Err(Error::VolumeAccessDenied);
            }
            Ok(None) | Err(_) => {}
        }
    }
    Ok(watches)
}

/// The `.fit` files (any letter case) in a watch's activity folder, sorted by name.
/// AppleDouble files (names starting with `._`, written by macOS on FAT volumes) are ignored.
///
/// # Errors
/// [`Error::VolumeAccessDenied`] when macOS refuses access; [`Error::Io`] when the folder
/// cannot be listed for another reason (for example the watch was unplugged).
pub fn activity_files(activity_dir: &Path) -> Result<Vec<PathBuf>> {
    let mut files = Vec::new();
    for entry in fs::read_dir(activity_dir).map_err(access_error)? {
        let entry = entry.map_err(access_error)?;
        let path = entry.path();
        let is_fit = path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("fit"))
            && !entry.file_name().to_string_lossy().starts_with("._");
        if is_fit && entry.file_type().map_err(access_error)?.is_file() {
            files.push(path);
        }
    }
    files.sort();
    Ok(files)
}

/// The `.fit` files in a watch's activity folder plus any sibling `MONITOR` or `MONITORING`
/// folder (matched case-insensitively under the same `GARMIN` parent).
///
/// # Errors
/// [`Error::VolumeAccessDenied`] when macOS refuses access; [`Error::Io`] when a folder
/// cannot be read.
pub fn watch_fit_files(activity_dir: &Path) -> Result<Vec<PathBuf>> {
    let mut files = activity_files(activity_dir)?;
    if let Some(garmin_dir) = activity_dir.parent() {
        for folder_name in ["MONITOR", "MONITORING"] {
            if let Some(monitor_dir) = find_child(garmin_dir, folder_name).map_err(access_error)?
                && fs::metadata(&monitor_dir).map_err(access_error)?.is_dir()
            {
                files.extend(activity_files(&monitor_dir)?);
            }
        }
    }
    Ok(files)
}

/// How many of the files have a SHA-256 the profile has not seen, with any status.
/// Each file is opened for reading only.
///
/// # Errors
/// [`Error::VolumeAccessDenied`] when macOS refuses to let the app read a file;
/// [`Error::Io`] when a file cannot be read for another reason; [`Error::Sqlite`] when the
/// query fails.
pub fn count_new(conn: &Connection, files: &[PathBuf]) -> Result<usize> {
    let mut new = 0;
    for file in files {
        let sha = sha256_file(file).map_err(watch_error)?;
        if seen_status(conn, &sha)?.is_none() {
            new += 1;
        }
    }
    Ok(new)
}

/// Reads one volume. `Ok(None)` when it is not a watch or its device file is not usable.
fn read_watch(volume: &Path) -> io::Result<Option<MountedWatch>> {
    let Some(garmin) = find_child(volume, "GARMIN")? else {
        return Ok(None);
    };
    let Some(activity_dir) = find_child(&garmin, "ACTIVITY")? else {
        return Ok(None);
    };
    let Some(xml_path) = find_child(&garmin, "GarminDevice.xml")? else {
        return Ok(None);
    };
    if !fs::metadata(&activity_dir)?.is_dir() {
        return Ok(None);
    }
    let text = fs::read_to_string(xml_path)?;
    Ok(
        parse_device_xml(&text).map(|(unit_id, model, firmware)| MountedWatch {
            volume: volume.to_path_buf(),
            unit_id,
            model,
            firmware,
            activity_dir,
        }),
    )
}

/// True for a volume named `GARMIN` in any letter case, the name both tested watches use.
fn is_garmin(volume: &Path) -> bool {
    volume
        .file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| name.eq_ignore_ascii_case("GARMIN"))
}

/// The entry in `dir` whose name equals `name` ignoring ASCII letter case.
pub(crate) fn find_child(dir: &Path, name: &str) -> io::Result<Option<PathBuf>> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        if entry
            .file_name()
            .to_str()
            .is_some_and(|found| found.eq_ignore_ascii_case(name))
        {
            return Ok(Some(entry.path()));
        }
    }
    Ok(None)
}

/// `(unit ID, model, firmware)` from `GarminDevice.xml`: the root's `<Id>` child and
/// `<Model><Description>` plus optional `<Model><SoftwareVersion>`.
fn parse_device_xml(text: &str) -> Option<(u32, String, Option<String>)> {
    let doc = Document::parse(text).ok()?;
    let device = doc.root_element();
    let unit_id = child(device, "Id")?.text()?.trim().parse::<u32>().ok()?;
    let model_node = child(device, "Model")?;
    let model = child(model_node, "Description")?.text()?.trim().to_owned();
    if model.is_empty() {
        return None;
    }
    let firmware = child(model_node, "SoftwareVersion")
        .and_then(|n| n.text())
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty());
    Some((unit_id, model, firmware))
}

fn child<'a, 'input>(node: Node<'a, 'input>, name: &str) -> Option<Node<'a, 'input>> {
    node.children()
        .find(|n| n.is_element() && n.tag_name().name() == name)
}

/// A refused read of a watch file as [`Error::VolumeAccessDenied`]; any other error is
/// returned unchanged. For reads of watch files done outside this module (import hashing).
#[must_use]
pub fn watch_error(error: Error) -> Error {
    match error {
        Error::Io(error) => access_error(error),
        other => other,
    }
}

/// [`Error::VolumeAccessDenied`] for a refused read, else [`Error::Io`].
pub(crate) fn access_error(error: io::Error) -> Error {
    if error.kind() == io::ErrorKind::PermissionDenied {
        Error::VolumeAccessDenied
    } else {
        Error::Io(error)
    }
}

#[cfg(test)]
#[path = "mod_tests.rs"]
mod tests;
