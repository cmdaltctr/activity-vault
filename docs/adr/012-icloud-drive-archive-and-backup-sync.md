# ADR-012: Opt-in iCloud Drive sync for immutable archives and watch backups

- **Date:** 2026-12-06
- **Status:** Superseded by [ADR-016](./016-default-enabled-auto-icloud-sync.md)
- **Deciders:** Project owner

## Context

Activity Vault runs on two Macs with no cloud account, hosting, or telemetry. Moving to a second Mac or recovering after a hardware loss requires transferring profile metadata, original `.FIT` files, and full watch snapshots. Syncing SQLite WAL databases directly through cloud-drive folders risks corrupting database frames and `-shm`/`-wal` sidecars when both Macs touch a file.

## Decision

Provide an opt-in, user-triggered two-way sync between local app storage and `~/Library/Mobile Documents/com~apple~CloudDocs/Activity Vault/`, branded with the app's custom Finder folder icon (`icon.icns` applied via `NSWorkspace` on macOS).

- **Synced files only:**
  - `profiles.json` union-merged by profile UUID and watch unit ID; any profile pulled onto another Mac defaults to `agentAccess: "off"` so MCP sharing is never enabled automatically on a new machine.
  - Immutable SHA-256 archived `.FIT` files (`profiles/<uuid>/archive/<sha256>.fit`), checksum-verified before atomic `.tmp` + `sync_all()` + rename writes on both push and pull.
  - Immutable complete watch snapshots (`profiles/<uuid>/watch-backups/<unit_id>/<snapshot_id>/`, requiring both `snapshot.json` and `SHA256SUMS`), verified against `SHA256SUMS` when copied.
- **Database exclusion:** Never read, copy, or write `activities.db`, `-wal`, or `-shm` into iCloud Drive. When a Mac pulls new archive `.FIT` files, the UI prompts the owner to run **Rebuild database** to index those activities locally from the verified archive.
- **Concurrency and guards:** Sync acquires an `UpdateGuard` `Work` token (`update_pending` while an app update waits) and refuses if iCloud Drive is unavailable on the Mac.

## Consequences

### Positive

- Zero SQLite WAL corruption across Macs because databases always stay local and rebuild deterministically from immutable SHA-256 archives.
- Nothing leaves local `Application Support` unless the user explicitly clicks Sync, and pulled profiles keep MCP access `off`.

### Negative

- Opening synced activities on a second Mac requires clicking Rebuild database once after pulling new archives.
- Files evicted to iCloud Drive cloud-only placeholders (`.icloud`) are skipped until Finder downloads them locally.

### Neutral

- Synced data sits in the owner's own iCloud Drive folder and is governed by Apple's iCloud Drive sync and storage terms.

## Alternatives Considered

| Option                               | Rejected because                                                              |
| ------------------------------------ | ----------------------------------------------------------------------------- |
| **Sync `activities.db` directly**    | SQLite WAL files and locks corrupt when cloud daemons sync partial updates.   |
| **Build CloudKit sync entitlement**  | Requires a paid Apple Developer account and provisioning profiles (unfunded). |
| **Background automatic folder sync** | Violates local-first opt-in control; user should choose when data copies out. |

## References

- [ADR-004](./004-per-profile-database-and-hash-archive.md)
- [Design D6](../../openspec/changes/add-watch-backup-and-transfer/design.md), `add-watch-backup-and-transfer`
- [Integrations](../api/integrations.md)
