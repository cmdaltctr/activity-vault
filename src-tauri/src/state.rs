//! App state: the open profile and its one database connection (design D1, D6).
//!
//! The GUI holds at most one connection, for the open profile. Every method here blocks
//! (SQLite, `profiles.json`, the Bin), so commands call them inside `spawn_blocking`. The
//! lock is taken inside that blocking work and never held across an `.await`.
//!
//! Lock order: the open-profile lock first, then the store's own lock (inside
//! [`ProfileStore`]). Nothing takes them the other way round.

use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard};

use vault_core::db::{Connection, open_app};
use vault_core::paths::VaultPaths;
use vault_core::profiles::{Profile, ProfileStore, move_to_bin};
use vault_core::{Error, Uuid};

use crate::error::CommandError;

/// The state Tauri manages. Shared with blocking tasks through the [`Arc`].
pub type SharedState = Arc<AppState>;

/// The profile that is open and its database connection.
struct OpenProfile {
    id: Uuid,
    conn: Connection,
}

/// Everything the commands share.
pub struct AppState {
    paths: VaultPaths,
    /// The only writer of `profiles.json`.
    pub store: ProfileStore,
    /// Moves a deleted profile's folder away: [`move_to_bin`]. Tests set a fake so the
    /// real Bin stays untouched.
    pub bin: fn(&Path) -> vault_core::Result<()>,
    open: Mutex<Option<OpenProfile>>,
}

impl AppState {
    /// State for the data folder under `paths`; new profiles get the Mac's time zone.
    pub fn new(paths: VaultPaths) -> Self {
        let store = ProfileStore::new(paths.clone());
        Self::with_store(paths, store)
    }

    /// State with a given store. Tests pass a store with a fixed time zone.
    pub fn with_store(paths: VaultPaths, store: ProfileStore) -> Self {
        Self {
            paths,
            store,
            bin: move_to_bin,
            open: Mutex::new(None),
        }
    }

    /// Opens profile `id` and makes it the open profile. Any other open profile is
    /// closed first, also when this one fails to open.
    ///
    /// # Errors
    /// `not_found` for an unknown profile; `schema_mismatch` when the database needs a
    /// rebuild (the UI offers one); `sqlite` when SQLite fails; `internal` for a
    /// poisoned lock.
    pub fn open_profile(&self, id: Uuid) -> Result<Profile, CommandError> {
        let mut open = self.lock_open()?;
        *open = None;
        let profile = self.store.get(id)?;
        let conn = open_app(&self.paths.database(id))?;
        *open = Some(OpenProfile { id, conn });
        Ok(profile)
    }

    /// Closes the open profile, if any.
    ///
    /// # Errors
    /// `internal` for a poisoned lock.
    pub fn close_profile(&self) -> Result<(), CommandError> {
        *self.lock_open()? = None;
        Ok(())
    }

    /// Deletes profile `id`. When it is the open profile, its connection is closed
    /// before `mover` moves the folder (design D6). The command passes [`AppState::bin`].
    ///
    /// # Errors
    /// As [`ProfileStore::delete`]; `internal` for a poisoned lock.
    pub fn delete_profile(
        &self,
        id: Uuid,
        mover: impl FnOnce(&Path) -> vault_core::Result<()>,
    ) -> Result<(), CommandError> {
        // Keep the lock until the delete ends, so the profile cannot be opened mid-move.
        let mut open = self.lock_open()?;
        if open.as_ref().is_some_and(|profile| profile.id == id) {
            *open = None;
        }
        self.store.delete(id, mover)?;
        Ok(())
    }

    /// Runs `query` on the open profile's connection.
    ///
    /// # Errors
    /// `invalid_input` ("Open a profile first.") when no profile is open; any error
    /// from `query`; `internal` for a poisoned lock.
    pub fn with_open<T>(
        &self,
        query: impl FnOnce(&Connection) -> vault_core::Result<T>,
    ) -> Result<T, CommandError> {
        let open = self.lock_open()?;
        let profile = open.as_ref().ok_or_else(no_open_profile)?;
        Ok(query(&profile.conn)?)
    }

    /// The open-profile lock. A poisoned lock is an `internal` error, never a panic.
    fn lock_open(&self) -> Result<MutexGuard<'_, Option<OpenProfile>>, CommandError> {
        self.open.lock().map_err(|_| CommandError::internal())
    }
}

/// The error for a query while no profile is open.
fn no_open_profile() -> Error {
    Error::InvalidInput("Open a profile first.".into())
}

#[cfg(test)]
#[path = "state_tests.rs"]
mod tests;
