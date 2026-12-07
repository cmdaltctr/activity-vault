//! Diagnostic log commands (ADR-015). Wrapped by `src/ipc/logs.ts`.

use tauri::State;
use vault_core::logging::{AppLogsResponse, LogLevel, clear_logs, read_logs};

use super::blocking;
use crate::error::CommandError;
use crate::state::SharedState;

/// Reads recent diagnostic log entries, filtered by optional `level` and `target`.
#[tauri::command]
pub async fn get_app_logs(
    state: State<'_, SharedState>,
    level: Option<LogLevel>,
    target: Option<String>,
    limit: Option<u32>,
) -> Result<AppLogsResponse, CommandError> {
    let cap = limit.map(|n| usize::try_from(n).unwrap_or(usize::MAX));
    blocking(&state, move |s| {
        Ok(read_logs(
            &s.paths().log_file(),
            level,
            target.as_deref(),
            cap,
        )?)
    })
    .await
}

/// Clears the local diagnostic log file.
#[tauri::command]
pub async fn clear_app_logs(state: State<'_, SharedState>) -> Result<(), CommandError> {
    blocking(&state, |s| Ok(clear_logs(&s.paths().log_file())?)).await
}
