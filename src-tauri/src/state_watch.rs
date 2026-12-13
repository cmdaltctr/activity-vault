//! The watch poll in the app state (task 5.6, design D5; auto-backup task 3.3, design D4).

use std::sync::Arc;
use std::time::{Duration, Instant};

use vault_core::logging::{LogLevel, append_log};
use vault_core::watch::poll::{WatchStatus, count_unseen};
use vault_core::watch::snapshot::{has_snapshot_for_date, take_snapshot, utc_date_today};
use vault_core::watch::{find_watches, watch_fit_files};
use vault_core::{Error, Uuid};

use super::AppState;
use crate::error::CommandError;

impl AppState {
    /// Lists mounted watches for the open profile and clears unmount state in `watch_queue`.
    ///
    /// # Errors
    /// `invalid_input` when no profile is open; `volume_access_denied` when macOS refuses
    /// access to a watch; `io` when a watch cannot be read; `sqlite`, `json`, `internal`.
    pub fn detect_watches(&self) -> Result<Vec<WatchStatus>, CommandError> {
        self.with_open(|_| Ok(()))?;
        let mut found = Vec::new();
        let mut mounted_ids = Vec::new();
        {
            let mut cache = self
                .hash_cache
                .lock()
                .map_err(|_| CommandError::internal())?;
            let mut listed = Vec::new();
            for watch in find_watches(&self.volumes_root)? {
                mounted_ids.push(watch.unit_id);
                let files = watch_fit_files(&watch.activity_dir)?;
                let hashes = cache.hashes(&files)?;
                // `watch_fit_files` lists the activity folder first, then monitoring.
                let activities = files
                    .iter()
                    .filter(|file| file.parent() == Some(watch.activity_dir.as_path()))
                    .count();
                listed.extend(files);
                found.push((watch, hashes, activities));
            }
            cache.keep_only(&listed);
        }
        self.watch_queue
            .sync_mounted(&mounted_ids, Instant::now())?;
        found
            .into_iter()
            .map(|(watch, hashes, activities)| {
                let owner = self.store.owner_of(watch.unit_id)?;
                let monitoring = hashes.get(activities..).unwrap_or_default();
                let new_monitoring_files = self.with_open(|conn| count_unseen(conn, monitoring))?;
                Ok(WatchStatus {
                    unit_id: watch.unit_id,
                    model: watch.model,
                    owner_id: owner.map(|id| id.hyphenated().to_string()),
                    new_files: self.with_open(|conn| count_unseen(conn, &hashes))?,
                    new_monitoring_files,
                })
            })
            .collect()
    }

    /// Runs [`AppState::detect_watches`] and schedules a once-per-day automatic snapshot in the
    /// background when enabled for an owned mounted watch.
    pub fn detect_watches_with_auto_backup(
        self: &Arc<Self>,
    ) -> Result<Vec<WatchStatus>, CommandError> {
        let statuses = self.detect_watches()?;
        let Some((open_id, auto_units)) = self.open_auto_backup_watches()? else {
            return Ok(statuses);
        };
        let now = Instant::now();
        for status in &statuses {
            if !auto_units.contains(&status.unit_id) {
                continue;
            }
            let unit_id = status.unit_id;
            let dir = self.paths.watch_unit_backups_dir(open_id, unit_id);
            let today = utc_date_today();
            if has_snapshot_for_date(&dir, &today).unwrap_or(false) {
                continue;
            }
            let Some(remaining) =
                self.watch_queue
                    .claim_auto_backup(unit_id, self.watch_mount_delay, now)?
            else {
                continue;
            };
            let state = Arc::clone(self);
            std::thread::spawn(move || {
                let _ = state.run_auto_backup(open_id, unit_id, remaining);
            });
        }
        Ok(statuses)
    }

    /// Executes the claimed automatic daily snapshot after waiting `remaining_delay`.
    pub fn run_auto_backup(
        &self,
        profile_id: Uuid,
        unit_id: u32,
        remaining_delay: Duration,
    ) -> Result<bool, CommandError> {
        if !remaining_delay.is_zero() {
            std::thread::sleep(remaining_delay);
        }
        let Ok(_work) = self.guard.start_work() else {
            return Ok(false);
        };
        let _lease = self.watch_queue.acquire(unit_id)?;
        let still_open = self
            .lock_sessions()?
            .open
            .as_ref()
            .is_some_and(|p| p.id == profile_id);
        if !still_open {
            return Ok(false);
        }
        let enabled = self.store.get(profile_id).ok().is_some_and(|p| {
            p.watches
                .iter()
                .any(|w| w.unit_id == unit_id && w.auto_backup)
        });
        if !enabled {
            return Ok(false);
        }
        let dir = self.paths.watch_unit_backups_dir(profile_id, unit_id);
        let today = utc_date_today();
        if has_snapshot_for_date(&dir, &today)? {
            return Ok(false);
        }
        let Some(watch) = find_watches(&self.volumes_root)?
            .into_iter()
            .find(|w| w.unit_id == unit_id)
        else {
            return Ok(false);
        };
        take_snapshot(&watch.volume, &dir, Duration::ZERO)?;
        Ok(true)
    }

    /// Safely ejects a mounted Garmin watch volume via macOS `diskutil eject` after confirming
    /// no backup, restore, import or sync job holds a lease on `unit_id`.
    ///
    /// # Errors
    /// `invalid_input` when another watch job is running; `not_found` when the watch is not
    /// mounted; `volume_access_denied` or `io` when ejecting fails.
    pub fn eject_watch(&self, unit_id: u32) -> Result<(), CommandError> {
        let Some(_lease) = self.watch_queue.try_acquire(unit_id)? else {
            return Err(Error::InvalidInput(
                "Wait for the current watch operation to finish before ejecting.".into(),
            )
            .into());
        };
        let watch = find_watches(&self.volumes_root)?
            .into_iter()
            .find(|w| w.unit_id == unit_id)
            .ok_or_else(|| Error::NotFound("The watch is not connected.".into()))?;
        eject_volume(&watch.volume)?;
        append_log(
            &self.paths.log_file(),
            LogLevel::Info,
            "watch",
            "Watch volume ejected",
            None,
        );
        Ok(())
    }

    fn open_auto_backup_watches(&self) -> Result<Option<(Uuid, Vec<u32>)>, CommandError> {
        let open_id = {
            let sessions = self.lock_sessions()?;
            let Some(open) = sessions.open.as_ref() else {
                return Ok(None);
            };
            open.id
        };
        let profile = self.store.get(open_id)?;
        let units = profile
            .watches
            .into_iter()
            .filter(|w| w.auto_backup)
            .map(|w| w.unit_id)
            .collect();
        Ok(Some((open_id, units)))
    }
}

#[cfg(target_os = "macos")]
fn eject_volume(volume: &std::path::Path) -> Result<(), CommandError> {
    let status = std::process::Command::new("/usr/sbin/diskutil")
        .arg("eject")
        .arg(volume)
        .status()
        .map_err(|err| CommandError::from(Error::from(err)))?;
    if status.success() {
        Ok(())
    } else {
        Err(CommandError::from(Error::Io(std::io::Error::other(
            "Could not eject the watch. Close any Finder windows using it and try again.",
        ))))
    }
}

#[cfg(not(target_os = "macos"))]
fn eject_volume(_volume: &std::path::Path) -> Result<(), CommandError> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use vault_core::Uuid;
    use vault_core::paths::VaultPaths;

    use crate::state::AppState;

    #[test]
    fn eject_watch_refuses_while_job_is_running_or_when_unmounted() {
        let root = std::env::temp_dir().join(format!("av-eject-test-{}", Uuid::new_v4()));
        let mut state = AppState::new(VaultPaths::new(root.join("vault")));
        state.volumes_root = root.join("volumes");

        // Disconnected watch returns not_found before touching diskutil.
        let missing = state.eject_watch(99).unwrap_err();
        assert_eq!(missing.kind(), "not_found");

        // Active watch lease returns invalid_input before touching diskutil.
        let _lease = state.watch_queue.acquire(99).unwrap();
        let busy = state.eject_watch(99).unwrap_err();
        assert_eq!(busy.kind(), "invalid_input");
    }
}
