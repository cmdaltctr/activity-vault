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
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use tauri_plugin_updater::Update;
use vault_core::db::{Connection, open_app};
use vault_core::import::rebuild::RebuildSession;
use vault_core::import::session::ImportSession;
use vault_core::logging::{LogLevel, append_log};
use vault_core::maps::storage::{MapPack, load_packs, pack_may_hold_tile};
use vault_core::maps::tiles::TileCoord;
use vault_core::paths::VaultPaths;
use vault_core::profiles::{Profile, ProfileStore, move_to_bin};
use vault_core::watch::poll::HashCache;
use vault_core::watch::snapshot::DEFAULT_MOUNT_DELAY;
use vault_core::{Error, Uuid};

use crate::error::CommandError;
use crate::guard::{UpdateGuard, Work};
use crate::maps::{MapEndpoints, build_http_client};
use crate::net_throttle::FileThrottle;
use crate::routes::RoutingEndpoints;
use crate::watch_queue::{WatchLease, WatchQueue};

#[path = "state_calendar.rs"]
mod calendar;
#[path = "state_import.rs"]
mod import;
#[path = "state_imported_workouts.rs"]
mod imported_workouts;
#[path = "state_rebuild.rs"]
mod rebuild;
#[path = "state_routes.rs"]
mod routes;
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
    /// A `.gpx` file (saved routes).
    Gpx,
}

/// Shows the folder, zip or GPX dialog and returns the chosen path, or `None` when the user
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
    /// Every write to `profiles.json` goes through this store's lock, iCloud sync merges
    /// included (ADR-026).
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
    /// Upstream URLs for Photon place search and OpenFreeMap downloads (overridden in tests).
    pub map_endpoints: MapEndpoints,
    /// Cross-process >= 1 req/s limit for Photon place searches (`<data>/net/`).
    pub photon_throttle: FileThrottle,
    /// Upstream Valhalla URL for "Snap to paths" (overridden in tests).
    pub routing_endpoints: RoutingEndpoints,
    /// Cross-process >= 1.1 s limit for Valhalla routing requests (`<data>/net/`).
    pub valhalla_throttle: FileThrottle,
    /// Shared HTTP client reused across map searches and downloads.
    map_http: Mutex<Option<reqwest::Client>>,
    /// Cached `packs.json` list for fast `av-map://` tile lookups; cleared on write/delete.
    map_packs: Mutex<Option<Vec<MapPack>>>,
    /// Cancellation flag of the single active offline map pack download, if any.
    map_download: Arc<Mutex<Option<Arc<AtomicBool>>>>,
    /// Serialises automatic and manual iCloud Drive sync runs so two never overlap.
    pub icloud_sync_lock: Mutex<()>,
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
        let (photon_throttle, valhalla_throttle) =
            (FileThrottle::photon(&paths), FileThrottle::valhalla(&paths));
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
            map_endpoints: MapEndpoints::default(),
            photon_throttle,
            routing_endpoints: RoutingEndpoints::default(),
            valhalla_throttle,
            map_http: Mutex::default(),
            map_packs: Mutex::default(),
            map_download: Arc::default(),
            icloud_sync_lock: Mutex::default(),
            sessions: Mutex::default(),
            hash_cache: Mutex::default(),
            pending_update: Mutex::default(),
        }
    }

    /// Resolves local and iCloud folders under the configured home directory.
    pub fn paths(&self) -> &VaultPaths {
        &self.paths
    }

    /// Appends one privacy-safe diagnostic log entry (never include paths, GPS, names or serials).
    pub fn log(
        &self,
        level: LogLevel,
        target: &str,
        message: &str,
        fields: Option<serde_json::Value>,
    ) {
        append_log(&self.paths.log_file(), level, target, message, fields);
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
        let conn = match open_app(&self.paths.database(id)) {
            Ok(conn) => conn,
            Err(err) => {
                let level = if matches!(err, Error::SchemaMismatch { .. }) {
                    LogLevel::Warn
                } else {
                    LogLevel::Error
                };
                let cmd_err = CommandError::from(err);
                self.log(
                    level,
                    "profile",
                    "Profile database could not open",
                    Some(serde_json::json!({ "kind": cmd_err.kind() })),
                );
                return Err(cmd_err);
            }
        };
        sessions.open = Some(OpenProfile {
            id,
            conn,
            import: None,
        });
        self.log(LogLevel::Info, "profile", "Profile opened", None);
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

    /// Moves the folder of a profile that iCloud sync removed (another Mac deleted it) with
    /// [`AppState::bin`], closing the profile first when it is open (ADR-026). Touches
    /// nothing while the profile is still listed or its database is rebuilt.
    ///
    /// # Errors
    /// `invalid_input` while it is rebuilt; any error from the Bin; `internal` for a
    /// poisoned lock.
    pub fn bin_profile_deleted_elsewhere(&self, id: Uuid) -> Result<(), CommandError> {
        let mut sessions = self.lock_sessions()?;
        refuse_while_rebuilt(&sessions, id)?;
        match self.store.get(id) {
            Err(Error::NotFound(_)) => {}
            listed_or_failed => return listed_or_failed.map(|_| ()).map_err(Into::into),
        }
        if sessions.open.as_ref().is_some_and(|open| open.id == id) {
            sessions.open = None;
        }
        let folder = self.paths.profile_dir(id);
        if folder.exists() {
            (self.bin)(&folder)?;
        }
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

    /// Acquires the update guard and single-download slot for a new offline map download.
    ///
    /// # Errors
    /// `update_pending` when an update is queued; `invalid_input` when another download runs.
    pub fn begin_map_download(&self) -> Result<MapDownloadSlot, CommandError> {
        let work = self.guard.start_work()?;
        let mut active = self
            .map_download
            .lock()
            .map_err(|_| CommandError::internal())?;
        if active.is_some() {
            return Err(Error::InvalidInput(
                "Another offline map download is already running. Cancel it or wait for it to finish."
                    .into(),
            )
            .into());
        }
        let cancel = Arc::new(AtomicBool::new(false));
        *active = Some(Arc::clone(&cancel));
        Ok(MapDownloadSlot {
            cancel,
            slot: Arc::clone(&self.map_download),
            _work: work,
        })
    }

    /// Signals the active offline map download to stop. Returns `true` when one was running.
    ///
    /// # Errors
    /// `internal` on a poisoned lock.
    pub fn cancel_map_download(&self) -> Result<bool, CommandError> {
        let active = self
            .map_download
            .lock()
            .map_err(|_| CommandError::internal())?;
        if let Some(flag) = active.as_ref() {
            flag.store(true, Ordering::Relaxed);
            Ok(true)
        } else {
            Ok(false)
        }
    }

    /// True while an offline map pack download is running.
    ///
    /// # Errors
    /// `internal` on a poisoned lock.
    pub fn map_download_active(&self) -> Result<bool, CommandError> {
        let active = self
            .map_download
            .lock()
            .map_err(|_| CommandError::internal())?;
        Ok(active.is_some())
    }

    /// Returns the shared HTTP client for offline map requests, creating it lazily once.
    ///
    /// # Errors
    /// `network` if TLS setup fails; `internal` on a poisoned lock.
    pub fn map_http_client(&self) -> Result<reqwest::Client, CommandError> {
        let mut slot = self.map_http.lock().map_err(|_| CommandError::internal())?;
        if let Some(client) = slot.as_ref() {
            return Ok(client.clone());
        }
        let client = build_http_client()?;
        *slot = Some(client.clone());
        Ok(client)
    }

    /// Returns the cached saved map packs list, loading `packs.json` on first access.
    ///
    /// # Errors
    /// `io`, `json` or `internal`.
    pub fn cached_map_packs(&self) -> Result<Vec<MapPack>, CommandError> {
        {
            let guard = self
                .map_packs
                .lock()
                .map_err(|_| CommandError::internal())?;
            if let Some(packs) = guard.as_ref() {
                return Ok(packs.clone());
            }
        }
        let loaded = load_packs(&self.paths)?;
        let mut guard = self
            .map_packs
            .lock()
            .map_err(|_| CommandError::internal())?;
        *guard = Some(loaded.clone());
        Ok(loaded)
    }

    /// Updates or clears the cached saved map packs list after a download or delete.
    pub fn set_cached_map_packs(&self, packs: Option<Vec<MapPack>>) {
        if let Ok(mut guard) = self.map_packs.lock() {
            *guard = packs;
        }
    }

    /// Fast in-memory check for whether any cached pack could contain tile `(z, x, y)`.
    ///
    /// # Errors
    /// `io`, `json` or `internal`.
    pub fn map_packs_cover(
        &self,
        z: u8,
        x: u32,
        y: u32,
    ) -> Result<Option<Vec<MapPack>>, CommandError> {
        if z > 22 || x >= (1_u32 << z) || y >= (1_u32 << z) {
            return Ok(None);
        }
        let packs = self.cached_map_packs()?;
        let coord = TileCoord { z, x, y };
        if packs.iter().any(|p| pack_may_hold_tile(p, coord)) {
            Ok(Some(packs))
        } else {
            Ok(None)
        }
    }
}

/// RAII handle for the single active offline map download; releases the slot and update
/// guard token automatically on finish, error or cancellation.
pub struct MapDownloadSlot {
    cancel: Arc<AtomicBool>,
    slot: Arc<Mutex<Option<Arc<AtomicBool>>>>,
    _work: Work,
}

impl MapDownloadSlot {
    pub fn cancel_flag(&self) -> &AtomicBool {
        &self.cancel
    }
}

impl Drop for MapDownloadSlot {
    fn drop(&mut self) {
        if let Ok(mut active) = self.slot.lock() {
            *active = None;
        }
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
