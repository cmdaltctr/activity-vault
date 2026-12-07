//! Per-watch job queue and mount tracker (design D4, task 3.3).
//!
//! Snapshots, manual watch imports and explicit watch writes acquire a [`WatchLease`] for
//! a unit ID so two jobs never read or write the same mounted volume at the same time.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use crate::error::CommandError;

#[derive(Debug, Default)]
struct QueueState {
    busy: HashSet<u32>,
    first_seen: HashMap<u32, Instant>,
    auto_triggered: HashSet<u32>,
}

/// Serialises access to each mounted watch unit ID without holding a lock across `.await`.
#[derive(Debug, Default)]
pub struct WatchQueue {
    state: Mutex<QueueState>,
    idle: Condvar,
}

/// Exclusive lease for one watch unit ID. Releases automatically when dropped.
#[derive(Debug)]
pub struct WatchLease {
    unit_id: u32,
    queue: Arc<WatchQueue>,
}

impl WatchQueue {
    /// Blocks until no other job holds `unit_id`, then returns an exclusive [`WatchLease`].
    ///
    /// # Errors
    /// [`CommandError::internal`] if the queue mutex is poisoned.
    pub fn acquire(self: &Arc<Self>, unit_id: u32) -> Result<WatchLease, CommandError> {
        let mut state = self.state.lock().map_err(|_| CommandError::internal())?;
        while state.busy.contains(&unit_id) {
            state = self
                .idle
                .wait(state)
                .map_err(|_| CommandError::internal())?;
        }
        state.busy.insert(unit_id);
        Ok(WatchLease {
            unit_id,
            queue: Arc::clone(self),
        })
    }

    /// Attempts to acquire an exclusive [`WatchLease`] without blocking.
    /// Returns `Ok(None)` if another job currently holds `unit_id`.
    ///
    /// # Errors
    /// [`CommandError::internal`] if the queue mutex is poisoned.
    pub fn try_acquire(self: &Arc<Self>, unit_id: u32) -> Result<Option<WatchLease>, CommandError> {
        let mut state = self.state.lock().map_err(|_| CommandError::internal())?;
        if state.busy.contains(&unit_id) {
            return Ok(None);
        }
        state.busy.insert(unit_id);
        Ok(Some(WatchLease {
            unit_id,
            queue: Arc::clone(self),
        }))
    }

    /// Updates mount times for currently visible watches and forgets watches that unmounted.
    pub fn sync_mounted(&self, unit_ids: &[u32], now: Instant) -> Result<(), CommandError> {
        let mounted: HashSet<u32> = unit_ids.iter().copied().collect();
        let mut state = self.state.lock().map_err(|_| CommandError::internal())?;
        state.first_seen.retain(|id, _| mounted.contains(id));
        state.auto_triggered.retain(|id| mounted.contains(id));
        for &id in &mounted {
            state.first_seen.entry(id).or_insert(now);
        }
        Ok(())
    }

    /// Marks `unit_id` as scheduled for automatic backup on this mount and returns remaining
    /// delay until `mount_delay` has elapsed since mount. Returns `None` if already scheduled.
    pub fn claim_auto_backup(
        &self,
        unit_id: u32,
        mount_delay: Duration,
        now: Instant,
    ) -> Result<Option<Duration>, CommandError> {
        let mut state = self.state.lock().map_err(|_| CommandError::internal())?;
        if !state.auto_triggered.insert(unit_id) {
            return Ok(None);
        }
        let first = *state.first_seen.entry(unit_id).or_insert(now);
        let elapsed = now.saturating_duration_since(first);
        Ok(Some(mount_delay.saturating_sub(elapsed)))
    }
}

impl Drop for WatchLease {
    fn drop(&mut self) {
        if let Ok(mut state) = self.queue.state.lock() {
            state.busy.remove(&self.unit_id);
            self.queue.idle.notify_all();
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::thread;

    use super::*;

    #[test]
    fn serialises_jobs_per_unit_id_while_other_units_run_freely() {
        let queue = Arc::new(WatchQueue::default());
        let active_unit_1 = Arc::new(AtomicUsize::new(0));
        let max_concurrent_1 = Arc::new(AtomicUsize::new(0));

        let lease_2 = queue.acquire(2).unwrap();

        let q1 = Arc::clone(&queue);
        let a1 = Arc::clone(&active_unit_1);
        let m1 = Arc::clone(&max_concurrent_1);
        let t1 = thread::spawn(move || {
            let _lease = q1.acquire(1).unwrap();
            let now = a1.fetch_add(1, Ordering::SeqCst) + 1;
            m1.fetch_max(now, Ordering::SeqCst);
            thread::sleep(Duration::from_millis(30));
            a1.fetch_sub(1, Ordering::SeqCst);
        });

        let q1b = Arc::clone(&queue);
        let a1b = Arc::clone(&active_unit_1);
        let m1b = Arc::clone(&max_concurrent_1);
        let t2 = thread::spawn(move || {
            let _lease = q1b.acquire(1).unwrap();
            let now = a1b.fetch_add(1, Ordering::SeqCst) + 1;
            m1b.fetch_max(now, Ordering::SeqCst);
            thread::sleep(Duration::from_millis(30));
            a1b.fetch_sub(1, Ordering::SeqCst);
        });

        t1.join().unwrap();
        t2.join().unwrap();
        drop(lease_2);
        assert_eq!(max_concurrent_1.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn auto_backup_claim_fires_once_per_mount_until_unplugged() {
        let queue = WatchQueue::default();
        let t0 = Instant::now();
        queue.sync_mounted(&[42], t0).unwrap();

        let delay = Duration::from_secs(10);
        assert_eq!(
            queue
                .claim_auto_backup(42, delay, t0 + Duration::from_secs(3))
                .unwrap(),
            Some(Duration::from_secs(7))
        );
        assert_eq!(
            queue
                .claim_auto_backup(42, delay, t0 + Duration::from_secs(5))
                .unwrap(),
            None
        );

        // Unplugging resets tracking so the next mount can claim again.
        queue
            .sync_mounted(&[], t0 + Duration::from_secs(6))
            .unwrap();
        let t1 = t0 + Duration::from_secs(12);
        queue.sync_mounted(&[42], t1).unwrap();
        assert_eq!(
            queue
                .claim_auto_backup(42, delay, t1 + Duration::from_secs(12))
                .unwrap(),
            Some(Duration::ZERO)
        );
    }

    #[test]
    fn try_acquire_returns_none_while_unit_is_busy() {
        let queue = Arc::new(WatchQueue::default());
        let lease = queue.try_acquire(7).unwrap();
        assert!(lease.is_some());
        assert!(queue.try_acquire(7).unwrap().is_none());
        drop(lease);
        assert!(queue.try_acquire(7).unwrap().is_some());
    }
}
