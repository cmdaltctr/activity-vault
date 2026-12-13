//! Cross-process rate limits for the free public services (saved-routes design D7,
//! ADR-023).
//!
//! The GUI and every `--mcp` process share one budget per service. Each service has a
//! file under `<data>/net/` holding the next allowed request time in Unix milliseconds.
//! A caller takes an exclusive `flock` on the file, reserves the next slot, writes the
//! time after it, and releases the lock before it sleeps, so no lock is ever held across
//! an `.await`.

use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use rustix::fs::{FlockOperation, flock};
use rustix::io::Errno;
use vault_core::Error;
use vault_core::paths::VaultPaths;

/// Minimum gap between Photon place searches (1 request per second).
pub const MIN_PHOTON_INTERVAL: Duration = Duration::from_millis(1_000);

/// Minimum gap between Valhalla routing requests.
pub const MIN_VALHALLA_INTERVAL: Duration = Duration::from_millis(1_100);

/// Longest wait a caller accepts. A stored time further ahead (for example after the
/// clock moved back) is treated as stale, so a request never hangs for long.
const MAX_WAIT: Duration = Duration::from_secs(30);

/// A rate limit shared through a file by every process that opens the same data folder.
#[derive(Debug, Clone)]
pub struct FileThrottle {
    path: PathBuf,
    min_gap: Duration,
}

impl FileThrottle {
    /// A throttle on the file at `path` with `min_gap` between requests.
    pub fn new(path: PathBuf, min_gap: Duration) -> Self {
        Self { path, min_gap }
    }

    /// The Photon place search throttle: `<data>/net/photon.throttle`, 1.0 s.
    pub fn photon(paths: &VaultPaths) -> Self {
        Self::new(paths.net_dir().join("photon.throttle"), MIN_PHOTON_INTERVAL)
    }

    /// The Valhalla routing throttle: `<data>/net/valhalla.throttle`, 1.1 s.
    pub fn valhalla(paths: &VaultPaths) -> Self {
        Self::new(
            paths.net_dir().join("valhalla.throttle"),
            MIN_VALHALLA_INTERVAL,
        )
    }

    /// Waits until this caller's request slot. The file work runs on a blocking thread
    /// and the lock is released before the sleep.
    ///
    /// # Errors
    /// [`Error::Io`] when the throttle file cannot be created, locked, read or written.
    pub async fn wait_turn(&self) -> Result<(), Error> {
        let throttle = self.clone();
        let wait = tokio::task::spawn_blocking(move || throttle.reserve())
            .await
            .map_err(|_| Error::Io(std::io::Error::other("throttle task stopped")))??;
        if !wait.is_zero() {
            tokio::time::sleep(wait).await;
        }
        Ok(())
    }

    /// Reserves the next request slot under the file lock and returns how long to wait
    /// for it. Blocks only for the lock and a few bytes of file I/O.
    fn reserve(&self) -> Result<Duration, Error> {
        let mut file = open_locked(&self.path)?;
        let now = now_ms();
        let max_wait = millis(MAX_WAIT);
        let stored = read_next_allowed(&mut file);
        let slot = if stored > now.saturating_add(max_wait) {
            now
        } else {
            stored.max(now)
        };
        let next = slot.saturating_add(millis(self.min_gap));
        file.set_len(0)?;
        file.seek(SeekFrom::Start(0))?;
        file.write_all(next.to_string().as_bytes())?;
        file.flush()?;
        // Release before the caller sleeps. A failed unlock is harmless: dropping the file
        // just below releases the lock too.
        let _ = flock(&file, FlockOperation::Unlock);
        drop(file);
        Ok(Duration::from_millis(slot - now))
    }
}

/// Opens (creating when missing) and exclusively locks the throttle file.
fn open_locked(path: &Path) -> Result<File, Error> {
    if let Some(folder) = path.parent() {
        fs::create_dir_all(folder)?;
    }
    let file = OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(path)?;
    loop {
        match flock(&file, FlockOperation::LockExclusive) {
            Ok(()) => return Ok(file),
            Err(Errno::INTR) => {}
            Err(err) => return Err(Error::Io(std::io::Error::from(err))),
        }
    }
}

/// The stored next allowed time; an empty or damaged file counts as no reservation.
fn read_next_allowed(file: &mut File) -> u64 {
    let mut text = String::new();
    if file.read_to_string(&mut text).is_err() {
        return 0;
    }
    text.trim().parse().unwrap_or(0)
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

fn millis(duration: Duration) -> u64 {
    u64::try_from(duration.as_millis()).unwrap_or(u64::MAX)
}

/// Throttle files in a temporary folder, removed when the test ends.
#[cfg(test)]
pub(crate) mod test_support {
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::time::Duration;

    use super::FileThrottle;

    /// A temporary folder for throttle files.
    pub struct ThrottleDir(pub PathBuf);

    impl ThrottleDir {
        pub fn new() -> Self {
            static NEXT: AtomicU32 = AtomicU32::new(0);
            let n = NEXT.fetch_add(1, Ordering::Relaxed);
            let dir = std::env::temp_dir().join(format!(
                "activity-vault-throttle-test-{}-{n}",
                std::process::id()
            ));
            let _ = std::fs::remove_dir_all(&dir);
            Self(dir)
        }

        /// A throttle on `<dir>/<name>` with `min_gap`.
        pub fn throttle(&self, name: &str, min_gap: Duration) -> FileThrottle {
            FileThrottle::new(self.0.join(name), min_gap)
        }
    }

    impl Drop for ThrottleDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
}

#[cfg(test)]
mod tests {
    use std::time::Instant;

    use super::test_support::ThrottleDir;
    use super::*;

    const GAP: Duration = Duration::from_millis(80);
    /// Slack for whole-millisecond storage and timer rounding.
    const SLACK: Duration = Duration::from_millis(5);

    /// The next allowed time stored in `<dir>/<name>`.
    fn stored(dir: &ThrottleDir, name: &str) -> u64 {
        fs::read_to_string(dir.0.join(name))
            .unwrap()
            .parse()
            .unwrap()
    }

    #[test]
    fn reservations_from_separate_instances_queue_without_holding_the_lock() {
        let dir = ThrottleDir::new();
        let gap = Duration::from_secs(5);
        // Two instances on one file stand in for the GUI and an --mcp process.
        let gui = dir.throttle("photon.throttle", gap);
        let mcp = dir.throttle("photon.throttle", gap);
        let start = Instant::now();
        assert_eq!(gui.reserve().unwrap(), Duration::ZERO);
        let first_next = stored(&dir, "photon.throttle");
        let second = mcp.reserve().unwrap();
        let second_next = stored(&dir, "photon.throttle");
        let third = gui.reserve().unwrap();
        assert_eq!(second_next, first_next + 5_000);
        assert_eq!(stored(&dir, "photon.throttle"), second_next + 5_000);
        assert!(
            second > Duration::from_secs(4) && second <= gap,
            "{second:?}"
        );
        assert!(
            third > Duration::from_secs(9) && third <= gap * 2,
            "{third:?}"
        );
        // Each call only reserved its slot: nothing slept while holding the lock.
        assert!(start.elapsed() < Duration::from_secs(1));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 3)]
    async fn concurrent_callers_on_one_file_are_spaced_by_the_gap() {
        let dir = ThrottleDir::new();
        let start = Instant::now();
        let tasks: Vec<_> = (0..3)
            .map(|_| {
                let throttle = dir.throttle("photon.throttle", GAP);
                tokio::spawn(async move {
                    throttle.wait_turn().await.unwrap();
                    Instant::now()
                })
            })
            .collect();
        let mut done = Vec::new();
        for task in tasks {
            done.push(task.await.unwrap());
        }
        done.sort();
        // Sleeps never end early, so the k-th caller finishes at least k gaps after start.
        for (k, finished) in (0_u32..).zip(&done) {
            assert!(*finished - start + SLACK >= GAP * k, "caller {k}");
        }
    }

    #[test]
    fn a_damaged_or_far_future_file_does_not_block_requests() {
        let dir = ThrottleDir::new();
        let throttle = dir.throttle("photon.throttle", GAP);
        fs::create_dir_all(&dir.0).unwrap();
        fs::write(dir.0.join("photon.throttle"), "not a time").unwrap();
        assert_eq!(throttle.reserve().unwrap(), Duration::ZERO);

        let far = now_ms() + 3_600_000;
        fs::write(dir.0.join("photon.throttle"), far.to_string()).unwrap();
        assert_eq!(throttle.reserve().unwrap(), Duration::ZERO);
        assert!(
            stored(&dir, "photon.throttle") < far,
            "the stale time is replaced"
        );
    }

    #[test]
    fn service_throttles_use_their_own_files_and_gaps() {
        let paths = VaultPaths::new("/home/test");
        let photon = FileThrottle::photon(&paths);
        let valhalla = FileThrottle::valhalla(&paths);
        assert_eq!(photon.path, paths.net_dir().join("photon.throttle"));
        assert_eq!(photon.min_gap, Duration::from_secs(1));
        assert_eq!(valhalla.path, paths.net_dir().join("valhalla.throttle"));
        assert_eq!(valhalla.min_gap, Duration::from_millis(1_100));
    }
}
