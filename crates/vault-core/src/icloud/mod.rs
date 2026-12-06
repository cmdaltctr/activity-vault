//! Opt-in two-way sync with iCloud Drive (`Activity Vault` folder, ADR-012).
//!
//! Syncs only `profiles.json`, immutable SHA-256 archived `.fit` files, and immutable
//! verified watch snapshots. Live SQLite databases (`activities.db`, `-wal`, `-shm`) are
//! never synced.

pub mod sync;

pub use sync::{IcloudSyncOutcome, IcloudSyncStatus, icloud_status, sync_with_icloud};
