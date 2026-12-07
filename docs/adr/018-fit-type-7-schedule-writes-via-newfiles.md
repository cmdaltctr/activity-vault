# ADR-018: FIT_TYPE_7 schedule writes via GARMIN/NEWFILES and profile calendar storage

- **Date:** 2026-12-07
- **Status:** Accepted
- **Deciders:** Project owner

## Context

Sending standalone structured workouts (`FIT_TYPE_5`) puts them in the watch's Workouts list, but the watch's Training Calendar stays empty and prompts the owner to connect to Garmin Connect.

Two facts were verified on 2026-12-06:

- The Fenix 3 HR backup `GarminDevice.xml` declares `<DataType><Name>FIT_TYPE_7</Name>` with `OutputFromUnit` at `GARMIN/SCHEDULE/*.FIT` and `InputToUnit` at `GARMIN/NEWFILES/*.FIT`, and carries `GARMIN/SCHEDULE/SCHEDULE.FIT` (79 bytes when empty).
- `@garmin/fitsdk` `21.223.0` defines `Profile.types.file['7'] === 'schedules'` and `Profile.MesgNum.SCHEDULE` (`28`) with fields `manufacturer`, `product`, `serialNumber`, `timeCreated`, `completed`, `type` (`'workout'` or `'course'`), and `scheduledTime` (`localDateTime`, a raw `uint32` count of local seconds since the FIT epoch `1989-12-31 00:00:00`, per [TDR-005](../tdr/005-fitsdk-encoder-and-decoder-quirks.md)).

Three watch firmware behaviours remain UNVERIFIED pending live hardware verification on the Fenix 3 HR and Fenix 5S (TDR-011):

- Whether watch firmware expects local midnight (or another time of day) in `scheduledTime` to show a workout on the intended calendar day.
- Whether watch firmware replaces the active schedule table in `GARMIN/SCHEDULE/SCHEDULE.FIT` when ingesting a new `FIT_TYPE_7` file from `GARMIN/NEWFILES`.
- The exact cap on stored workouts on older watches (conservatively treated as a 20 distinct-workout warning cap in the UI).

On the storage side, [ADR-004](./004-per-profile-database-and-hash-archive.md) establishes that `profiles/<uuid>/activities.db` is strictly derived from `profiles/<uuid>/archive/` and can be dropped and rebuilt at any time. Storing user-authored workout templates and scheduled calendar dates inside `activities.db` would either erase them on rebuild or break the archive-only rebuild guarantee.

## Decision

### 1. Extend ADR-011's `GARMIN/NEWFILES` allowlist with `WriteKind::Schedule`

All calendar sync writes MUST pass through `write_to_newfiles(volume, batch)` in `crates/vault-core/src/watch/write.rs`, extending [ADR-011](./011-watch-writes-only-through-newfiles.md) with a new `WriteKind::Schedule` variant:

- **Single-batch transfer:** One calendar sync writes the combined `FIT_TYPE_7` schedule file and any distinct paired `FIT_TYPE_5` workout files together in a single `write_to_newfiles` batch.
- **Unchanged ADR-011 guards:** Every existing rule applies without exception. Writes target flat `GARMIN/NEWFILES` only (matched ignoring case, created if missing), assign unique 8-character uppercase alphanumeric names (`[A-Z0-9]{8}.FIT`), use `create_new(true)` and `sync_all()`, refuse symlinks and path traversal, require free space for the whole batch plus 2 MB (`FREE_SPACE_BUFFER_BYTES`), hold an `UpdateGuard` `Work` token and the watch job queue lock, and never delete, overwrite, or rename any watch file (enforced by `tests/watch_write_safety.rs`).
- **Capability gate:** Before enabling sync, `vault-core` parses `GarminDevice.xml` `<DataType>` elements and permits calendar sync only when `FIT_TYPE_7` declares an `<InputToUnit>` targeting `GARMIN/NEWFILES` (matched ignoring case). Unsupported watches are refused cleanly before writing any byte.
- **Read-only merge of existing watch schedule:** Before encoding a new schedule file, `vault-core` reads any existing `GARMIN/SCHEDULE/SCHEDULE.FIT` read-only (`read_watch_schedule`, returning `Option<Vec<u8>>` via `ipc::Response`). TypeScript (`src/features/transfer/lib/schedule.ts`) decodes any existing `scheduleMesgs` and merges non-conflicting external entries with upcoming profile entries (deduplicated by `(serialNumber, timeCreated, scheduledTime)`). If an existing file cannot be decoded, the UI warns the owner before writing rather than silently dropping watch entries.
- **Shared workout FIT identity:** Each saved workout template stores a `(serialNumber, timeCreated)` identity so multiple calendar dates can reference one workout file without duplicating files on the watch, updating `timeCreated` whenever the template changes.

### 2. Store workout templates and calendar entries outside `activities.db` (Design D1)

Store reusable workout templates and dated schedule entries per profile in `profiles/<uuid>/training-calendar.json` via `VaultPaths::training_calendar_file(profile_id)` and `crates/vault-core/src/calendar/`:

- **Atomic writes:** Every save writes to a `.tmp` sibling, calls `sync_all()`, and renames into place.
- **Strict separation from SQLite:** Completed activities remain strictly in `profiles/<uuid>/activities.db` (queried by local date with no GPS coordinates) and are combined with scheduled workouts only in the UI. Rebuilding `activities.db` from `archive/` never reads, modifies, or deletes `training-calendar.json`.
- **iCloud Drive sync deferred:** `crates/vault-core/src/icloud/sync.rs` ([ADR-016](./016-default-enabled-auto-icloud-sync.md)) is not changed in this feature. iCloud Drive continues to sync only `profiles.json`, SHA-256 archived `.FIT` files, and verified watch snapshots. Syncing mutable `training-calendar.json` across Macs needs explicit two-way merge and deletion semantics and is deferred as a separate follow-up change rather than silently extending `icloud/sync.rs`.

## Consequences

### Positive

- Every watch write still flows through one audited function (`write_to_newfiles`) with full ADR-011 static and runtime safety tests.
- Rebuilding a profile database from `archive/` never loses workout templates or scheduled dates, keeping ADR-004's archive-only rebuild invariant intact.
- Checking `GarminDevice.xml` and merging `GARMIN/SCHEDULE/SCHEDULE.FIT` read-only prevents writing unsupported schedule files or wiping external watch schedules.
- Leaving `icloud/sync.rs` untouched avoids untested multi-Mac conflict races on mutable JSON files.

### Negative

- Saved workouts and scheduled calendar entries stay local to the Mac where they were created until a dedicated iCloud sync follow-up is designed.
- Live watch ingestion of local-midnight `scheduledTime` values and the 20-workout warning cap remain UNVERIFIED until hardware verification (TDR-011).
- Because Activity Vault never deletes files from a watch, older synced workout files remain in `GARMIN/WORKOUTS` until cleared on the watch.

### Neutral

- Schedule FIT encoding, decoding, and merging run in TypeScript using `@garmin/fitsdk` (matching [ADR-003](./003-garmin-fitsdk-over-fitparser.md)), while Rust owns all watch disk I/O and capability checks.

## Alternatives Considered

| Option                                                        | Rejected because                                                                                                       |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| **Write directly to `GARMIN/SCHEDULE/SCHEDULE.FIT`**          | Bypasses Garmin's `NEWFILES` ingestion pipeline, violates ADR-011's no-overwrite rule, and risks corruption on FAT.    |
| **Store workout templates and schedules in `activities.db`**  | Breaks ADR-004's guarantee that `activities.db` can be dropped and rebuilt purely from `archive/` with zero data loss. |
| **Silently add `training-calendar.json` to `icloud/sync.rs`** | Mutable JSON requires explicit two-way merge and tombstone rules across Macs; implicit overwrites risk losing edits.   |
| **Do nothing (standalone workouts only)**                     | The watch's Training Calendar stays empty and continues prompting the owner to connect to Garmin Connect.              |

## References

- [Research and approved stack](../research.md), section 10 ("Training Calendar (FIT_TYPE_7)")
- [Design D1, D4 and D5](../../openspec/changes/add-training-calendar/design.md)
- [ADR-003](./003-garmin-fitsdk-over-fitparser.md)
- [ADR-004](./004-per-profile-database-and-hash-archive.md)
- [ADR-011](./011-watch-writes-only-through-newfiles.md)
- [ADR-016](./016-default-enabled-auto-icloud-sync.md)
- [TDR-005](../tdr/005-fitsdk-encoder-and-decoder-quirks.md)
- [Integrations: Garmin watch](../api/integrations.md#garmin-watch-usb-mass-storage)
