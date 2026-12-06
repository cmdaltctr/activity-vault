//! Watch detection command (task 5.6, spec `activity-import`; auto-backup task 3.3).

use std::sync::Arc;

use tauri::State;
use vault_core::watch::poll::WatchStatus;

use crate::error::CommandError;
use crate::state::SharedState;

/// The mounted watches with model, unit ID, owner and the open profile's new-file count.
/// Triggers an automatic daily snapshot when enabled on an owned watch (design D4).
#[tauri::command]
pub async fn detect_watches(
    state: State<'_, SharedState>,
) -> Result<Vec<WatchStatus>, CommandError> {
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || state.detect_watches_with_auto_backup()).await?
}
