//! The watch poll in the app state (task 5.6, design D5).
//!
//! The UI calls [`AppState::detect_watches`] every 3 seconds while a profile is open. The
//! hash cache keeps each file's hash between polls, so a repeat poll reads only new or
//! changed files, and the sessions lock is held only for the seen-file queries.

use vault_core::watch::poll::{WatchStatus, count_unseen};
use vault_core::watch::{activity_files, find_watches};

use super::AppState;
use crate::error::CommandError;

impl AppState {
    /// The mounted watches, sorted by volume name, each with its owner and the number of
    /// activity files the open profile has not seen. Only reads the volumes.
    ///
    /// # Errors
    /// `invalid_input` when no profile is open; `volume_access_denied` when macOS refuses
    /// access to a watch; `io` when a watch cannot be read (for example it was unplugged
    /// during the poll); `sqlite`, `json`; `internal` for a poisoned lock.
    pub fn detect_watches(&self) -> Result<Vec<WatchStatus>, CommandError> {
        self.with_open(|_| Ok(()))?;
        let mut found = Vec::new();
        {
            let mut cache = self
                .hash_cache
                .lock()
                .map_err(|_| CommandError::internal())?;
            let mut listed = Vec::new();
            for watch in find_watches(&self.volumes_root)? {
                let files = activity_files(&watch.activity_dir)?;
                let hashes = cache.hashes(&files)?;
                listed.extend(files);
                found.push((watch, hashes));
            }
            cache.keep_only(&listed);
        }
        found
            .into_iter()
            .map(|(watch, hashes)| {
                let owner = self.store.owner_of(watch.unit_id)?;
                Ok(WatchStatus {
                    unit_id: watch.unit_id,
                    model: watch.model,
                    owner_id: owner.map(|id| id.hyphenated().to_string()),
                    new_files: self.with_open(|conn| count_unseen(conn, &hashes))?,
                })
            })
            .collect()
    }
}
