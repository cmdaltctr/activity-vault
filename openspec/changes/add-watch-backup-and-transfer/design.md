# Design

## Context

See `proposal.md`. Builds on `add-mvp-activity-vault` (profiles, watch detection, archive, `vault-core`). Research facts (2026-12-05, sources in `docs/research.md` section "Writing to the watch"):

- Garmin's support FAQ documents backing up `Settings.fit`, `SPORTS/*`, `Totals.fit`, `Records.fit` and the locations file, and restoring them by copying into `GARMIN/NEWFILES`. The watch picks them up after it is ejected.
- Courses (FIT type 6) and workouts (type 5) have Garmin file specs and encoding recipes. Placing them in `NEWFILES` works on the Fenix 3 (community reports).
- Writing settings or user profiles from scratch is not documented. Types 29 and 39 are not in the public SDK. Sport files are model-specific.
- The Fenix 3 HR `GARMIN/` folder is 4.9 MB. Locations are in `LOCATION/LCTNS.FIT` and sport profiles in `SPORTS/*.FIT`.

## Goals / Non-Goals

**Goals:** a full, checksummed snapshot; restore only the documented file groups; generate courses and workouts that round-trip through the official decoder.

**Non-Goals:** editing settings, HR zones or user profiles; restoring across models; deleting anything on the watch; MTP watches.

## Decisions

### D1. Snapshots are plain folders with a manifest

`profiles/<uuid>/watch-backups/<unit id>/<YYYY-MM-DDTHHMMSS>/GARMIN/...` plus `SHA256SUMS` and `snapshot.json` (model, firmware from `GarminDevice.xml`, file count, size, created at). Plain folders can be inspected in Finder and restored by hand if the app is gone. Copies use the archive rules from the MVP (tmp, fsync, verify, rename). The snapshot folder is renamed into place only when complete, so a cut-short snapshot never looks valid. Symlinks on the volume are not followed. The watch can still rewrite system files for a short time after it mounts (seen 2026-12-05: `EDM/HASH.BIN` on the Fenix 5S changed during a copy). So the snapshot starts 10 seconds after the mount. After copying, it re-hashes each source file. A file that changed is copied once more. If it changes again, it is kept and marked "changed during backup" in `snapshot.json`, and the snapshot still counts as verified.

### D2. Restore writes only into NEWFILES

- **Allowlist.** Six write kinds exist, and nothing else is ever written:
  - five restore groups from a snapshot: settings (`SETTINGS/`), sports (`SPORTS/`), locations (`LOCATION/` or `LOCATIONS/`), records (`RECORDS/`) and totals (`TOTALS/`)
  - archived activities (experimental)

  Courses and workouts (D3) are separate write kinds. Folder names and the `.fit` extension are matched ignoring case, because newer models use mixed case (`Settings.fit`, `Locations/`).

- **Checks before writing.** The target is always the flat `GARMIN/NEWFILES/`, created if it is missing. The app checks two things: the model in the snapshot matches the live `GarminDevice.xml`, and the snapshot verifies.
- **One write function.** `write_to_newfiles(volume, batch)` in `vault-core` is the only code allowed to write to a watch. Restore, activity restore, course and workout all go through it, so the safety rules are tested once. It:
  - refuses any name with a path separator, `..` or a sub-folder
  - refuses when NEWFILES or the volume root is a symlink
  - checks that free space covers the whole batch plus 2 MB before it writes anything
  - writes each file with `create_new` and `sync_all`, with no `.tmp` rename on the watch (a rename on a FAT volume is not atomic either, and `create_new` never replaces a file)
- **Name clashes depend on the write kind:**
  - **System restore files** keep their original name. If that name is already in NEWFILES, the watch has not loaded an earlier restore yet. The group is refused with "Eject the watch to load the earlier restore first".
  - **Courses, workouts and activities** get a new watch-safe name: 8 characters from `A-Z` and `0-9`, plus `.FIT`, made from the time. On a clash, the next free name is used.
- **Activity restore** matches files already on the watch by SHA-256 against `GARMIN/ACTIVITY`, not by name, because archive files are named by hash.
- **Update guard.** The MVP update guard also covers every watch write. When an update is queued, a write is refused with "An update is being installed".

### D3. Courses and workouts are encoded in TypeScript

The `@garmin/fitsdk` Encoder lives in the UI, the same as the decoder (MVP ADR-003). Encoders sit in `src/features/transfer/lib/` and return bytes. Rust only writes them through `write_to_newfiles`.

- Course message order: `file_id` (type course, unique serial), `course` (name, sport), `lap` (start time, total distance and time), `event` timer start, `record`s (timestamp, distance, position, altitude), optional `course_point`s, `event` timer stop.
- Workout: `file_id` (type workout), `workout` (name, sport, step count), `workout_step`s (raw `durationValue` and `targetValue`; repeat steps point back to a step index).
- The Encoder ignores sub-field names, so raw values are used, and a decode round-trip test protects each encoder.
- Course records are thinned to at most 1,000 points (every n-th point, always keeping the first and last), to keep files small. The round-trip test compares against the thinned route.
- Names are 1 to 15 characters of printable ASCII, trimmed. Other names are refused with the reason, so the watch never shows broken characters.
- A workout has at most 20 steps, counting repeat steps. This is our own limit, kept low so it is safe on older watches.

### D4. Automatic snapshot

- It runs when the MVP watch detector sees a mount, if three things are true:
  - the owning profile is open
  - automatic backup is on for that unit ID
  - there is no snapshot from that day
- It does not wait for an import, because the user may never click "Import".
- Snapshots and imports share one watch job queue, so they never read the same volume at the same time. A manual import waits for a running snapshot, and the other way round.

### D5. Snapshot zip export

Clicking "Download" on a snapshot asks the user where to save via `tauri-plugin-dialog` (`blocking_save_file`) in Rust, so the UI never supplies a filesystem path. `vault-core::watch::export_snapshot_zip` writes all files under `GARMIN/`, `SHA256SUMS`, and `snapshot.json` into a sibling `.tmp` zip using deflate compression, calls `sync_all()`, and atomically renames it into place.

### D6. Opt-in iCloud Drive backup and sync (ADR-012)

Settings exposes an explicit "iCloud Drive backup" card targeting `~/Library/Mobile Documents/com~apple~CloudDocs/Activity Vault/`.

- **What syncs:** `profiles.json` (unioned by profile UUID and watch unit ID, forcing `agentAccess: "off"` on newly pulled profiles), immutable `<sha256>.fit` files in `archive/` (SHA-256 verified before writing atomically), and completed `watch-backups/<unit_id>/<snapshot_id>/` snapshots (verified against `SHA256SUMS`).
- **What never syncs:** `activities.db`, `-wal`, and `-shm`. Profiles that receive new archive files trigger a prompt to click Rebuild database locally.
- **Finder icon:** On macOS, after sync ensures `Activity Vault/` exists in iCloud Drive, `src-tauri` applies the bundled `icon.icns` onto the folder via `NSWorkspace` as best effort.
- **Guard:** Sync holds an `UpdateGuard` `Work` token so updates wait and queued updates refuse with `update_pending`.

## Risks / Trade-offs

- [Restored sport profiles may come back corrupted (forum reports)] → Restore groups are separate. Sports is unticked by default, with a warning.
- [A watch ignores a file it does not accept] → After ejecting, the user checks the watch. The app explains this and does not claim success beyond "copied".
- [The Fenix 5S behaves differently] → Checked 2026-12-05: same upper-case layout as the Fenix 3 HR (`LOCATION/LCTNS.FIT`, `SETTINGS/SETTINGS.FIT`, 32 sport files), an empty `NEWFILES/`, and `WORKOUTS/` with sub-folders. Same-model rule and case-insensitive matching stay. Test a settings restore on the 5S (task 6.1) before enabling restore for it.
- [Writing to a watch is a new risk class] → One write function, test-first with mutation checks, and no delete or overwrite paths at all.
- [A watch fills up] → The batch free-space check with a 2 MB buffer runs before the first byte is written.

## Migration Plan

No data migration. Snapshots start from the first backup after this change ships.
