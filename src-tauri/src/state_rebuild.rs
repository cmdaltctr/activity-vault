//! The rebuild session in the app state (task 5.8, design D13).
//!
//! A rebuild needs no open profile: a database from an older version cannot be opened, and
//! that is when the UI offers "Rebuild database". When the profile is open, its connection
//! is closed first, and the profile cannot be opened again until the rebuild ends. The
//! live database is only touched by the swap in [`AppState::commit_rebuild`].

use vault_core::import::rebuild::{
    RebuildCounts, RebuildSession, RebuildStart, abort_rebuild, begin_rebuild, commit_rebuild,
};
use vault_core::logging::LogLevel;
use vault_core::{Error, Uuid};

use super::{AppState, OpenProfile, RebuildJob, Sessions, is_session};
use crate::error::CommandError;

impl AppState {
    /// Starts a rebuild of profile `profile`'s database from its archive, and closes the
    /// profile if it is open.
    ///
    /// # Errors
    /// `update_pending` once an update is queued; `invalid_input` when a rebuild already
    /// runs or the profile has a running import; `not_found` for an unknown profile;
    /// `io` or `sqlite` when the new database cannot be created; `internal` for a
    /// poisoned lock.
    pub fn begin_rebuild(&self, profile: Uuid) -> Result<RebuildStart, CommandError> {
        let work = self.guard.start_work()?;
        let mut sessions = self.lock_sessions()?;
        if sessions.rebuild.is_some() {
            return Err(Error::InvalidInput(
                "A rebuild is already running. Wait for it to finish.".into(),
            )
            .into());
        }
        let open = sessions.open.as_ref().filter(|open| open.id == profile);
        if open.is_some_and(|open| open.import.is_some()) {
            return Err(Error::InvalidInput(
                "An import is running in this profile. Finish or cancel it first.".into(),
            )
            .into());
        }
        let reopen = open.is_some();
        self.store.get(profile)?;
        let session = begin_rebuild(&self.paths, profile)?;
        if reopen {
            sessions.open = None;
        }
        let id = Uuid::new_v4();
        let total = u32::try_from(session.hashes().len()).unwrap_or(u32::MAX);
        let file_kinds = session.kinds().to_vec();
        sessions.rebuild = Some(RebuildJob {
            id,
            profile,
            reopen,
            session,
            _work: work,
        });
        self.log(
            LogLevel::Info,
            "rebuild",
            "Database rebuild started",
            Some(serde_json::json!({ "totalFiles": total })),
        );
        Ok(RebuildStart {
            session_id: id.hyphenated().to_string(),
            total,
            file_kinds,
        })
    }

    /// Runs `step` on rebuild session `session_id`.
    ///
    /// # Errors
    /// `invalid_input` when that rebuild is not running; any error from `step`;
    /// `internal` for a poisoned lock.
    pub fn with_rebuild<T>(
        &self,
        session_id: &str,
        step: impl FnOnce(&mut RebuildSession) -> vault_core::Result<T>,
    ) -> Result<T, CommandError> {
        let mut sessions = self.lock_sessions()?;
        let job = sessions
            .rebuild
            .as_mut()
            .filter(|job| is_session(job.id, session_id))
            .ok_or_else(rebuild_ended)?;
        Ok(step(&mut job.session)?)
    }

    /// Swaps the new database in, then opens the rebuilt profile (closing any other).
    ///
    /// When the swap fails, the old database is unchanged and is opened again if the
    /// profile was open as the rebuild began (spec "Rebuild fails": still in use).
    ///
    /// # Errors
    /// - `invalid_input` when that rebuild is not running, or not every file was handled.
    /// - `io` or `sqlite` when the swap fails; the old database stays and is open again
    ///   if it was open before.
    /// - `profile_closed` when the profile was open before but cannot be opened now. The
    ///   message is the swap error (or the open error) plus a note.
    /// - The open errors of [`AppState::open_profile`] for a profile that was not open.
    /// - `internal` for a poisoned lock.
    pub fn commit_rebuild(&self, session_id: &str) -> Result<RebuildCounts, CommandError> {
        let mut sessions = self.lock_sessions()?;
        let job = take_job(&mut sessions, session_id)?;
        sessions.open = None;
        let committed = commit_rebuild(job.session).map_err(CommandError::from);
        match &committed {
            Ok(counts) => self.log(
                LogLevel::Info,
                "rebuild",
                "Database rebuild complete",
                Some(serde_json::json!({
                    "filesRead": counts.files_read,
                    "activityFiles": counts.activity_files_stored,
                    "activities": counts.activities_stored,
                    "monitoring": counts.monitoring_stored,
                    "json": counts.json_stored,
                    "damaged": counts.damaged,
                })),
            ),
            Err(err) => self.log(
                LogLevel::Error,
                "rebuild",
                "Database rebuild failed",
                Some(serde_json::json!({ "kind": err.kind() })),
            ),
        }
        if committed.is_err() && !job.reopen {
            return committed;
        }
        // The new database after a good swap, the old one after a failed swap.
        match self.open_connection(job.profile) {
            Ok(open) => {
                sessions.open = Some(open);
                committed
            }
            Err(open_error) => {
                let cause = committed.err().unwrap_or(open_error);
                Err(if job.reopen {
                    CommandError::profile_closed(&cause)
                } else {
                    cause
                })
            }
        }
    }

    /// Deletes the new database and keeps the old one. The profile is opened again when
    /// it was open as the rebuild began.
    ///
    /// # Errors
    /// `invalid_input` when that rebuild is not running; `io` when the new database cannot
    /// be deleted (the next rebuild deletes it); the open errors of
    /// [`AppState::open_profile`]; `internal` for a poisoned lock.
    pub fn abort_rebuild(&self, session_id: &str) -> Result<(), CommandError> {
        let mut sessions = self.lock_sessions()?;
        let job = take_job(&mut sessions, session_id)?;
        abort_rebuild(job.session)?;
        if job.reopen {
            sessions.open = Some(self.open_connection(job.profile)?);
        }
        Ok(())
    }

    fn open_connection(&self, id: Uuid) -> Result<OpenProfile, CommandError> {
        let conn = vault_core::db::open_app(&self.paths.database(id))?;
        Ok(OpenProfile {
            id,
            conn,
            import: None,
        })
    }
}

/// Removes rebuild `session_id` from the sessions. Its work token ends when it drops.
fn take_job(sessions: &mut Sessions, session_id: &str) -> Result<RebuildJob, CommandError> {
    let matches = sessions
        .rebuild
        .as_ref()
        .is_some_and(|job| is_session(job.id, session_id));
    sessions
        .rebuild
        .take_if(|_| matches)
        .ok_or_else(|| rebuild_ended().into())
}

fn rebuild_ended() -> Error {
    Error::InvalidInput("This rebuild has ended. Start the rebuild again.".into())
}
