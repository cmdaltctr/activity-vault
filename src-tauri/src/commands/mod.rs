//! Tauri commands: thin adapters over vault-core (tasks 4.5, 5.1, 5.5 to 5.8, 6.5, 11.1).
//!
//! Each command parses its input, runs the vault-core call in `spawn_blocking` through
//! [`blocking`] and maps the error to `{ kind, message }`. Tauri reads the camelCase JS
//! keys into the snake_case Rust arguments (`unitId` -> `unit_id`). The full list is in
//! `docs/api/ipc.md`.

pub mod calendar;
pub mod garmin_json;
pub mod icloud;
pub mod import;
pub mod logs;
pub mod maps;
pub mod profiles;
pub mod queries;
pub mod rebuild;
pub mod routes;
pub mod updates;
pub mod watch;
pub mod watch_ops;

use std::sync::Arc;

use tauri::State;
use vault_core::{Error, Uuid};

use crate::error::CommandError;
use crate::state::{AppState, SharedState};

/// Runs `work` on the blocking thread pool with the shared state. Locks are taken inside
/// `work`, so none is held across the `.await`.
async fn blocking<T, F>(state: &State<'_, SharedState>, work: F) -> Result<T, CommandError>
where
    T: Send + 'static,
    F: FnOnce(&AppState) -> Result<T, CommandError> + Send + 'static,
{
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || work(&state)).await?
}

/// Reads a profile ID sent by the UI as text.
fn parse_id(text: &str) -> Result<Uuid, CommandError> {
    Uuid::parse_str(text)
        .map_err(|_| Error::InvalidInput("This profile ID is not valid.".into()).into())
}

#[cfg(test)]
#[path = "ipc_calendar_tests.rs"]
mod ipc_calendar_tests;
#[cfg(test)]
#[path = "ipc_garmin_json_tests.rs"]
mod ipc_garmin_json_tests;
#[cfg(test)]
#[path = "ipc_harness.rs"]
mod ipc_harness;
#[cfg(test)]
#[path = "ipc_import_tests.rs"]
mod ipc_import_tests;
#[cfg(test)]
#[path = "ipc_maps_tests.rs"]
mod ipc_maps_tests;
#[cfg(test)]
#[path = "ipc_routes_tests.rs"]
mod ipc_routes_tests;
#[cfg(test)]
#[path = "ipc_tests.rs"]
mod ipc_tests;
#[cfg(test)]
#[path = "ipc_watch_ops_tests.rs"]
mod ipc_watch_ops_tests;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn profile_ids_must_be_uuids() {
        let id = "0f8fad5b-d9cb-469f-a165-70867728950e";
        assert_eq!(parse_id(id).unwrap(), Uuid::parse_str(id).unwrap());
        for bad in ["", "not-an-id", "../escape", "0f8fad5b-d9cb-469f-a165"] {
            let error = parse_id(bad).unwrap_err();
            assert_eq!(error.kind(), "invalid_input");
            assert_eq!(error.message(), "This profile ID is not valid.");
        }
    }
}
