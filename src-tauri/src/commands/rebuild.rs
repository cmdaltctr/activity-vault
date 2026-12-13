//! Rebuild commands (tasks 5.7, 5.8, design D13). Wrapped by `src/ipc/rebuild.ts`.
//!
//! The UI drives the loop: `begin_rebuild`, then for each index `0..total`
//! `read_rebuild_file`, decode, and `insert_rebuilt_file` or `skip_rebuilt_file`, then
//! `commit_rebuild` (or `abort_rebuild` on an error or a cancel). A Garmin Connect JSON
//! file (`fileKinds[index] === 'json'`) goes to `insert_rebuilt_json` instead (ADR-017).

use tauri::State;
use tauri::ipc::Response;
use vault_core::Error;
use vault_core::domain::{FileStatus, ParsedActivity, ParsedMonitoring};
use vault_core::import::garmin_json::JsonImportResult;
use vault_core::import::rebuild::{
    RebuildCounts, RebuildSession, RebuildStart, insert_rebuilt,
    insert_rebuilt_json as core_insert_rebuilt_json,
    insert_rebuilt_monitoring as core_insert_rebuilt_monitoring, record_rebuilt_skipped,
};
use vault_core::import::save::SaveOutcome;

use super::{blocking, parse_id};
use crate::error::CommandError;
use crate::state::SharedState;

/// Starts a rebuild of profile `id` from its archive. Closes the profile if it is open.
#[tauri::command]
pub async fn begin_rebuild(
    state: State<'_, SharedState>,
    id: String,
) -> Result<RebuildStart, CommandError> {
    let id = parse_id(&id)?;
    blocking(&state, move |s| s.begin_rebuild(id)).await
}

/// The bytes of archived file `index`, as an `ArrayBuffer`.
#[tauri::command]
pub async fn read_rebuild_file(
    state: State<'_, SharedState>,
    session_id: String,
    index: u32,
) -> Result<Response, CommandError> {
    let bytes = blocking(&state, move |s| {
        s.with_rebuild(&session_id, |session| {
            session.read_file(&hash_at(session, index)?)
        })
    })
    .await?;
    Ok(Response::new(bytes))
}

/// Stores the activities of archived file `index`, one per session (leg), in the new
/// database in one transaction (ADR-028).
#[tauri::command]
pub async fn insert_rebuilt_file(
    state: State<'_, SharedState>,
    session_id: String,
    index: u32,
    activities: Vec<ParsedActivity>,
) -> Result<SaveOutcome, CommandError> {
    blocking(&state, move |s| {
        s.with_rebuild(&session_id, |session| {
            let sha = hash_at(session, index)?;
            insert_rebuilt(session, &sha, &activities)
        })
    })
    .await
}

/// Stores the parsed monitoring data of archived file `index` in the new database.
#[tauri::command]
pub async fn insert_rebuilt_monitoring(
    state: State<'_, SharedState>,
    session_id: String,
    index: u32,
    parsed: ParsedMonitoring,
) -> Result<SaveOutcome, CommandError> {
    blocking(&state, move |s| {
        s.with_rebuild(&session_id, |session| {
            let sha = hash_at(session, index)?;
            core_insert_rebuilt_monitoring(session, &sha, &parsed)
        })
    })
    .await
}

/// Parses archived Garmin Connect JSON file `index` and stores its rows in the new database.
#[tauri::command]
pub async fn insert_rebuilt_json(
    state: State<'_, SharedState>,
    session_id: String,
    index: u32,
) -> Result<JsonImportResult, CommandError> {
    blocking(&state, move |s| {
        s.with_rebuild(&session_id, |session| {
            let sha = hash_at(session, index)?;
            core_insert_rebuilt_json(session, &sha)
        })
    })
    .await
}

/// Records archived file `index` as `damaged` or `not_activity` in the new database.
#[tauri::command]
pub async fn skip_rebuilt_file(
    state: State<'_, SharedState>,
    session_id: String,
    index: u32,
    status: FileStatus,
) -> Result<(), CommandError> {
    blocking(&state, move |s| {
        s.with_rebuild(&session_id, |session| {
            let sha = hash_at(session, index)?;
            record_rebuilt_skipped(session, &sha, status)
        })
    })
    .await
}

/// Swaps the new database in and opens the rebuilt profile.
#[tauri::command]
pub async fn commit_rebuild(
    state: State<'_, SharedState>,
    session_id: String,
) -> Result<RebuildCounts, CommandError> {
    blocking(&state, move |s| s.commit_rebuild(&session_id)).await
}

/// Deletes the new database and keeps the old one.
#[tauri::command]
pub async fn abort_rebuild(
    state: State<'_, SharedState>,
    session_id: String,
) -> Result<(), CommandError> {
    blocking(&state, move |s| s.abort_rebuild(&session_id)).await
}

/// The hash of archived file `index`.
fn hash_at(session: &RebuildSession, index: u32) -> vault_core::Result<String> {
    usize::try_from(index)
        .ok()
        .and_then(|i| session.hashes().get(i))
        .cloned()
        .ok_or_else(|| {
            Error::InvalidInput(
                "This file is not waiting in the current rebuild. Start the rebuild again.".into(),
            )
        })
}
