# ADR-016: Default-enabled automatic iCloud Drive sync with per-Mac opt-out toggles

- **Date:** 2026-12-07
- **Status:** Accepted
- **Supersedes:** [ADR-012](./012-icloud-drive-archive-and-backup-sync.md)
- **Deciders:** Project owner

## Context

Under [ADR-012](./012-icloud-drive-archive-and-backup-sync.md), iCloud Drive sync ran only when the user opened Settings and clicked **Sync with iCloud**. In practice most users forget to create the backup folder or trigger a sync after importing activities or taking a watch backup, leaving their second Mac stale or risking data loss if a Mac fails.

At the same time, some users may want to run strictly locally on a given Mac, or keep iCloud Drive enabled while syncing only manually on demand.

## Decision

Enable iCloud Drive backup sync and automatic syncing by default when macOS iCloud Drive is signed in, while storing independent per-Mac preferences in `<data>/icloud-sync.json` (never synced to iCloud):

- **Defaults:** `{ "enabled": true, "autoSync": true }` when `icloud-sync.json` does not exist yet.
- **Automatic folder creation and background sync:** On app launch, after an import ends (`end_import`), after a watch snapshot completes (`take_watch_snapshot`), and when the user turns both toggles back on, Rust spawns a non-blocking background sync (`spawn_auto_sync`) that creates `~/Library/Mobile Documents/com~apple~CloudDocs/Activity Vault/` (applying the custom `icon.icns` Finder icon) and runs the same checksum-verified two-way sync defined in ADR-012.
- **Per-Mac controls in Settings > iCloud Drive:**
  - **Enable iCloud Drive sync** (`enabled`, default ON): turning this OFF blocks both automatic and manual sync on this Mac (`sync_with_icloud` returns `invalid_input`).
  - **Auto-sync** (`autoSync`, default ON, disabled when `enabled` is OFF): turning this OFF stops automatic background syncs while still letting the user click **Sync now** on demand.
- **Unchanged safety guarantees from ADR-012:**
  - Only `profiles.json`, SHA-256 archived `.FIT` files, and verified watch snapshots sync. Live SQLite databases (`activities.db`, `-wal`, `-shm`) never touch iCloud Drive.
  - Profiles pulled from iCloud Drive keep `agentAccess: "off"`.
  - Sync runs serialise behind `AppState::icloud_sync_lock` and acquire an `UpdateGuard` `Work` token so updates never race with sync.
  - Sync outcomes and warnings log privacy-safe counts and error kinds under target `"icloud"` (`ADR-015`).

## Consequences

### Positive

- New and existing users get an automatic, checksum-verified iCloud Drive backup folder created on first launch with zero extra setup.
- New imports and watch snapshots propagate to iCloud Drive automatically instead of relying on manual clicks.
- Users who prefer manual-only sync or purely local storage can turn off **Auto-sync** or **Enable iCloud Drive sync** per Mac in Settings.

### Negative

- If iCloud Drive is signed in on a Mac, archives and watch snapshots copy to the user's own iCloud Drive folder automatically unless the user turns the toggle off.

### Neutral

- Each Mac keeps its own `icloud-sync.json`, so disabling sync on one machine does not disable it on another.

## Alternatives Considered

| Option                                     | Rejected because                                                              |
| ------------------------------------------ | ----------------------------------------------------------------------------- |
| **Keep purely manual opt-in sync**         | Most users forget to enable or trigger sync before a drive or watch failure.  |
| **Sync `icloud-sync.json` through iCloud** | Disabling sync on a work Mac would unexpectedly disable it on a personal Mac. |
| **Single on/off switch without Auto-sync** | Users who want iCloud Drive enabled for manual syncs only need a middle mode. |

## References

- [ADR-012](./012-icloud-drive-archive-and-backup-sync.md) (superseded)
- [ADR-015](./015-privacy-safe-diagnostic-logs-and-mcp-tool.md)
- [IPC API](../api/ipc.md)
