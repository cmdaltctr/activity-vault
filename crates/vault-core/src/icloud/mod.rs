//! Automatic-by-default two-way sync with iCloud Drive (`Activity Vault` folder, ADR-016).
//!
//! Syncs only `profiles.json`, immutable SHA-256 archived `.fit` files, and immutable
//! verified watch snapshots. Live SQLite databases (`activities.db`, `-wal`, `-shm`) are
//! never synced. Each Mac keeps its own `enabled` and `auto_sync` toggles in
//! `<data>/icloud-sync.json`. Deletes and watch moves carry over between Macs (ADR-026).

mod merge;
pub mod settings;
pub mod sync;

pub use settings::{IcloudSyncSettings, load_icloud_settings, save_icloud_settings};
pub use sync::{IcloudSyncOutcome, IcloudSyncStatus, icloud_status, sync_with_icloud};
