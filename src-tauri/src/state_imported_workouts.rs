//! Imported Garmin Connect workouts on the Workouts page: the list without the deleted
//! ones, and deleting them (ADR-021).
//!
//! Both hold the sessions lock, so a delete and a list never interleave and two deletes
//! never lose each other's keys. Logs record only counts, never workout names or keys.

use vault_core::hidden_workouts::{hide_workouts, load_hidden_workouts};
use vault_core::logging::LogLevel;
use vault_core::queries::{self, ImportedWorkoutRow};

use super::{AppState, no_open_profile};
use crate::error::CommandError;

impl AppState {
    /// The open profile's imported workouts, without the ones the owner deleted.
    pub fn list_imported_workouts(&self) -> Result<Vec<ImportedWorkoutRow>, CommandError> {
        let sessions = self.lock_sessions()?;
        let open = sessions.open.as_ref().ok_or_else(no_open_profile)?;
        let hidden = load_hidden_workouts(&self.paths, open.id)?;
        Ok(queries::list_imported_workouts(&open.conn, &hidden)?)
    }

    /// Deletes `keys` from the open profile's imported workout list. The archived export
    /// is not changed, so a rebuild keeps them deleted.
    pub fn hide_imported_workouts(&self, keys: &[String]) -> Result<(), CommandError> {
        let sessions = self.lock_sessions()?;
        let open = sessions.open.as_ref().ok_or_else(no_open_profile)?;
        hide_workouts(&self.paths, open.id, keys)?;
        drop(sessions);
        self.log(
            LogLevel::Info,
            "workouts",
            "Imported workouts deleted",
            Some(serde_json::json!({ "count": keys.len() })),
        );
        Ok(())
    }
}
