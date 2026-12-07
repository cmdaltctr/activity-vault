# ADR-011: Watch writes go only through GARMIN/NEWFILES

- **Date:** 2026-12-06
- **Status:** Accepted
- **Deciders:** Project owner

## Context

Change 2 (`add-watch-backup-and-transfer`) adds snapshot restore, course transfer, and workout transfer to a mounted Garmin watch (`/Volumes/GARMIN`). Writing arbitrarily to a watch's system folders risks corrupting settings or deleting activity history. Research (`docs/research.md` section 7) also established three hard boundaries:

1. Garmin documents restoring settings, sport profiles (`SPORTS/*`), locations, records, and totals by placing copies in `GARMIN/NEWFILES`, which the watch ingests on eject.
2. FIT types `29` and `39` (present on the Fenix 3 HR) are not in the public FIT SDK profile, and writing user profiles or heart-rate zones from scratch is undocumented.
3. Restored sport profiles can corrupt when moved across different watch models (for example Fenix 3 HR to Fenix 5S).

If write paths were spread across commands or wrote directly into watch folders, one bug could overwrite user data, traverse out of the volume, or ignore free-space limits on small FAT volumes (25 MB to 54 MB).

## Decision

All watch writes in `vault-core` MUST pass through one function: `write_to_newfiles(volume, batch)` in `crates/vault-core/src/watch/write.rs`.

- **Single target folder:** Writes target the flat `GARMIN/NEWFILES` directory only (matched ignoring case, created if missing). Sub-folders inside `NEWFILES`, path separators, `..` traversal, NUL bytes, and symlinks at the volume root, `GARMIN`, or `NEWFILES` are refused.
- **No delete or overwrite:** Files are created with `create_new(true)` and flushed with `sync_all()`. Watch code in `vault-core` never calls `remove_file`, `remove_dir`, `remove_dir_all`, or `rename` on a watch volume, enforced by a static and runtime safety test (`tests/watch_write_safety.rs`).
- **Same-model and checksum gate:** System restore accepts only verified snapshots from the same watch model (`<Model><Description>` in `GarminDevice.xml`), matching the five documented folder groups (`SETTINGS/`, `SPORTS/`, `LOCATION/` or `LOCATIONS/`, `RECORDS/`, `TOTALS/`). Undocumented FIT types and cross-model restores are refused.
- **Clash rules:** System restore files keep their original names and refuse the whole batch (`"Eject the watch to load the earlier restore first."`) if a matching file already sits in `NEWFILES`. Courses, workouts, and experimental activity restores get unique 8-character uppercase alphanumeric `.FIT` names (`[A-Z0-9]{8}.FIT`).
- **Free space and update guard:** `write_to_newfiles` queries filesystem free space via `rustix::fs::statvfs` (safe Rust with workspace `unsafe_code = "forbid"`) and refuses before writing any byte unless free space covers the batch plus 2 MB. App commands also hold an `UpdateGuard` `Work` token so watch writes never run while an update is queued.

## Consequences

### Positive

- Every safety rule (traversal, symlinks, free space, `create_new`, pending restore check) is enforced in one tested module regardless of caller.
- Static source checks and runtime fake-volume tests catch any future regression that tries to delete or rename watch files.
- Reusing `rustix` (already in `Cargo.lock`) avoids adding unsafe FFI calls or new crate families.

### Negative

- Small FAT volumes require keeping `GARMIN/NEWFILES` clean between restores by ejecting the watch after each system restore.
- A watch silently ignoring a malformed course or experimental activity restore cannot be detected until the user ejects and checks the watch.

### Neutral

- Courses and workouts are encoded in TypeScript (`src/features/transfer/lib/`) using `@garmin/fitsdk`'s `Encoder`, matching [ADR-003](./003-garmin-fitsdk-over-fitparser.md), and Rust handles all disk I/O.

## Alternatives Considered

| Option                                                            | Rejected because                                                                                                      |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| **Write directly to `GARMIN/SETTINGS`, `GARMIN/SPORTS`, etc.**    | Bypasses Garmin's NEWFILES ingestion pipeline and risks corrupting live settings mid-mount.                           |
| **Allow overwriting files in `NEWFILES` or `.tmp` rename on FAT** | Rewriting or renaming on FAT is not atomic (TDR-001) and could destroy queued watch transfers.                        |
| **Shell out to `df` or call `libc::statvfs` directly**            | Shelling out is brittle under locale differences, and `libc::statvfs` requires `unsafe` which workspace lints forbid. |

## References

- [Research and approved stack](../research.md), section 7 ("Writing to the watch")
- [Design D2](../../openspec/changes/add-watch-backup-and-transfer/design.md), `add-watch-backup-and-transfer`
- [ADR-003](./003-garmin-fitsdk-over-fitparser.md)
- [Integrations: Garmin watch](../api/integrations.md#garmin-watch-usb-mass-storage)
