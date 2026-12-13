//! Watch backup, restore, and course/workout transfer commands (`add-watch-backup-and-transfer`).

use serde::Deserialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Runtime, State};
use vault_core::profiles::Profile;
use vault_core::watch::WatchProgress;
use vault_core::watch::export::SnapshotExportOutcome;
use vault_core::watch::restore::{
    ActivityRestoreOutcome, RestoreGroup, RestoreOutcome, RestorePlan,
};
use vault_core::watch::snapshot::{SnapshotSummary, SnapshotVerification};
use vault_core::watch::write::{WriteFile, WriteKind, WriteOutcome};

use super::{blocking, parse_id};
use crate::error::CommandError;
use crate::state::SharedState;

#[tauri::command]
pub async fn list_watch_snapshots(
    state: State<'_, SharedState>,
    unit_id: u32,
) -> Result<Vec<SnapshotSummary>, CommandError> {
    blocking(&state, move |s| s.list_watch_snapshots(unit_id)).await
}

#[tauri::command]
pub async fn take_watch_snapshot<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, SharedState>,
    unit_id: u32,
    on_progress: Channel<WatchProgress>,
) -> Result<SnapshotSummary, CommandError> {
    let summary = blocking(&state, move |s| {
        s.take_watch_snapshot(unit_id, |progress| drop(on_progress.send(progress)))
    })
    .await?;
    super::icloud::spawn_auto_sync(&app, state.inner());
    Ok(summary)
}

#[tauri::command]
pub async fn verify_watch_snapshot(
    state: State<'_, SharedState>,
    unit_id: u32,
    snapshot_id: String,
) -> Result<SnapshotVerification, CommandError> {
    blocking(&state, move |s| {
        s.verify_watch_snapshot(unit_id, &snapshot_id)
    })
    .await
}

#[tauri::command]
pub async fn export_watch_snapshot(
    state: State<'_, SharedState>,
    unit_id: u32,
    snapshot_id: String,
) -> Result<Option<SnapshotExportOutcome>, CommandError> {
    blocking(&state, move |s| {
        s.export_watch_snapshot(unit_id, &snapshot_id)
    })
    .await
}

#[tauri::command]
pub async fn delete_watch_snapshot(
    state: State<'_, SharedState>,
    unit_id: u32,
    snapshot_id: String,
) -> Result<(), CommandError> {
    blocking(&state, move |s| {
        s.delete_watch_snapshot(unit_id, &snapshot_id)
    })
    .await
}

#[tauri::command]
pub async fn set_watch_auto_backup(
    state: State<'_, SharedState>,
    id: String,
    unit_id: u32,
    enabled: bool,
) -> Result<Profile, CommandError> {
    let profile_id = parse_id(&id)?;
    blocking(&state, move |s| {
        s.set_watch_auto_backup(profile_id, unit_id, enabled)
    })
    .await
}

#[tauri::command]
pub async fn plan_watch_restore(
    state: State<'_, SharedState>,
    unit_id: u32,
    snapshot_id: String,
    groups: Vec<RestoreGroup>,
) -> Result<RestorePlan, CommandError> {
    blocking(&state, move |s| {
        s.plan_watch_restore(unit_id, &snapshot_id, &groups)
    })
    .await
}

#[tauri::command]
pub async fn restore_watch_snapshot(
    state: State<'_, SharedState>,
    unit_id: u32,
    snapshot_id: String,
    groups: Vec<RestoreGroup>,
    on_progress: Channel<WatchProgress>,
) -> Result<RestoreOutcome, CommandError> {
    blocking(&state, move |s| {
        s.restore_watch_snapshot(unit_id, &snapshot_id, &groups, |progress| {
            drop(on_progress.send(progress));
        })
    })
    .await
}

#[tauri::command]
pub async fn restore_watch_activities(
    state: State<'_, SharedState>,
    unit_id: u32,
    activity_ids: Vec<i64>,
    on_progress: Channel<WatchProgress>,
) -> Result<ActivityRestoreOutcome, CommandError> {
    blocking(&state, move |s| {
        s.restore_watch_activities(unit_id, &activity_ids, |progress| {
            drop(on_progress.send(progress));
        })
    })
    .await
}

#[tauri::command]
pub async fn send_course_to_watch(
    state: State<'_, SharedState>,
    unit_id: u32,
    name: String,
    bytes: Vec<u8>,
) -> Result<WriteOutcome, CommandError> {
    blocking(&state, move |s| {
        s.send_fit_to_watch(unit_id, WriteKind::Course, name, bytes)
    })
    .await
}

#[tauri::command]
pub async fn send_workout_to_watch(
    state: State<'_, SharedState>,
    unit_id: u32,
    name: String,
    bytes: Vec<u8>,
) -> Result<WriteOutcome, CommandError> {
    blocking(&state, move |s| {
        s.send_fit_to_watch(unit_id, WriteKind::Workout, name, bytes)
    })
    .await
}

/// One encoded `.fit` file sent with [`send_workout_with_course_to_watch`].
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FitFileInput {
    /// Label recorded as `WrittenFile::original_name`; may contain `/` or `\`. The file is
    /// written under a generated `[A-Z0-9]{8}.FIT` name.
    pub name: String,
    /// Complete `.fit` file bytes.
    pub bytes: Vec<u8>,
}

/// Writes a workout `.fit` file, then its linked route's course `.fit` file, into
/// `GARMIN/NEWFILES` as one batch (ADR-025). The free-space check covers both files plus
/// 2 MB before any byte is written, so a batch that does not fit writes nothing. The two
/// writes are not atomic: if the course write fails, the workout file already written stays
/// in `NEWFILES`, because nothing on the watch is ever deleted (ADR-011).
#[tauri::command]
pub async fn send_workout_with_course_to_watch(
    state: State<'_, SharedState>,
    unit_id: u32,
    workout: FitFileInput,
    course: FitFileInput,
) -> Result<WriteOutcome, CommandError> {
    let files = [workout, course]
        .into_iter()
        .map(|file| WriteFile {
            name: file.name,
            bytes: file.bytes,
        })
        .collect();
    blocking(&state, move |s| {
        s.send_fit_batch_to_watch(unit_id, WriteKind::Workout, files)
    })
    .await
}
