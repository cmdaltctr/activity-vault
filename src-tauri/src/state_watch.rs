//! The watch poll in the app state (task 5.6, design D5; auto-backup task 3.3, design D4).

use std::sync::Arc;
use std::time::{Duration, Instant};

use vault_core::Uuid;
use vault_core::watch::poll::{WatchStatus, count_unseen};
use vault_core::watch::snapshot::{has_snapshot_for_date, take_snapshot, utc_date_today};
use vault_core::watch::{find_watches, watch_fit_files};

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
                listed.extend(files);
                found.push((watch, hashes));
            }
            cache.keep_only(&listed);
        }
        self.watch_queue
            .sync_mounted(&mounted_ids, Instant::now())?;
        found
            .into_iter()
            .map(|(watch, hashes)| {
                let owner = self.store.owner_of(watch.unit_id)?;
                Ok(WatchStatus {
                    unit_id: watch.unit_id,
                    model: watch.model,
                    owner_id: owner.map(|id| id.hyphenated().to_string()),
                    new_files: self.with_open(|conn| count_unseen(conn, &hashes))?,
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
