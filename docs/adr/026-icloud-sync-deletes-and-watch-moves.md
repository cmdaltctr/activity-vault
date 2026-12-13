# ADR-026: iCloud sync carries deletes and watch moves, merged under the store lock

- **Date:** 2026-12-13
- **Status:** Accepted
- **Deciders:** Project owner

## Context

[ADR-012](./012-icloud-drive-archive-and-backup-sync.md) merges `profiles.json` between a Mac and its iCloud Drive copy as a union, by profile ID and by watch unit ID. [ADR-016](./016-default-enabled-auto-icloud-sync.md) runs that merge on its own, on launch and after imports and watch backups. A union can only add, which caused three faults:

1. A profile deleted on one Mac was still in the iCloud copy, so the next sync pulled it back and downloaded its archive again. The other Mac never lost it either.
2. A watch moved to another profile was added back to its old profile, so it sat in two profiles. This broke the rule that a watch belongs to at most one profile.
3. The sync loaded and saved the local `profiles.json` outside `ProfileStore`'s lock. A change made in the app between the sync's load and save (agent access set to `off`, a rename, a delete) was lost.

Also, one archive file that failed its SHA-256 check stopped the whole run, so later profiles never synced and every later run failed in the same way.

## Decision

**History in `profiles.json`.** The file gets two file-level lists. Neither is in the `Profile` type, so the UI bindings do not change.

- `deletedProfiles`: `{ id, deletedAt }` for each deleted profile, where `deletedAt` is milliseconds since the Unix epoch. `ProfileStore::delete` adds the entry. Profile IDs are random v4 UUIDs and never reused, so an ID in this list is gone for good. Entries are never pruned, because a Mac that stays offline for a long time would otherwise bring the profile back. Each entry is about 70 bytes.
- `watchOwners`: `{ unitId, owner, changedAt }` for the newest link or move of each watch. `link_watch` (a new link) and `move_watch` write it. A new time is always at least one millisecond later than the record it replaces, so a change on a Mac whose clock is behind still wins over the record it has already seen.

**Merge rules** (`crates/vault-core/src/icloud/merge.rs`):

- Deleted profiles from both sides are joined. A profile in that list is dropped from both lists.
- A profile on one side only is copied to the other, with `agentAccess` `off` and `agentWriteWorkouts` and `agentWriteRoutes` `false`, as before.
- Each watch goes to the owner in its newest record. Equal times pick the larger profile ID, so both Macs choose the same owner. A watch with no record (a file from before this ADR) stays with its owner on the Mac that is syncing, else the iCloud owner. That choice is written as a record with time 0, so the other Mac follows it instead of putting the watch back; the first Mac to sync decides, and any later link or move is newer. Each profile then gets exactly the watches it owns, so a watch is in at most one profile. If its owner was deleted, it is in none.
- Both files end with the same history, so the next sync on either Mac changes nothing.

**One locking path.** `sync_with_icloud` takes the app's `ProfileStore`. It reads the iCloud copy first, without the lock. It then loads, merges and saves the local file inside `ProfileStore::update_file`, the same lock every other writer uses, and writes the iCloud copy after the lock is released. Slow file copies never run under the lock.

**Folders of profiles deleted on another Mac.** The sync never deletes a folder and never deletes iCloud archive files. It calls back, outside the store lock, with each profile that left this Mac's list. The app's `AppState::bin_profile_deleted_elsewhere` then does what a delete in the app does: it closes the profile if it is open and moves its folder to the Bin with the same mover. It touches nothing while the profile is still listed or while its database is rebuilt. In that case, or if the Bin refuses, the folder stays on disk, no profile names it, and a warning is logged. The archive files of a deleted profile stay in iCloud Drive until the owner removes them by hand.

**Damaged archive files.** A file that fails its SHA-256 check is still never copied. The run goes on with the other files and profiles and logs one warning with the count (`damagedFiles`) under target `icloud`. `sync_icloud_backup` no longer returns `archive_damaged`.

**Format version.** `profiles.json` becomes version 2. This app reads versions 1 and 2. A version 1 file loads with empty history, and the first change writes version 2. An older app (version 1 only) that meets a version 2 file refuses it with "saved by a newer version of Activity Vault" before it writes anything. So an older app on the other Mac cannot undo deletes or moves through iCloud. Its sync fails (`invalid_input`) until it is updated. On a Mac downgraded after this change, the older app cannot open its own profile list until the app is updated again.

## Consequences

### Positive

- A delete on one Mac reaches the other Mac and stays deleted, in any sync order.
- A moved watch ends in one profile on both Macs, whichever Mac syncs first.
- A change made in the app during a sync is never lost.
- One damaged file no longer blocks every later sync.

### Negative

- The history lists grow by one small entry for each deleted profile and each watch, and are never pruned.
- Watch ownership is last writer wins by wall-clock time. If both Macs move the same watch before syncing, the later move wins and the other is dropped without a message.
- During an update window, a Mac still on the older app cannot sync until it is updated.

### Neutral

- Other profile fields (name, colour, agent access) still keep each side's own value, as in ADR-012.
- There is no unlink action in the app. A future unlink must record a "no owner" change, which needs a new record shape.

## Alternatives Considered

| Option                                                   | Rejected because                                                                                                   |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| **Do nothing**                                           | Deletes are undone, watches end in two profiles and app changes made during a sync are lost.                       |
| **Compare the two files to infer deletes**               | Without history, "deleted on A" and "new on B" look the same, so one of them is always wrong.                      |
| **Tombstone and owner fields inside `Profile`**          | They would change the exported `Profile` type and the UI bindings, and vanish with the profile.                    |
| **Vector clocks per watch**                              | Correct without wall clocks, but more state than two Macs need. The "later than last seen" rule covers clock skew. |
| **Delete the profile folder directly from `vault-core`** | It could delete data the user has not seen go, and the open database connection lives in the app.                  |
| **Keep format version 1**                                | An older app would load the file, drop the history on save and bring deleted profiles back.                        |

## References

- [Research and approved stack](../research.md)
- [Design D6, profiles and watch ownership](../../openspec/changes/archive/2026-12-12-add-mvp-activity-vault/design.md)
- [ADR-012](./012-icloud-drive-archive-and-backup-sync.md) (union merge, refined here)
- [ADR-016](./016-default-enabled-auto-icloud-sync.md) (automatic sync)
- [Integrations: iCloud Drive](../api/integrations.md#icloud-drive-opt-in-sync)
