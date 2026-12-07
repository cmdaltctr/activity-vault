//! Watch `FIT_TYPE_7` schedule capability checks and read-only `SCHEDULE.FIT` reading
//! (ADR-018, task 2.3, design D4).
//!
//! **Read only.** Nothing here creates, writes, renames or deletes anything on a watch volume.

use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};

use roxmltree::{Document, Node};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{access_error, child, find_child};
use crate::{Error, Result};

/// Defensive upper bound when reading `GarminDevice.xml` or `GARMIN/SCHEDULE/SCHEDULE.FIT` (16 MB).
pub const MAX_WATCH_SCHEDULE_BYTES: u64 = 16 * 1024 * 1024;

/// Whether a mounted watch declares `FIT_TYPE_7` schedule input support via `GARMIN/NEWFILES`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct WatchScheduleSupport {
    pub supported: bool,
    pub reason: Option<String>,
    pub has_existing_schedule: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum FitType7Status {
    Supported,
    InvalidXml,
    MissingFitType7,
    MissingNewfilesInput,
}

enum WatchDirState {
    Ready(PathBuf),
    Unsupported(&'static str),
}

/// Returns `true` when `GarminDevice.xml` declares a `FIT_TYPE_7` `<DataType>` with an
/// `InputToUnit` `<File>` targeting `GARMIN/NEWFILES`.
#[must_use]
pub fn xml_supports_fit_type_7(xml: &str) -> bool {
    inspect_fit_type_7(xml) == FitType7Status::Supported
}

/// Checks whether the watch mounted at `volume` supports `FIT_TYPE_7` calendar schedules and
/// whether `GARMIN/SCHEDULE/SCHEDULE.FIT` already exists on it.
///
/// # Errors
/// Returns [`Error::InvalidInput`] if any inspected path is a symbolic link or exceeds
/// [`MAX_WATCH_SCHEDULE_BYTES`], [`Error::VolumeAccessDenied`] on permission errors, or
/// [`Error::Io`] on other I/O failures.
pub fn watch_schedule_support(volume: &Path) -> Result<WatchScheduleSupport> {
    let garmin = match resolve_garmin_dir(volume)? {
        WatchDirState::Ready(dir) => dir,
        WatchDirState::Unsupported(reason) => {
            return Ok(WatchScheduleSupport {
                supported: false,
                reason: Some(reason.into()),
                has_existing_schedule: false,
            });
        }
    };
    let has_existing_schedule = resolve_schedule_file(&garmin)?.is_some();
    let Some(xml_path) = resolve_device_xml(&garmin)? else {
        return Ok(WatchScheduleSupport {
            supported: false,
            reason: Some("GarminDevice.xml is missing from this watch.".into()),
            has_existing_schedule,
        });
    };
    let raw = read_bounded(&xml_path, MAX_WATCH_SCHEDULE_BYTES, "GarminDevice.xml")?;
    let Ok(xml) = String::from_utf8(raw) else {
        return Ok(WatchScheduleSupport {
            supported: false,
            reason: Some("GarminDevice.xml on this watch could not be parsed.".into()),
            has_existing_schedule,
        });
    };
    Ok(support_from_status(
        inspect_fit_type_7(&xml),
        has_existing_schedule,
    ))
}

/// Reads `GARMIN/SCHEDULE/SCHEDULE.FIT` from `volume` without modifying the watch.
/// Returns `Ok(None)` when the schedule folder or file is absent.
///
/// # Errors
/// Returns [`Error::InvalidInput`] if any inspected path is a symbolic link or the file exceeds
/// [`MAX_WATCH_SCHEDULE_BYTES`], [`Error::VolumeAccessDenied`] on permission errors, or
/// [`Error::Io`] on other I/O failures.
pub fn read_watch_schedule(volume: &Path) -> Result<Option<Vec<u8>>> {
    let WatchDirState::Ready(garmin) = resolve_garmin_dir(volume)? else {
        return Ok(None);
    };
    let Some(schedule_file) = resolve_schedule_file(&garmin)? else {
        return Ok(None);
    };
    read_bounded(
        &schedule_file,
        MAX_WATCH_SCHEDULE_BYTES,
        "GARMIN/SCHEDULE/SCHEDULE.FIT",
    )
    .map(Some)
}

fn support_from_status(
    status: FitType7Status,
    has_existing_schedule: bool,
) -> WatchScheduleSupport {
    match status {
        FitType7Status::Supported => WatchScheduleSupport {
            supported: true,
            reason: None,
            has_existing_schedule,
        },
        FitType7Status::InvalidXml => WatchScheduleSupport {
            supported: false,
            reason: Some("GarminDevice.xml on this watch could not be parsed.".into()),
            has_existing_schedule,
        },
        FitType7Status::MissingFitType7 => WatchScheduleSupport {
            supported: false,
            reason: Some(
                "This watch does not declare FIT_TYPE_7 training calendar support in GarminDevice.xml."
                    .into(),
            ),
            has_existing_schedule,
        },
        FitType7Status::MissingNewfilesInput => WatchScheduleSupport {
            supported: false,
            reason: Some(
                "This watch's FIT_TYPE_7 entry in GarminDevice.xml does not accept files in GARMIN/NEWFILES."
                    .into(),
            ),
            has_existing_schedule,
        },
    }
}

fn inspect_fit_type_7(xml: &str) -> FitType7Status {
    let Ok(doc) = Document::parse(xml) else {
        return FitType7Status::InvalidXml;
    };
    let mut found_fit_type_7 = false;
    for node in doc.root_element().descendants() {
        if node.tag_name().name() != "DataType" {
            continue;
        }
        let is_fit_type_7 = child(node, "Name")
            .and_then(|n| n.text())
            .is_some_and(|text| text.trim().eq_ignore_ascii_case("FIT_TYPE_7"));
        if !is_fit_type_7 {
            continue;
        }
        found_fit_type_7 = true;
        if has_newfiles_input(node) {
            return FitType7Status::Supported;
        }
    }
    if found_fit_type_7 {
        FitType7Status::MissingNewfilesInput
    } else {
        FitType7Status::MissingFitType7
    }
}

fn has_newfiles_input(data_type: Node<'_, '_>) -> bool {
    data_type
        .children()
        .filter(|n| n.tag_name().name() == "File")
        .any(file_targets_newfiles_input)
}

fn file_targets_newfiles_input(file_node: Node<'_, '_>) -> bool {
    let is_input = child(file_node, "TransferDirection")
        .and_then(|n| n.text())
        .is_some_and(|text| text.trim().eq_ignore_ascii_case("InputToUnit"));
    if !is_input {
        return false;
    }
    child(file_node, "Location")
        .and_then(|loc| child(loc, "Path"))
        .and_then(|path| path.text())
        .is_some_and(is_garmin_newfiles_path)
}

fn is_garmin_newfiles_path(raw: &str) -> bool {
    let trimmed = raw.trim().trim_matches(|c| c == '/' || c == '\\');
    let mut parts = trimmed.split(['/', '\\']);
    let first = parts.next();
    let second = parts.next();
    let rest = parts.next();
    first.is_some_and(|p| p.eq_ignore_ascii_case("GARMIN"))
        && second.is_some_and(|p| p.eq_ignore_ascii_case("NEWFILES"))
        && rest.is_none()
}

fn resolve_garmin_dir(volume: &Path) -> Result<WatchDirState> {
    let meta = match fs::symlink_metadata(volume) {
        Ok(meta) => meta,
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            return Ok(WatchDirState::Unsupported(
                "The watch volume is not mounted.",
            ));
        }
        Err(error) => return Err(access_error(error)),
    };
    if meta.file_type().is_symlink() {
        return Err(Error::InvalidInput(
            "Refusing to read because the watch volume is a symbolic link.".into(),
        ));
    }
    if !meta.is_dir() {
        return Ok(WatchDirState::Unsupported(
            "The watch path is not a folder.",
        ));
    }
    let Some(garmin) = find_child(volume, "GARMIN").map_err(access_error)? else {
        return Ok(WatchDirState::Unsupported(
            "The watch has no GARMIN folder.",
        ));
    };
    let garmin_meta = fs::symlink_metadata(&garmin).map_err(access_error)?;
    if garmin_meta.file_type().is_symlink() {
        return Err(Error::InvalidInput(
            "Refusing to read because the GARMIN folder is a symbolic link.".into(),
        ));
    }
    if !garmin_meta.is_dir() {
        return Ok(WatchDirState::Unsupported(
            "The watch has no GARMIN folder.",
        ));
    }
    Ok(WatchDirState::Ready(garmin))
}

fn resolve_device_xml(garmin: &Path) -> Result<Option<PathBuf>> {
    let Some(xml_path) = find_child(garmin, "GarminDevice.xml").map_err(access_error)? else {
        return Ok(None);
    };
    let xml_meta = fs::symlink_metadata(&xml_path).map_err(access_error)?;
    if xml_meta.file_type().is_symlink() {
        return Err(Error::InvalidInput(
            "Refusing to read because GarminDevice.xml is a symbolic link.".into(),
        ));
    }
    if !xml_meta.is_file() {
        return Ok(None);
    }
    Ok(Some(xml_path))
}

fn resolve_schedule_file(garmin: &Path) -> Result<Option<PathBuf>> {
    let Some(schedule_dir) = find_child(garmin, "SCHEDULE").map_err(access_error)? else {
        return Ok(None);
    };
    let dir_meta = fs::symlink_metadata(&schedule_dir).map_err(access_error)?;
    if dir_meta.file_type().is_symlink() {
        return Err(Error::InvalidInput(
            "Refusing to read because the GARMIN/SCHEDULE folder is a symbolic link.".into(),
        ));
    }
    if !dir_meta.is_dir() {
        return Ok(None);
    }
    let Some(schedule_file) = find_child(&schedule_dir, "SCHEDULE.FIT").map_err(access_error)?
    else {
        return Ok(None);
    };
    let file_meta = fs::symlink_metadata(&schedule_file).map_err(access_error)?;
    if file_meta.file_type().is_symlink() {
        return Err(Error::InvalidInput(
            "Refusing to read because GARMIN/SCHEDULE/SCHEDULE.FIT is a symbolic link.".into(),
        ));
    }
    if !file_meta.is_file() {
        return Ok(None);
    }
    Ok(Some(schedule_file))
}

fn read_bounded(path: &Path, max_bytes: u64, label: &str) -> Result<Vec<u8>> {
    let file = fs::File::open(path).map_err(access_error)?;
    let mut bytes = Vec::new();
    file.take(max_bytes + 1)
        .read_to_end(&mut bytes)
        .map_err(access_error)?;
    if bytes.len() as u64 > max_bytes {
        return Err(Error::InvalidInput(format!(
            "{label} is larger than the 16 MB safety limit."
        )));
    }
    Ok(bytes)
}

#[cfg(test)]
#[path = "schedule_tests.rs"]
mod tests;
