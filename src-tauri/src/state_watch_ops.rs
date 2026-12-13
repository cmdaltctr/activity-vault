//! Watch backup, restore, and transfer state operations (change `add-watch-backup-and-transfer`).

use std::path::PathBuf;
use std::time::Duration;

use vault_core::logging::LogLevel;
use vault_core::profiles::Profile;
use vault_core::watch::export::{SnapshotExportOutcome, export_snapshot_zip};
use vault_core::watch::restore::{
    ActivityRestoreOutcome, RestoreGroup, RestoreOutcome, RestorePlan,
    execute_restore_with_progress, plan_restore, restore_activities_to_watch_with_progress,
};
use vault_core::watch::snapshot::{
    SnapshotSummary, SnapshotVerification, delete_snapshot, list_snapshots,
    take_snapshot_with_progress, verify_snapshot,
};
use vault_core::watch::write::{WriteBatch, WriteFile, WriteKind, WriteOutcome, write_to_newfiles};
use vault_core::watch::{MountedWatch, WatchProgress, find_watches};
use vault_core::{Error, Uuid};

use super::AppState;
use crate::error::CommandError;

impl AppState {
    /// Lists snapshots for `unit_id` under the open profile, newest first.
    pub fn list_watch_snapshots(&self, unit_id: u32) -> Result<Vec<SnapshotSummary>, CommandError> {
        let profile_id = self.open_profile_id()?;
        let dir = self.paths.watch_unit_backups_dir(profile_id, unit_id);
        Ok(list_snapshots(&dir)?)
    }

    /// Takes a manual full snapshot of owned mounted watch `unit_id` immediately.
    pub fn take_watch_snapshot<P: FnMut(WatchProgress)>(
        &self,
        unit_id: u32,
        on_progress: P,
    ) -> Result<SnapshotSummary, CommandError> {
        let _work = self.guard.start_work()?;
        let profile_id = self.open_profile_id()?;
        self.ensure_owns_watch(profile_id, unit_id)?;
        let _lease = self.watch_queue.acquire(unit_id)?;
        let watch = self.mounted_watch(unit_id)?;
        let dir = self.paths.watch_unit_backups_dir(profile_id, unit_id);
        let summary =
            take_snapshot_with_progress(&watch.volume, &dir, Duration::ZERO, on_progress)?;
        self.log(
            LogLevel::Info,
            "watch",
            "Watch backup snapshot created",
            Some(serde_json::json!({ "files": summary.file_count, "bytes": summary.total_bytes })),
        );
        Ok(summary)
    }

    /// Saves a watch snapshot as a `.zip` file chosen through the native save dialog.
    pub fn export_watch_snapshot(
        &self,
        unit_id: u32,
        snapshot_id: &str,
    ) -> Result<Option<SnapshotExportOutcome>, CommandError> {
        let profile_id = self.open_profile_id()?;
        let snap_dir = self.snapshot_dir(profile_id, unit_id, snapshot_id)?;
        if !snap_dir.is_dir() || !snap_dir.join("snapshot.json").is_file() {
            return Err(
                Error::NotFound("Selected watch snapshot could not be found.".into()).into(),
            );
        }
        let suggested = format!("watch-{unit_id}-{snapshot_id}.zip");
        let Some(dest_zip) = (self.save_picker)(&suggested) else {
            return Ok(None);
        };
        Ok(Some(export_snapshot_zip(&snap_dir, &dest_zip)?))
    }

    /// Re-verifies every file of `snapshot_id` for `unit_id` against `SHA256SUMS`.
    pub fn verify_watch_snapshot(
        &self,
        unit_id: u32,
        snapshot_id: &str,
    ) -> Result<SnapshotVerification, CommandError> {
        let profile_id = self.open_profile_id()?;
        let snap_dir = self.snapshot_dir(profile_id, unit_id, snapshot_id)?;
        Ok(verify_snapshot(&snap_dir)?)
    }

    /// Moves `snapshot_id` for `unit_id` to the macOS Bin after checking update and watch guards.
    pub fn delete_watch_snapshot(
        &self,
        unit_id: u32,
        snapshot_id: &str,
    ) -> Result<(), CommandError> {
        let _work = self.guard.start_work()?;
        let profile_id = self.open_profile_id()?;
        let snap_dir = self.snapshot_dir(profile_id, unit_id, snapshot_id)?;
        let _lease = self.watch_queue.acquire(unit_id)?;
        delete_snapshot(&snap_dir)?;
        self.log(
            LogLevel::Info,
            "watch",
            "Watch backup snapshot moved to Bin",
            None,
        );
        Ok(())
    }

    /// Toggles automatic daily snapshot on mount for an owned watch.
    pub fn set_watch_auto_backup(
        &self,
        profile_id: Uuid,
        unit_id: u32,
        enabled: bool,
    ) -> Result<Profile, CommandError> {
        Ok(self
            .store
            .set_watch_auto_backup(profile_id, unit_id, enabled)?)
    }

    /// Previews which files will be copied when restoring `groups` from `snapshot_id`.
    pub fn plan_watch_restore(
        &self,
        unit_id: u32,
        snapshot_id: &str,
        groups: &[RestoreGroup],
    ) -> Result<RestorePlan, CommandError> {
        let profile_id = self.open_profile_id()?;
        let snap_dir = self.snapshot_dir(profile_id, unit_id, snapshot_id)?;
        let watch = self.mounted_watch(unit_id)?;
        Ok(plan_restore(&watch.volume, &snap_dir, groups)?)
    }

    /// Copies verified restore groups from `snapshot_id` into `GARMIN/NEWFILES`.
    pub fn restore_watch_snapshot<P: FnMut(WatchProgress)>(
        &self,
        unit_id: u32,
        snapshot_id: &str,
        groups: &[RestoreGroup],
        on_progress: P,
    ) -> Result<RestoreOutcome, CommandError> {
        let _work = self.guard.start_work()?;
        let profile_id = self.open_profile_id()?;
        self.ensure_owns_watch(profile_id, unit_id)?;
        let snap_dir = self.snapshot_dir(profile_id, unit_id, snapshot_id)?;
        let _lease = self.watch_queue.acquire(unit_id)?;
        let watch = self.mounted_watch(unit_id)?;
        Ok(execute_restore_with_progress(
            &watch.volume,
            &snap_dir,
            groups,
            on_progress,
        )?)
    }

    /// Restores selected archived activity hashes into `GARMIN/NEWFILES` (experimental).
    pub fn restore_watch_activities<P: FnMut(WatchProgress)>(
        &self,
        unit_id: u32,
        activity_ids: &[i64],
        on_progress: P,
    ) -> Result<ActivityRestoreOutcome, CommandError> {
        let _work = self.guard.start_work()?;
        if activity_ids.is_empty() {
            return Err(
                Error::InvalidInput("Select at least one activity to restore.".into()).into(),
            );
        }
        let profile_id = self.open_profile_id()?;
        self.ensure_owns_watch(profile_id, unit_id)?;
        let hashes = self.archived_hashes_for_ids(activity_ids)?;
        let _lease = self.watch_queue.acquire(unit_id)?;
        let watch = self.mounted_watch(unit_id)?;
        let archive_dir = self.paths.archive_dir(profile_id);
        Ok(restore_activities_to_watch_with_progress(
            &watch.volume,
            &archive_dir,
            &hashes,
            on_progress,
        )?)
    }

    /// Writes an encoded course or workout `.fit` buffer into `GARMIN/NEWFILES`.
    pub fn send_fit_to_watch(
        &self,
        unit_id: u32,
        kind: WriteKind,
        name: String,
        bytes: Vec<u8>,
    ) -> Result<WriteOutcome, CommandError> {
        self.send_fit_batch_to_watch(unit_id, kind, vec![WriteFile { name, bytes }])
    }

    /// Writes encoded `.fit` buffers into `GARMIN/NEWFILES` as one batch: one free-space
    /// check (batch + 2 MB) and one watch lease for all files (ADR-011, ADR-025).
    pub fn send_fit_batch_to_watch(
        &self,
        unit_id: u32,
        kind: WriteKind,
        files: Vec<WriteFile>,
    ) -> Result<WriteOutcome, CommandError> {
        let _work = self.guard.start_work()?;
        let profile_id = self.open_profile_id()?;
        self.ensure_owns_watch(profile_id, unit_id)?;
        let _lease = self.watch_queue.acquire(unit_id)?;
        let watch = self.mounted_watch(unit_id)?;
        Ok(write_to_newfiles(
            &watch.volume,
            &WriteBatch { kind, files },
        )?)
    }

    fn open_profile_id(&self) -> Result<Uuid, CommandError> {
        let sessions = self.lock_sessions()?;
        let open = sessions.open.as_ref().ok_or_else(super::no_open_profile)?;
        Ok(open.id)
    }

    fn ensure_owns_watch(&self, profile_id: Uuid, unit_id: u32) -> Result<(), CommandError> {
        let profile = self.store.get(profile_id)?;
        if profile.watches.iter().any(|w| w.unit_id == unit_id) {
            return Ok(());
        }
        Err(Error::InvalidInput(
            "Link this watch to the profile before backing up or writing to it.".into(),
        )
        .into())
    }

    fn mounted_watch(&self, unit_id: u32) -> Result<MountedWatch, CommandError> {
        find_watches(&self.volumes_root)?
            .into_iter()
            .find(|w| w.unit_id == unit_id)
            .ok_or_else(|| Error::NotFound("Plug in your watch and try again.".into()).into())
    }

    fn snapshot_dir(
        &self,
        profile_id: Uuid,
        unit_id: u32,
        snapshot_id: &str,
    ) -> Result<PathBuf, CommandError> {
        let invalid = snapshot_id.is_empty()
            || snapshot_id == "."
            || snapshot_id == ".."
            || snapshot_id.contains('/')
            || snapshot_id.contains('\\')
            || snapshot_id.contains('\0');
        if invalid {
            return Err(Error::InvalidInput("Snapshot ID is not valid.".into()).into());
        }
        Ok(self
            .paths
            .watch_unit_backups_dir(profile_id, unit_id)
            .join(snapshot_id))
    }

    fn archived_hashes_for_ids(&self, activity_ids: &[i64]) -> Result<Vec<String>, CommandError> {
        self.with_open(|conn| {
            let mut hashes = Vec::with_capacity(activity_ids.len());
            for &id in activity_ids {
                hashes.push(vault_core::queries::activity_file_sha256(conn, id)?);
            }
            Ok(hashes)
        })
    }
}
