//! Saved routes of the open profile (task 3.3, saved-routes design D2, D3).
//!
//! All methods block on `routes.json`, a GPX file or SQLite, so commands call them inside
//! `spawn_blocking`. The GPX path chosen in the dialog stays in Rust and is never logged.
//! Lock order: the sessions lock first, then `routes.lock` (inside vault-core).

use std::fs::File;
use std::io::Read;
use std::path::Path;

use vault_core::Error;
use vault_core::routes::{
    self, MAX_GPX_BYTES, SaveRouteInput, SavedRoute, SavedRouteSummary, UpdateRouteMetadataInput,
};

use super::calendar::{now_unix_seconds, open_profile_id};
use super::{AppState, PickKind, no_open_profile};
use crate::error::CommandError;

impl AppState {
    /// Summaries (no geometry) of the open profile's saved routes.
    pub fn list_saved_routes(&self) -> Result<Vec<SavedRouteSummary>, CommandError> {
        let profile_id = open_profile_id(self)?;
        Ok(routes::list_route_summaries(&self.paths, profile_id)?)
    }

    /// One saved route of the open profile with its points.
    pub fn get_saved_route(&self, route_id: &str) -> Result<SavedRoute, CommandError> {
        let profile_id = open_profile_id(self)?;
        Ok(routes::get_route(&self.paths, profile_id, route_id)?)
    }

    /// Creates a route (`input.id` is `None`) or replaces one in the open profile.
    pub fn save_saved_route(&self, input: SaveRouteInput) -> Result<SavedRoute, CommandError> {
        let profile_id = open_profile_id(self)?;
        Ok(routes::save_route(
            &self.paths,
            profile_id,
            input,
            now_unix_seconds(),
        )?)
    }

    /// Renames a route or changes its sport or notes.
    pub fn update_saved_route_metadata(
        &self,
        input: UpdateRouteMetadataInput,
    ) -> Result<SavedRoute, CommandError> {
        let profile_id = open_profile_id(self)?;
        Ok(routes::update_route_metadata(
            &self.paths,
            profile_id,
            input,
            now_unix_seconds(),
        )?)
    }

    /// Deletes a route and clears its calendar links. Returns how many entries were
    /// unlinked.
    pub fn delete_saved_route(&self, route_id: &str) -> Result<usize, CommandError> {
        let profile_id = open_profile_id(self)?;
        Ok(routes::delete_route(&self.paths, profile_id, route_id)?)
    }

    /// Shows the GPX dialog and imports the chosen file as a `gpx` route. `None` when the
    /// owner cancels. Reads at most [`MAX_GPX_BYTES`] + 1 bytes, so a larger file is
    /// refused by the parser without being read in full.
    pub fn import_gpx_route(&self) -> Result<Option<SavedRoute>, CommandError> {
        let profile_id = open_profile_id(self)?;
        let Some(path) = (self.picker)(PickKind::Gpx) else {
            return Ok(None);
        };
        let bytes = read_capped(&path)?;
        let stem = path.file_stem().and_then(|s| s.to_str());
        let route =
            routes::import_gpx_route(&self.paths, profile_id, &bytes, stem, now_unix_seconds())?;
        Ok(Some(route))
    }

    /// Saves recorded activity `activity_id` of the open profile as an `activity` route.
    pub fn save_activity_as_route(
        &self,
        activity_id: i64,
        name: &str,
    ) -> Result<SavedRoute, CommandError> {
        let sessions = self.lock_sessions()?;
        let open = sessions.open.as_ref().ok_or_else(no_open_profile)?;
        Ok(routes::save_activity_route(
            &self.paths,
            &open.conn,
            open.id,
            activity_id,
            name,
            now_unix_seconds(),
        )?)
    }
}

/// The first `MAX_GPX_BYTES + 1` bytes of the file at `path`.
fn read_capped(path: &Path) -> Result<Vec<u8>, Error> {
    let limit = u64::try_from(MAX_GPX_BYTES)
        .unwrap_or(u64::MAX)
        .saturating_add(1);
    let mut bytes = Vec::new();
    File::open(path)?.take(limit).read_to_end(&mut bytes)?;
    Ok(bytes)
}
