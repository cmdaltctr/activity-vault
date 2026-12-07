# TDR-007: Fenix 3 HR backup timing and `NEWFILES` transfer rules

- **Date:** 2026-12-06
- **Status:** Accepted
- **Deciders:** Project owner
- **Tags:** watch, fit, backup, restore, transfer

## Context

Live verification on a connected Garmin Fenix 3 HR (firmware 560, USB Mass Storage, 24 MiB FAT volume, ~4.8 MiB used across 199 files) tested full `GARMIN/` snapshot backups, restore planning, and writing encoded `.FIT` course and workout files to `GARMIN/NEWFILES`.

### Evidence from the device

1. **Snapshot throughput and integrity:** Two full sequential copies took 128.79 s (~64 s per 199-file / 5,035,895-byte snapshot and double SHA-256 pass) over USB Full Speed. Zero files changed mid-copy once settled (`changedDuringBackup: []`), and all 199 files verified against `SHA256SUMS`.
2. **`GarminDevice.xml` `InputToUnit` rules:**
   - `SETTINGS/SETTINGS.FIT` (`file_id.type = 2`), `SPORTS/*.FIT` (`type = 3`), Workouts (`type = 5`), Courses (`type = 6`), `LOCATION/LCTNS.FIT` (`type = 8`), and `RECORDS/RECORDS.FIT` (`type = 29`) all declare `InputToUnit` via `GARMIN/NEWFILES`.
   - Note that the Fenix 3 HR stores locations in singular `GARMIN/LOCATION/LCTNS.FIT`, so `vault-core` restore planning checks both `LOCATION` and `LOCATIONS`.
   - `TOTALS/TOTALS.FIT` (`file_id.type = 10`) is not listed as `InputToUnit` in `GarminDevice.xml`, so the watch may ignore `TOTALS.FIT` placed in `GARMIN/NEWFILES`.
3. **Zero-mutation guarantee and watch ingest:** Writing a course (`AV Test Loop`, 431 bytes, 8.3 name `U12GMVYE.FIT`) and workout (`AV Test 2x1m`, 269 bytes, 8.3 name `U12IF6S0.FIT`) into `GARMIN/NEWFILES` left all 199 pre-existing watch files byte-for-byte identical on SHA-256 re-hash. After unplugging the watch, the Fenix 3 HR processed `GARMIN/NEWFILES` into `COURSES/GC6G1806.FIT` and `WORKOUTS/GC6G1807.FIT`, and both items appeared on the watch screen cleanly.
4. **Live settings restore round trip:** Changed Backlight Timeout on the Fenix 3 HR from `8s` to `4s`, restored the verified snapshot (`SETTINGS.FIT`, `LCTNS.FIT`, `RECORDS.FIT`, `TOTALS.FIT`) into `GARMIN/NEWFILES`, ejected the volume, and confirmed Backlight Timeout reverted to `8s` on the watch.

## Decision

1. Keep the background snapshot thread and per-unit `WatchQueue` serialisation (so ~64 s USB copies never freeze UI polling).
2. Keep `LOCATION` and `LOCATIONS` folder matching case-insensitive in restore planning.
3. Require Finder/disk eject before checking imported items or restored settings on the watch.

## Consequences

### Positive

- Confirmed on real Fenix 3 HR hardware that snapshots, verification, restore execution (`SETTINGS.FIT` confirmed live), and `GARMIN/NEWFILES` course/workout transfers work cleanly while leaving existing watch files untouched.

### Negative

- Full USB snapshots on the Fenix 3 HR take roughly one minute over Mass Storage; users should wait for the backup to complete before ejecting.
- Restoring `Totals` remains best-effort because `GarminDevice.xml` does not advertise `FIT_TYPE_10` as `InputToUnit`.

### Neutral

- Physical watch-screen ingest and settings restore are verified on Fenix 3 HR (tasks `3.4`, `4.4`, `5.3`); Fenix 5S verification (task `6.1`) stays open for the second Mac.

## Alternatives Considered

| Option                              | Rejected because                                                        |
| ----------------------------------- | ----------------------------------------------------------------------- |
| Copy directly into `GARMIN/SPORTS/` | Bypasses `GARMIN/NEWFILES` firmware ingest and risks partial FAT writes |
| Block UI while USB snapshot runs    | ~64 s USB Mass Storage reads would stall the interface                  |

## How to recognise and handle this again

1. Watch takes ~60 s to finish a manual snapshot: expected over USB 1.1 Mass Storage for ~200 files. Do not unplug until the progress indicator finishes.
2. Restore skips `LCTNS.FIT`: verify `plan_restore` checks both `LOCATION` and `LOCATIONS` case-insensitively.

## Revisit triggers

- When testing on the Fenix 5S on the second Mac (`openspec/changes/add-watch-backup-and-transfer/tasks.md` task `6.1`).

## References

- [Research](../research.md), [ADR-011](../adr/011-watch-writes-only-through-newfiles.md), [`snapshot.rs`](../../crates/vault-core/src/watch/snapshot.rs), [`restore.rs`](../../crates/vault-core/src/watch/restore.rs), [`write.rs`](../../crates/vault-core/src/watch/write.rs)
