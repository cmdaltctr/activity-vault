//! The update guard (task 11.1, design D12, spec app-updates "Do not update during an import").
//!
//! Imports and rebuilds hold a [`Work`] token while they run. Once the user chooses
//! "Update and restart", [`UpdateGuard::queue_update`] is set:
//!
//! - new work is refused with [`Error::UpdatePending`] ("An update is being installed");
//! - work that already runs goes on, and [`UpdateGuard::wait_until_idle`] blocks until the
//!   last token is dropped, so the app installs and restarts only when nothing runs.
//!
//! A failed download or install calls [`UpdateGuard::cancel_update`], so imports work again.
//! A plain "Restart" goes through [`UpdateGuard::claim_restart`], which is refused while
//! an update is queued or work runs, and otherwise blocks new work the same way.
//!
//! The state is two plain values, so a poisoned lock is recovered, never a panic.

use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};

use vault_core::Error;

#[derive(Debug, Default)]
struct GuardState {
    /// Imports and rebuilds that hold a token now.
    running: u32,
    /// "Update and restart" was chosen and the update has not failed.
    update_queued: bool,
}

/// Counts running imports and rebuilds, and refuses new ones once an update is queued.
#[derive(Debug, Default)]
pub struct UpdateGuard {
    state: Mutex<GuardState>,
    idle: Condvar,
}

/// Held by one running import or rebuild. Dropping it ends the work.
#[derive(Debug)]
pub struct Work {
    guard: Arc<UpdateGuard>,
}

impl UpdateGuard {
    /// Starts one import or rebuild.
    ///
    /// # Errors
    /// [`Error::UpdatePending`] once an update is queued.
    pub fn start_work(self: &Arc<Self>) -> Result<Work, Error> {
        let mut state = self.lock();
        if state.update_queued {
            return Err(Error::UpdatePending);
        }
        state.running += 1;
        Ok(Work {
            guard: Arc::clone(self),
        })
    }

    /// Queues an update: from now on [`UpdateGuard::start_work`] refuses. Returns `false`
    /// and changes nothing when an update is already queued, so two installs never run at
    /// once and the failure of a second one cannot clear the first.
    pub fn queue_update(&self) -> bool {
        let mut state = self.lock();
        let queued = !state.update_queued;
        state.update_queued = true;
        queued
    }

    /// Clears a queued update after a failed download or install.
    pub fn cancel_update(&self) {
        self.lock().update_queued = false;
    }

    /// Claims a plain restart ("Restart" outside the updater). Under one lock it checks
    /// that no update is being downloaded or installed and that no work runs, then queues
    /// the restart like an update, so no job can start between this check and the exit.
    /// The app exits right after, so the claim is never cleared.
    ///
    /// # Errors
    /// [`Error::UpdatePending`] while an update is queued (it restarts the app itself);
    /// [`Error::InvalidInput`] while an import, rebuild or watch write runs. Neither
    /// changes anything.
    pub fn claim_restart(&self) -> Result<(), Error> {
        let mut state = self.lock();
        if state.update_queued {
            return Err(Error::UpdatePending);
        }
        if state.running > 0 {
            return Err(Error::InvalidInput(
                "Wait for the running import, rebuild or watch backup to finish before \
                 restarting."
                    .into(),
            ));
        }
        state.update_queued = true;
        Ok(())
    }

    /// Blocks until no import or rebuild runs. Call it on a blocking thread.
    pub fn wait_until_idle(&self) {
        let mut state = self.lock();
        while state.running > 0 {
            state = self
                .idle
                .wait(state)
                .unwrap_or_else(PoisonError::into_inner);
        }
    }

    fn lock(&self) -> MutexGuard<'_, GuardState> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

impl Drop for Work {
    fn drop(&mut self) {
        let mut state = self.guard.lock();
        state.running = state.running.saturating_sub(1);
        if state.running == 0 {
            self.guard.idle.notify_all();
        }
    }
}

#[cfg(test)]
#[path = "guard_tests.rs"]
mod tests;
