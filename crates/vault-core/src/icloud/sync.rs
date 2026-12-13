//! Two-way sync between local storage and `~/Library/Mobile Documents/com~apple~CloudDocs/Activity Vault/`.

use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::path::{Path, PathBuf};

use serde::Serialize;
use ts_rs::TS;
use uuid::Uuid;

use super::settings::load_icloud_settings;
use crate::archive::{archive_path_kind, sha256_hex, split_archive_name, write_archive_kind};
use crate::domain::AgentAccess;
use crate::paths::VaultPaths;
use crate::profiles::{Profile, store};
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
///
/// # Errors
/// [`Error::InvalidInput`] if iCloud Drive sync is disabled; [`Error::NotFound`] if iCloud Drive
/// is missing; [`Error::ArchiveDamaged`] on checksum failure; [`Error::Io`] / [`Error::Json`]
/// on filesystem or manifest failures.
pub fn sync_with_icloud(paths: &VaultPaths) -> Result<IcloudSyncOutcome> {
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

    let local_path = paths.profiles_file();
    let remote_path = vault.join("profiles.json");
    let local_before = store::load(&local_path)?;
    let remote_before = store::load(&remote_path)?;
    let (local_after, remote_after, profiles_pushed, profiles_pulled) =
        merge_profiles(&local_before, &remote_before);

    if local_after != local_before {
        store::save(&local_path, &local_after)?;
    }
    if remote_after != remote_before {
        store::save(&remote_path, &remote_after)?;
    }

    let mut outcome = IcloudSyncOutcome {
        profiles_pushed,
        profiles_pulled,
        archives_pushed: 0,
        archives_pulled: 0,
        snapshots_pushed: 0,
        snapshots_pulled: 0,
        profiles_needing_rebuild: Vec::new(),
    };

    for profile in &local_after {
        sync_profile_data(paths, &vault, profile.id, &mut outcome)?;
    }
    Ok(outcome)
}

fn sync_profile_data(
    paths: &VaultPaths,
    vault: &Path,
    id: Uuid,
    outcome: &mut IcloudSyncOutcome,
) -> Result<()> {
    let local_archive = paths.archive_dir(id);
    fs::create_dir_all(&local_archive)?;
    let remote_profile = vault.join("profiles").join(id.hyphenated().to_string());
    let remote_archive = remote_profile.join("archive");

    outcome.archives_pushed += sync_archive_one_way(&local_archive, &remote_archive)?;
    let pulled = sync_archive_one_way(&remote_archive, &local_archive)?;
    outcome.archives_pulled += pulled;
    if pulled > 0 {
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

fn merge_profiles(
    local: &[Profile],
    remote: &[Profile],
) -> (Vec<Profile>, Vec<Profile>, usize, usize) {
    let local_map: HashMap<Uuid, &Profile> = local.iter().map(|p| (p.id, p)).collect();
    let remote_map: HashMap<Uuid, &Profile> = remote.iter().map(|p| (p.id, p)).collect();

    let mut local_out: Vec<Profile> = local
        .iter()
        .map(|lp| merge_watches(lp, remote_map.get(&lp.id).copied()))
        .collect();
    let mut remote_out: Vec<Profile> = remote
        .iter()
        .map(|rp| merge_watches(rp, local_map.get(&rp.id).copied()))
        .collect();

    let mut pushed = 0_usize;
    let mut pulled = 0_usize;

    for lp in local {
        if !remote_map.contains_key(&lp.id) {
            let mut copy = lp.clone();
            copy.agent_access = AgentAccess::Off;
            copy.agent_write_workouts = false;
            copy.agent_write_routes = false;
            remote_out.push(copy);
            pushed += 1;
        }
    }
    for rp in remote {
        if !local_map.contains_key(&rp.id) {
            let mut copy = rp.clone();
            copy.agent_access = AgentAccess::Off;
            copy.agent_write_workouts = false;
            copy.agent_write_routes = false;
            local_out.push(copy);
            pulled += 1;
        }
    }
    (local_out, remote_out, pushed, pulled)
}

fn merge_watches(target: &Profile, other: Option<&Profile>) -> Profile {
    let Some(other) = other else {
        return target.clone();
    };
    let mut seen: HashSet<u32> = target.watches.iter().map(|w| w.unit_id).collect();
    let mut watches = target.watches.clone();
    for w in &other.watches {
        if seen.insert(w.unit_id) {
            watches.push(w.clone());
        }
    }
    let mut merged = target.clone();
    merged.watches = watches;
    merged
}

/// Copies every archive file (`.fit` and `.json`, ADR-017) that `dst` lacks, after checking
/// its SHA-256. Returns how many files it copied.
fn sync_archive_one_way(src: &Path, dst: &Path) -> Result<usize> {
    if !src.is_dir() {
        return Ok(0);
    }
    let mut copied = 0_usize;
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
            return Err(Error::ArchiveDamaged {
                sha: sha.to_owned(),
            });
        }
        fs::create_dir_all(dst)?;
        write_archive_kind(dst, sha, kind, &bytes)?;
        copied += 1;
    }
    Ok(copied)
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
