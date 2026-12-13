//! Two-way sync between local storage and `~/Library/Mobile Documents/com~apple~CloudDocs/Activity Vault/`.

use std::fs::{self, File};
use std::path::{Path, PathBuf};

use serde::Serialize;
use ts_rs::TS;
use uuid::Uuid;

use super::merge::merge;
use super::settings::load_icloud_settings;
use crate::archive::{archive_path_kind, sha256_hex, split_archive_name, write_archive_kind};
use crate::logging::{LogLevel, append_log};
use crate::paths::VaultPaths;
use crate::profiles::{ProfileStore, store};
use crate::watch::snapshot::{SnapshotStatus, verify_snapshot};
use crate::{Error, Result};

/// Current availability, settings, and item counts in `iCloud Drive/Activity Vault`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct IcloudSyncStatus {
    pub available: bool,
    pub enabled: bool,
    pub auto_sync: bool,
    pub has_backup_folder: bool,
    pub remote_profiles: usize,
    pub remote_archive_files: usize,
    pub remote_snapshots: usize,
}

/// Counts of items transferred in one sync run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct IcloudSyncOutcome {
    pub profiles_pushed: usize,
    pub profiles_pulled: usize,
    pub archives_pushed: usize,
    pub archives_pulled: usize,
    pub snapshots_pushed: usize,
    pub snapshots_pulled: usize,
    /// Hyphenated profile IDs that received new archive files and should rebuild `activities.db`.
    pub profiles_needing_rebuild: Vec<String>,
}

/// Checks whether iCloud Drive is present and summarises any existing `Activity Vault` backup folder.
///
/// # Errors
/// [`Error::Json`] or [`Error::Io`] if an existing remote manifest cannot be read.
pub fn icloud_status(paths: &VaultPaths) -> Result<IcloudSyncStatus> {
    let settings = load_icloud_settings(paths)?;
    if !paths.icloud_drive_dir().is_dir() {
        return Ok(IcloudSyncStatus {
            available: false,
            enabled: settings.enabled,
            auto_sync: settings.auto_sync,
            has_backup_folder: false,
            remote_profiles: 0,
            remote_archive_files: 0,
            remote_snapshots: 0,
        });
    }
    let vault = paths.icloud_vault_dir();
    if !vault.is_dir() {
        return Ok(IcloudSyncStatus {
            available: true,
            enabled: settings.enabled,
            auto_sync: settings.auto_sync,
            has_backup_folder: false,
            remote_profiles: 0,
            remote_archive_files: 0,
            remote_snapshots: 0,
        });
    }
    let profiles = store::load(&vault.join("profiles.json"))?;
    let (remote_archive_files, remote_snapshots) = count_remote_items(&vault.join("profiles"))?;
    Ok(IcloudSyncStatus {
        available: true,
        enabled: settings.enabled,
        auto_sync: settings.auto_sync,
        has_backup_folder: true,
        remote_profiles: profiles.len(),
        remote_archive_files,
        remote_snapshots,
    })
}

/// Two-way syncs `profiles.json`, SHA-256 archives, and verified snapshots with iCloud Drive.
///
/// Never reads or writes SQLite database files. Pulled profiles keep `agentAccess = off`.
/// Deletes and watch moves made on either Mac carry over (ADR-026). The local merge runs
/// under `store`'s lock, so it never overwrites a change made by another command; the
/// iCloud copy is read before the lock is taken and written after it is released.
///
/// `on_removed` is called, outside the lock, with each profile that left this Mac's list
/// because another Mac deleted it. The app closes it and moves its folder to the Bin. The
/// sync itself never deletes a folder, and never deletes iCloud archive files.
///
/// An archive file that fails its SHA-256 check is never copied. The run carries on with
/// the other files and profiles and logs how many it refused.
///
/// # Errors
/// [`Error::InvalidInput`] if iCloud Drive sync is disabled; [`Error::NotFound`] if iCloud Drive
/// is missing; [`Error::Io`] / [`Error::Json`] on filesystem or manifest failures.
pub fn sync_with_icloud(
    store: &ProfileStore,
    mut on_removed: impl FnMut(Uuid),
) -> Result<IcloudSyncOutcome> {
    let paths = store.paths();
    if !load_icloud_settings(paths)?.enabled {
        return Err(Error::InvalidInput(
            "iCloud Drive sync is disabled. Enable it in Settings to sync.".into(),
        ));
    }
    if !paths.icloud_drive_dir().is_dir() {
        return Err(Error::NotFound(
            "iCloud Drive is not available on this Mac. Sign in to iCloud Drive in System Settings first."
                .into(),
        ));
    }
    let vault = paths.icloud_vault_dir();
    fs::create_dir_all(&vault)?;

    let remote_path = vault.join("profiles.json");
    let remote_before = store::load_file(&remote_path)?;
    let merged = store.update_file(|local| Ok(merge(local, &remote_before)))?;
    for id in &merged.removed {
        on_removed(*id);
    }
    if merged.remote != remote_before {
        store::save_file(&remote_path, &merged.remote)?;
    }

    let mut outcome = IcloudSyncOutcome {
        profiles_pushed: merged.pushed,
        profiles_pulled: merged.pulled,
        archives_pushed: 0,
        archives_pulled: 0,
        snapshots_pushed: 0,
        snapshots_pulled: 0,
        profiles_needing_rebuild: Vec::new(),
    };
    let mut damaged = 0_usize;
    // Read again, so a profile deleted in the app since the merge gets no new folder.
    for profile in store.list()? {
        sync_profile_data(paths, &vault, profile.id, &mut outcome, &mut damaged)?;
    }
    if damaged > 0 {
        append_log(
            &paths.log_file(),
            LogLevel::Warn,
            "icloud",
            "iCloud sync skipped archive files that failed their checksum",
            Some(serde_json::json!({ "damagedFiles": damaged })),
        );
    }
    Ok(outcome)
}

fn sync_profile_data(
    paths: &VaultPaths,
    vault: &Path,
    id: Uuid,
    outcome: &mut IcloudSyncOutcome,
    damaged: &mut usize,
) -> Result<()> {
    let local_archive = paths.archive_dir(id);
    fs::create_dir_all(&local_archive)?;
    let remote_profile = vault.join("profiles").join(id.hyphenated().to_string());
    let remote_archive = remote_profile.join("archive");

    let pushed = sync_archive_one_way(&local_archive, &remote_archive)?;
    outcome.archives_pushed += pushed.copied;
    let pulled = sync_archive_one_way(&remote_archive, &local_archive)?;
    outcome.archives_pulled += pulled.copied;
    *damaged += pushed.damaged + pulled.damaged;
    if pulled.copied > 0 {
        outcome
            .profiles_needing_rebuild
            .push(id.hyphenated().to_string());
    }

    let local_backups = paths.watch_backups_dir(id);
    let remote_backups = remote_profile.join("watch-backups");
    outcome.snapshots_pushed += sync_snapshots_one_way(&local_backups, &remote_backups)?;
    outcome.snapshots_pulled += sync_snapshots_one_way(&remote_backups, &local_backups)?;
    Ok(())
}

/// What one direction of an archive sync did.
#[derive(Debug, Default, PartialEq, Eq)]
struct ArchiveCopy {
    /// Files copied.
    copied: usize,
    /// Files refused because their bytes do not match their SHA-256 name.
    damaged: usize,
}

/// Copies every archive file (`.fit` and `.json`, ADR-017) that `dst` lacks, after checking
/// its SHA-256. A file that fails the check is counted and left out.
fn sync_archive_one_way(src: &Path, dst: &Path) -> Result<ArchiveCopy> {
    let mut result = ArchiveCopy::default();
    if !src.is_dir() {
        return Ok(result);
    }
    for file_path in list_archive_files(src)? {
        let Some((sha, kind)) = file_path
            .file_name()
            .and_then(|name| name.to_str())
            .and_then(split_archive_name)
        else {
            continue;
        };
        if archive_path_kind(dst, sha, kind)?.is_file() {
            continue;
        }
        let bytes = fs::read(&file_path)?;
        if sha256_hex(&bytes) != sha {
            result.damaged += 1;
            continue;
        }
        fs::create_dir_all(dst)?;
        write_archive_kind(dst, sha, kind, &bytes)?;
        result.copied += 1;
    }
    Ok(result)
}

fn sync_snapshots_one_way(src_root: &Path, dst_root: &Path) -> Result<usize> {
    if !src_root.is_dir() {
        return Ok(0);
    }
    let mut copied = 0_usize;
    for unit_dir in child_dirs(src_root)? {
        let Some(unit_name) = unit_dir.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if unit_name.parse::<u32>().is_err() {
            continue;
        }
        for snap_src in child_dirs(&unit_dir)? {
            let Some(snap_id) = snap_src.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if snap_id.starts_with(".tmp-")
                || !snap_src.join("snapshot.json").is_file()
                || !snap_src.join("SHA256SUMS").is_file()
            {
                continue;
            }
            let snap_dst = dst_root.join(unit_name).join(snap_id);
            if snap_dst.exists() {
                continue;
            }
            if verify_snapshot(&snap_src)?.status != SnapshotStatus::Verified {
                continue;
            }
            copy_verified_snapshot(&snap_src, &snap_dst)?;
            copied += 1;
        }
    }
    Ok(copied)
}

fn copy_verified_snapshot(src: &Path, dst: &Path) -> Result<()> {
    let parent = dst
        .parent()
        .ok_or_else(|| Error::Io(std::io::Error::other("snapshot destination has no parent")))?;
    fs::create_dir_all(parent)?;
    let staging = parent.join(format!(".tmp-{}", Uuid::new_v4()));
    let result = (|| -> Result<()> {
        copy_dir_all(src, &staging)?;
        if verify_snapshot(&staging)?.status != SnapshotStatus::Verified {
            return Err(Error::InvalidInput(
                "A watch snapshot failed checksum verification during sync.".into(),
            ));
        }
        fs::rename(&staging, dst)?;
        File::open(parent)?.sync_all()?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(&staging);
    }
    result
}

fn copy_dir_all(src: &Path, dst: &Path) -> Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        // Skip Finder metadata and iCloud evicted stubs.
        if name_str == ".DS_Store" || name_str.ends_with(".icloud") {
            continue;
        }
        let kind = entry.file_type()?;
        let src_path = entry.path();
        let dst_path = dst.join(&name);
        if kind.is_dir() {
            copy_dir_all(&src_path, &dst_path)?;
        } else if kind.is_file() {
            fs::copy(&src_path, &dst_path)?;
            File::open(&dst_path)?.sync_all()?;
        }
    }
    Ok(())
}

/// Every `<sha>.fit` and `<sha>.json` file in its own two-hex bucket. Temporary and
/// unknown files are left out.
fn list_archive_files(archive_dir: &Path) -> Result<Vec<PathBuf>> {
    let mut out = Vec::new();
    for bucket in child_dirs(archive_dir)? {
        let Some(bname) = bucket.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if bname.len() != 2
            || !bname
                .bytes()
                .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
        {
            continue;
        }
        for entry in fs::read_dir(&bucket)? {
            let entry = entry?;
            if !entry.file_type()?.is_file() {
                continue;
            }
            let name = entry.file_name();
            let in_bucket = name
                .to_str()
                .and_then(split_archive_name)
                .is_some_and(|(sha, _)| sha.starts_with(bname));
            if in_bucket {
                out.push(entry.path());
            }
        }
    }
    Ok(out)
}

fn count_remote_items(profiles_root: &Path) -> Result<(usize, usize)> {
    if !profiles_root.is_dir() {
        return Ok((0, 0));
    }
    let mut archives = 0_usize;
    let mut snapshots = 0_usize;
    for prof in child_dirs(profiles_root)? {
        let Some(name) = prof.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if Uuid::parse_str(name).is_err() {
            continue;
        }
        let archive_dir = prof.join("archive");
        if archive_dir.is_dir() {
            archives += list_archive_files(&archive_dir)?.len();
        }
        let backups_dir = prof.join("watch-backups");
        if backups_dir.is_dir() {
            for unit_dir in child_dirs(&backups_dir)? {
                let Some(u) = unit_dir.file_name().and_then(|n| n.to_str()) else {
                    continue;
                };
                if u.parse::<u32>().is_err() {
                    continue;
                }
                for snap in child_dirs(&unit_dir)? {
                    let Some(sid) = snap.file_name().and_then(|n| n.to_str()) else {
                        continue;
                    };
                    if !sid.starts_with(".tmp-") && snap.join("snapshot.json").is_file() {
                        snapshots += 1;
                    }
                }
            }
        }
    }
    Ok((archives, snapshots))
}

fn child_dirs(dir: &Path) -> Result<Vec<PathBuf>> {
    let mut out = Vec::new();
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        if entry.file_type()?.is_dir() {
            out.push(entry.path());
        }
    }
    out.sort();
    Ok(out)
}

#[cfg(test)]
#[path = "sync_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "sync_merge_tests.rs"]
mod merge_tests;
