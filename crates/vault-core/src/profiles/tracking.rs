//! Records deletes and watch owner changes in `profiles.json`, so iCloud sync can carry them
//! to the other Mac instead of undoing them (ADR-026).

use std::time::{SystemTime, UNIX_EPOCH};

use uuid::Uuid;

use super::model::{DeletedProfile, ProfilesFile, WatchOwner};

/// Milliseconds since the Unix epoch on this Mac's clock.
fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|elapsed| i64::try_from(elapsed.as_millis()).ok())
        .unwrap_or(0)
}

/// Remembers that profile `id` was deleted. Keeps the first time when it is already known.
pub(super) fn record_delete(file: &mut ProfilesFile, id: Uuid) {
    if file.deleted_profiles.iter().any(|d| d.id == id) {
        return;
    }
    let at = file.deleted_profiles.partition_point(|d| d.id < id);
    file.deleted_profiles.insert(
        at,
        DeletedProfile {
            id,
            deleted_at: now_ms(),
        },
    );
}

/// Remembers that watch `unit_id` now belongs to `owner`. The new time is always later than
/// the change it replaces, even when this Mac's clock is behind the other Mac's.
pub(super) fn record_owner(file: &mut ProfilesFile, unit_id: u32, owner: Uuid) {
    let now = now_ms();
    if let Some(record) = file.watch_owners.iter_mut().find(|o| o.unit_id == unit_id) {
        record.changed_at = now.max(record.changed_at.saturating_add(1));
        record.owner = owner;
        return;
    }
    let at = file.watch_owners.partition_point(|o| o.unit_id < unit_id);
    file.watch_owners.insert(
        at,
        WatchOwner {
            unit_id,
            owner,
            changed_at: now,
        },
    );
}
