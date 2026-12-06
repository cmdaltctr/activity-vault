//! Watch detection command (task 5.6, spec `activity-import`). Wrapped by `src/ipc/watch.ts`.

use tauri::State;
use vault_core::watch::poll::WatchStatus;

use super::blocking;
use crate::error::CommandError;
use crate::state::SharedState;

/// The mounted watches with model, unit ID, owner and the open profile's new-file count.
/// The UI calls it every 3 seconds while a profile is open (design D5).
#[tauri::command]
pub async fn detect_watches(
    state: State<'_, SharedState>,
) -> Result<Vec<WatchStatus>, CommandError> {
    blocking(&state, |s| s.detect_watches()).await
}
