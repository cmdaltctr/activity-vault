//! The import session in the app state (tasks 5.1, 5.5, design D2).
//!
//! [`AppState::start_import`] runs the long steps without the sessions lock: the dialog,
//! the scan and the hashing. It then takes the lock, checks the same profile is still
//! open, and stores the session in that profile. The session ends with
//! [`AppState::end_import`], when the profile is closed or switched, or when the app quits.
//! Each end deletes the zip extraction folder.

use std::path::Path;

use serde_json::json;
use vault_core::db::Connection;
use vault_core::import::scan::{Candidate, Scan, scan_source};
use vault_core::import::session::{
    HashedFiles, ImportPlan, ImportProgress, ImportSession, ImportSource, hash_files,
    watch_candidates,
};
use vault_core::logging::LogLevel;
use vault_core::watch::{find_watches, watch_error};
use vault_core::{Error, Uuid};

use super::{AppState, ImportJob, PickKind, is_session, no_open_profile};
use crate::error::CommandError;
use crate::guard::Work;
use crate::watch_queue::WatchLease;

/// The files to hash, the scan that owns any extracted files, and whether they are on a
/// watch (so a refused read becomes the "Removable Volumes" error).
struct Found {
    candidates: Vec<Candidate>,
    scan: Option<Scan>,
    on_watch: bool,
}

impl AppState {
    /// Starts an import into the open profile. Returns `None` when the user cancels the
    /// dialog.
    ///
    /// # Errors
    /// `update_pending` once an update is queued; `invalid_input` when no profile is
    /// open, an import already runs, or the profile was closed meanwhile; scan errors
    /// (`invalid_input` for zip limits, `io`); for a watch, `not_found` when it is not
    /// mounted, `watch_owned` when another profile owns it, `volume_access_denied`.
    pub fn start_import(
        &self,
        source: &ImportSource,
        on_progress: impl FnMut(ImportProgress),
    ) -> Result<Option<ImportPlan>, CommandError> {
        let work = self.guard.start_work()?;
        let profile = self.import_target()?;
        let watch_lease = match source {
            ImportSource::Watch { unit_id } => Some(self.watch_queue.acquire(*unit_id)?),
            ImportSource::Folder | ImportSource::Zip => None,
        };
        let source_kind = match source {
            ImportSource::Folder => "folder",
            ImportSource::Zip => "zip",
            ImportSource::Watch { .. } => "watch",
        };
        let Some(found) = self.find_files(profile, source).inspect_err(|err| {
            self.log(
                LogLevel::Warn,
                "import",
                "Import scan failed",
                Some(json!({ "source": source_kind, "kind": err.kind() })),
            );
        })?
        else {
            return Ok(None);
        };
        let hashed = hash_files(found.candidates, found.scan, on_progress).map_err(|error| {
            let mapped = if found.on_watch {
                watch_error(error)
            } else {
                error
            };
            let cmd_err = CommandError::from(mapped);
            self.log(
                LogLevel::Error,
                "import",
                "Import hashing failed",
                Some(json!({ "source": source_kind, "kind": cmd_err.kind() })),
            );
            cmd_err
        })?;
        let plan = self.store_import(profile, hashed, work, watch_lease)?;
        self.log(
            LogLevel::Info,
            "import",
            "Import planned",
            Some(json!({
                "source": source_kind,
                "total": plan.total,
                "newFileCount": plan.new_files.len(),
                "duplicateFiles": plan.duplicate_files,
                "unreadableFileCount": plan.unreadable_files.len()
            })),
        );
        Ok(Some(plan))
    }

    /// Runs `step` on the import session `session_id`, the open profile's connection and
    /// its archive folder.
    ///
    /// # Errors
    /// `invalid_input` when that import is not running; any error from `step`;
    /// `internal` for a poisoned lock.
    pub fn with_import<T>(
        &self,
        session_id: &str,
        step: impl FnOnce(&mut ImportSession, &mut Connection, &Path) -> vault_core::Result<T>,
    ) -> Result<T, CommandError> {
        let mut sessions = self.lock_sessions()?;
        let open = sessions.open.as_mut().ok_or_else(import_ended)?;
        let job = open
            .import
            .as_mut()
            .filter(|job| is_session(job.session.id(), session_id))
            .ok_or_else(import_ended)?;
        let archive_dir = self.paths.archive_dir(open.id);
        Ok(step(&mut job.session, &mut open.conn, &archive_dir)?)
    }

    /// Ends import `session_id` and deletes its extraction folder. Does nothing when that
    /// import is not running (it may have ended with its profile).
    ///
    /// # Errors
    /// `io` when the extraction folder cannot be deleted (it is deleted at the next
    /// launch); `internal` for a poisoned lock.
    pub fn end_import(&self, session_id: &str) -> Result<(), CommandError> {
        let mut sessions = self.lock_sessions()?;
        let Some(open) = sessions.open.as_mut() else {
            return Ok(());
        };
        let matches = open
            .import
            .as_ref()
            .is_some_and(|job| is_session(job.session.id(), session_id));
        if let Some(job) = open.import.take_if(|_| matches) {
            job.session.finish()?;
        }
        Ok(())
    }

    /// The open profile, when it can take a new import.
    fn import_target(&self) -> Result<Uuid, CommandError> {
        let sessions = self.lock_sessions()?;
        let open = sessions.open.as_ref().ok_or_else(no_open_profile)?;
        if open.import.is_some() {
            return Err(Error::InvalidInput(
                "An import is already running. Finish or cancel it first.".into(),
            )
            .into());
        }
        Ok(open.id)
    }

    /// The candidate files of `source`, or `None` when the dialog was cancelled.
    fn find_files(
        &self,
        profile: Uuid,
        source: &ImportSource,
    ) -> Result<Option<Found>, CommandError> {
        let kind = match source {
            ImportSource::Folder => PickKind::Folder,
            ImportSource::Zip => PickKind::Zip,
            ImportSource::Watch { unit_id } => return self.watch_files(profile, *unit_id),
        };
        let Some(path) = (self.picker)(kind) else {
            return Ok(None);
        };
        let scan = scan_source(&path, &self.paths.cache_dir())?;
        Ok(Some(Found {
            candidates: scan.candidates().to_vec(),
            scan: Some(scan),
            on_watch: false,
        }))
    }

    /// The activity files of the mounted watch `unit_id`. Links the watch to the profile
    /// first (spec profiles "First import from a watch"); a watch owned by another
    /// profile is refused with `watch_owned` until the user confirms the move.
    fn watch_files(&self, profile: Uuid, unit_id: u32) -> Result<Option<Found>, CommandError> {
        let watch = find_watches(&self.volumes_root)?
            .into_iter()
            .find(|watch| watch.unit_id == unit_id)
            .ok_or_else(|| {
                Error::NotFound("This watch is not plugged in. Plug it in and try again.".into())
            })?;
        self.store.link_watch(profile, unit_id, &watch.model)?;
        Ok(Some(Found {
            candidates: watch_candidates(&watch.activity_dir)?,
            scan: None,
            on_watch: true,
        }))
    }

    /// Plans the session and stores it in the open profile, if it is still `profile`.
    fn store_import(
        &self,
        profile: Uuid,
        hashed: HashedFiles,
        work: Work,
        watch_lease: Option<WatchLease>,
    ) -> Result<ImportPlan, CommandError> {
        let mut sessions = self.lock_sessions()?;
        let open = sessions
            .open
            .as_mut()
            .filter(|open| open.id == profile && open.import.is_none())
            .ok_or_else(|| {
                Error::InvalidInput(
                    "The profile was closed or another import started. Start the import again."
                        .into(),
                )
            })?;
        let session = ImportSession::plan(hashed, &open.conn)?;
        let plan = session.summary();
        open.import = Some(ImportJob {
            session,
            _work: work,
            _watch_lease: watch_lease,
        });
        Ok(plan)
    }
}

fn import_ended() -> Error {
    Error::InvalidInput("This import has ended. Start the import again.".into())
}
