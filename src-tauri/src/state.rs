//! App state: the open profile, its one database connection, and the running import or
//! rebuild (design D1, D2, D6, D13).
//!
//! The GUI holds at most one connection, for the open profile. Every method here blocks
//! (SQLite, `profiles.json`, the Bin, file reads), so commands call them inside
//! `spawn_blocking`. A lock is taken inside that blocking work and never held across an
//! `.await`.
//!
//! **One lock.** The open profile, its import session and the rebuild session sit behind
//! one mutex ([`Sessions`]), so they always change together: closing or switching the
//! profile ends its import, and a profile cannot be opened while its database is rebuilt.
//! Long work (choosing a source, scanning, hashing) runs before the lock is taken.
//!
//! Lock order: the sessions lock first, then the store's own lock (inside
//! [`ProfileStore`]). The hash cache lock and the update lock are never held with another.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use tauri_plugin_updater::Update;
use vault_core::db::{Connection, open_app};
use vault_core::import::rebuild::RebuildSession;
use vault_core::import::session::ImportSession;
use vault_core::paths::VaultPaths;
use vault_core::profiles::{Profile, ProfileStore, move_to_bin};
use vault_core::watch::poll::HashCache;
use vault_core::watch::snapshot::DEFAULT_MOUNT_DELAY;
use vault_core::{Error, Uuid};

use crate::error::CommandError;
use crate::guard::{UpdateGuard, Work};
use crate::watch_queue::{WatchLease, WatchQueue};

#[path = "state_import.rs"]
mod import;
#[path = "state_rebuild.rs"]
mod rebuild;
#[path = "state_watch.rs"]
mod watch;
#[path = "state_watch_ops.rs"]
mod watch_ops;

/// The state Tauri manages. Shared with blocking tasks through the [`Arc`].
pub type SharedState = Arc<AppState>;

/// What the user picks in the import dialog.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PickKind {
    /// A folder.
    Folder,
    /// A `.zip` file.
    Zip,
}

/// Shows the folder or zip dialog and returns the chosen path, or `None` when the user
/// cancels. The app passes one that calls `tauri-plugin-dialog`; tests pass a fake.
pub type Picker = Box<dyn Fn(PickKind) -> Option<PathBuf> + Send + Sync>;

/// Shows the native save dialog with a suggested file name and returns the destination path.
pub type SavePicker = Box<dyn Fn(&str) -> Option<PathBuf> + Send + Sync>;

/// A running import. Dropping it deletes the zip extraction folder and ends the work.
struct ImportJob {
    session: ImportSession,
    _work: Work,
    _watch_lease: Option<WatchLease>,
}

/// The profile that is open, its database connection and its running import, if any.
struct OpenProfile {
    id: Uuid,
    conn: Connection,
    import: Option<ImportJob>,
}

/// A running rebuild. Its profile is closed until the rebuild ends.
struct RebuildJob {
    id: Uuid,
    profile: Uuid,
    /// The profile was open when the rebuild began, so it is opened again at the end.
    reopen: bool,
    session: RebuildSession,
    _work: Work,
}

/// Everything behind the one sessions lock.
#[derive(Default)]
struct Sessions {
    open: Option<OpenProfile>,
    rebuild: Option<RebuildJob>,
}

/// Everything the commands share.
pub struct AppState {
    paths: VaultPaths,
    /// The only writer of `profiles.json`.
    pub store: ProfileStore,
    /// Moves a deleted profile's folder away: [`move_to_bin`]. Tests set a fake so the
    /// real Bin stays untouched.
    pub bin: fn(&Path) -> vault_core::Result<()>,
    /// Shows the import dialog. The default cancels at once; the app sets the real dialog.
    pub picker: Picker,
    /// Shows a save dialog for exporting backups. The default cancels; the app sets the real dialog.
    pub save_picker: SavePicker,
    /// Where watches mount: `/Volumes`. Tests set a temporary folder.
    pub volumes_root: PathBuf,
    /// Refuses new imports, rebuilds and watch writes once an update is queued (design D12).
    pub guard: Arc<UpdateGuard>,
    /// Serialises watch jobs (imports, snapshots, writes) per mounted unit ID.
    pub watch_queue: Arc<WatchQueue>,
    /// Post-mount settle delay before an automatic snapshot starts (10 s in the app).
    pub watch_mount_delay: Duration,
    sessions: Mutex<Sessions>,
    hash_cache: Mutex<HashCache>,
    pending_update: Mutex<Option<Update>>,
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
            picker: Box::new(|_| None),
            save_picker: Box::new(|_| None),
            volumes_root: PathBuf::from("/Volumes"),
            guard: Arc::default(),
            watch_queue: Arc::default(),
            watch_mount_delay: DEFAULT_MOUNT_DELAY,
            sessions: Mutex::default(),
            hash_cache: Mutex::default(),
            pending_update: Mutex::default(),
        }
    }

    /// Resolves local and iCloud folders under the configured home directory.
    pub fn paths(&self) -> &VaultPaths {
        &self.paths
    }

    /// Opens profile `id` and makes it the open profile. Any other open profile is
    /// closed first (which ends its import), also when this one fails to open.
    ///
    /// # Errors
    /// `invalid_input` while the profile's database is rebuilt; `not_found` for an unknown
    /// profile; `schema_mismatch` when the database needs a rebuild (the UI offers one);
    /// `sqlite` when SQLite fails; `internal` for a poisoned lock.
    pub fn open_profile(&self, id: Uuid) -> Result<Profile, CommandError> {
        let mut sessions = self.lock_sessions()?;
        refuse_while_rebuilt(&sessions, id)?;
        sessions.open = None;
        let profile = self.store.get(id)?;
        let conn = open_app(&self.paths.database(id))?;
        sessions.open = Some(OpenProfile {
            id,
            conn,
            import: None,
        });
        Ok(profile)
    }

    /// Closes the open profile, if any, and ends its import.
    ///
    /// # Errors
    /// `internal` for a poisoned lock.
    pub fn close_profile(&self) -> Result<(), CommandError> {
        self.lock_sessions()?.open = None;
        Ok(())
    }

    /// Deletes profile `id`. When it is the open profile, its connection is closed
    /// before `mover` moves the folder (design D6). The command passes [`AppState::bin`].
    ///
    /// # Errors
    /// `invalid_input` while the profile's database is rebuilt; as
    /// [`ProfileStore::delete`]; `internal` for a poisoned lock.
    pub fn delete_profile(
        &self,
        id: Uuid,
        mover: impl FnOnce(&Path) -> vault_core::Result<()>,
    ) -> Result<(), CommandError> {
        // Keep the lock until the delete ends, so the profile cannot be opened mid-move.
        let mut sessions = self.lock_sessions()?;
        refuse_while_rebuilt(&sessions, id)?;
        if sessions
            .open
            .as_ref()
            .is_some_and(|profile| profile.id == id)
        {
            sessions.open = None;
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
        let sessions = self.lock_sessions()?;
        let profile = sessions.open.as_ref().ok_or_else(no_open_profile)?;
        Ok(query(&profile.conn)?)
    }

    /// The sessions lock. A poisoned lock is an `internal` error, never a panic.
    fn lock_sessions(&self) -> Result<MutexGuard<'_, Sessions>, CommandError> {
        self.sessions.lock().map_err(|_| CommandError::internal())
    }

    /// The update found by the last check, kept for "Update and restart".
    pub fn pending_update(&self) -> Result<MutexGuard<'_, Option<Update>>, CommandError> {
        self.pending_update
            .lock()
            .map_err(|_| CommandError::internal())
    }
}

/// Refuses work on a profile whose database is being rebuilt.
fn refuse_while_rebuilt(sessions: &Sessions, id: Uuid) -> Result<(), CommandError> {
    if sessions
        .rebuild
        .as_ref()
        .is_some_and(|job| job.profile == id)
    {
        return Err(Error::InvalidInput(
            "This profile's database is being rebuilt. Wait for the rebuild to finish.".into(),
        )
        .into());
    }
    Ok(())
}

/// True when the UI's `session_id` names session `id`.
fn is_session(id: Uuid, session_id: &str) -> bool {
    Uuid::parse_str(session_id).is_ok_and(|parsed| parsed == id)
}

/// The error for a query while no profile is open.
fn no_open_profile() -> Error {
    Error::InvalidInput("Open a profile first.".into())
}

#[cfg(test)]
#[path = "state_tests.rs"]
mod tests;
