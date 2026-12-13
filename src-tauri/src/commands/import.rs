//! Import commands (tasks 5.1, 5.5, spec `activity-import`). Wrapped by `src/ipc/import.ts`.
//!
//! The UI drives the loop: `start_import`, then for each new file `read_import_file`,
//! decode, and `save_import_file` or `skip_import_file`, then `end_import`. A Garmin
//! Connect JSON file (`kind: json`) is not decoded in the UI: `import_json_file` parses
//! and stores it in Rust (ADR-017). The steps are in `docs/import.md`.

use tauri::ipc::{Channel, Response};
use tauri::{AppHandle, Runtime, State};
use vault_core::domain::{FileStatus, ParsedActivity, ParsedMonitoring};
use vault_core::import::garmin_json::JsonImportResult;
use vault_core::import::save::SaveOutcome;
use vault_core::import::session::{ImportPlan, ImportProgress, ImportSource};

use super::blocking;
use crate::error::CommandError;
use crate::state::SharedState;

/// Chooses the source (dialog for a folder or zip; the mounted watch for a unit ID),
/// scans and hashes it, and starts a session. `null` when the user cancels the dialog.
#[tauri::command]
pub async fn start_import(
    state: State<'_, SharedState>,
    source: ImportSource,
    on_progress: Channel<ImportProgress>,
) -> Result<Option<ImportPlan>, CommandError> {
    blocking(&state, move |s| {
        // A closed webview cannot get progress; the import goes on without it.
        s.start_import(&source, |progress| drop(on_progress.send(progress)))
    })
    .await
}

/// The bytes of new file `index`, as an `ArrayBuffer`.
#[tauri::command]
pub async fn read_import_file(
    state: State<'_, SharedState>,
    session_id: String,
    index: u32,
) -> Result<Response, CommandError> {
    let bytes = blocking(&state, move |s| {
        s.with_import(&session_id, |session, _, _| session.read_file(index))
    })
    .await?;
    Ok(Response::new(bytes))
}

/// Archives file `index` and stores its activities, one per session (leg), in one
/// transaction (ADR-028).
#[tauri::command]
pub async fn save_import_file(
    state: State<'_, SharedState>,
    session_id: String,
    index: u32,
    activities: Vec<ParsedActivity>,
) -> Result<SaveOutcome, CommandError> {
    blocking(&state, move |s| {
        s.with_import(&session_id, |session, conn, archive_dir| {
            session.save(conn, archive_dir, index, &activities)
        })
    })
    .await
}

/// Archives monitoring file `index` and merges its daily and intraday metrics.
#[tauri::command]
pub async fn save_import_monitoring(
    state: State<'_, SharedState>,
    session_id: String,
    index: u32,
    parsed: ParsedMonitoring,
) -> Result<SaveOutcome, CommandError> {
    blocking(&state, move |s| {
        s.with_import(&session_id, |session, conn, archive_dir| {
            session.save_monitoring(conn, archive_dir, index, &parsed)
        })
    })
    .await
}

/// Parses Garmin Connect JSON file `index`, archives it and stores its rows. Malformed and
/// unsupported files are recorded as `damaged` and `not_activity`.
#[tauri::command]
pub async fn import_json_file(
    state: State<'_, SharedState>,
    session_id: String,
    index: u32,
) -> Result<JsonImportResult, CommandError> {
    blocking(&state, move |s| {
        s.with_import(&session_id, |session, conn, archive_dir| {
            session.import_json(conn, archive_dir, index)
        })
    })
    .await
}

/// Records file `index` as `damaged` or `not_activity`, with no archive copy.
#[tauri::command]
pub async fn skip_import_file(
    state: State<'_, SharedState>,
    session_id: String,
    index: u32,
    status: FileStatus,
) -> Result<(), CommandError> {
    blocking(&state, move |s| {
        s.with_import(&session_id, |session, conn, _| {
            session.skip(conn, index, status)
        })
    })
    .await
}

/// Ends the session (finished or cancelled) and deletes the zip extraction folder.
/// Triggers a background iCloud Drive auto-sync when enabled.
#[tauri::command]
pub async fn end_import<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, SharedState>,
    session_id: String,
) -> Result<(), CommandError> {
    blocking(&state, move |s| s.end_import(&session_id)).await?;
    super::icloud::spawn_auto_sync(&app, state.inner());
    Ok(())
}
