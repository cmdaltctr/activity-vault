# TDR-009: Fenix 5S hardware import, snapshot, restore and transfer verification

- **Date:** 2026-12-06
- **Status:** Accepted
- **Deciders:** Project owner
- **Tags:** watch, fenix-5s, import, backup, restore, courses, mcp

## Context

Tasks `12.3` (`add-mvp-activity-vault`) and `6.1` (`add-watch-backup-and-transfer`) require verifying Activity Vault on a second real watch model: the Garmin Fenix 5S (`fenix 5s, WiFi`, firmware `2500`, USB Mode set to Mass Storage). Compared with the Fenix 3 HR, the Fenix 5S holds a larger `GARMIN/` tree and additional sports including pool swims (`lap_swimming`), yoga (`yoga`), cardio training, and strength training.

## Findings

1. **Import and sport rendering (task 12.3):**
   - Mounted cleanly at `/Volumes/GARMIN` in Mass Storage mode (`GarminDevice.xml` reports model `fenix 5s, WiFi`, firmware `2500`).
   - Imported 198 activities into a separate profile with zero failures: 106 yoga, 60 cycling, 12 lap swimming, 8 cardio training, 6 hiking, 5 walking, and 1 strength training (`422.2 km` total distance, `2,937 m` ascent).
   - Pool swims decode under the FIT sub-sport key `lap_swimming` (displayed as **Lap swimming**), showing distance in metres, pace in `min/100 m`, pool length (`30 m`), and `"No GPS data for this activity"`.
   - Zero-distance indoor sports (yoga, cardio training, strength training) show `–` for distance and ascent.
   - Live MCP verification with `stats` access returned identical all-time totals across all seven sports and refused `SELECT count(*) FROM streams` with `"Positions are not shared for this profile."`
2. **Full snapshot and verification (task 6.1):**
   - Captured a full snapshot of 425 files (`10.2 MB`) and verified all 425 checksums against `SHA256SUMS` with zero mismatches.
   - Copying and verifying 425 files over USB takes noticeably longer than the Fenix 3 HR (199 files / 4.8 MB), making live percentage progress essential so the UI does not appear stuck on a spinner.
3. **Settings restore and course transfer (task 6.1):**
   - Settings restore via flat `GARMIN/NEWFILES` and ejecting reverted the changed watch setting cleanly, matching Fenix 3 HR behaviour (TDR-007).
   - Sending an exported course `.FIT` via `GARMIN/NEWFILES` loaded on the Fenix 5S after ejecting.

## Decision

1. Keep the Fenix 5S on the exact same Mass Storage, snapshot, `GARMIN/NEWFILES` restore, and course transfer pipeline as the Fenix 3 HR; no model-specific workaround is required.
2. Stream per-file `WatchProgress` updates over a Tauri `Channel` for `take_watch_snapshot`, `restore_watch_snapshot`, and `restore_watch_activities` so both backup and restore display a live `ProgressBar` with phase and percentage.
3. Increase `SummaryPanel` hero tile `minWidth` to `200` so `min/100 m` swim pace stays on one line without wrapping the trailing `m`.

## Consequences

### Positive

- Both target watch models (Fenix 3 HR and Fenix 5S) share one code path for import, full snapshot, settings restore, and course transfer.
- Larger snapshots (400+ files) show clear scanning, copying, verifying, and saving progress with percentage.

### Negative

- None observed.

### Neutral

- Fenix 5S pool swims appear under the FIT sub-sport display name **Lap swimming** (`lap_swimming`).

## How to recognise and handle this again

1. Symptom: Fenix 5S does not appear at `/Volumes/GARMIN`.
2. Check **Settings > System > USB Mode** on the watch and switch from Garmin (MTP) to **Mass Storage**.
3. If macOS denies reads after an ad-hoc rebuild, grant "Removable Volumes" in System Settings (TDR-008).

## Revisit triggers

- Adding support for MTP-only Garmin watches that cannot switch to USB Mass Storage.

## References

- [ADR-011](../adr/011-watch-writes-only-through-newfiles.md)
- [TDR-007](./007-fenix-3-hr-newfiles-and-backup-verification.md)
- [TDR-008](./008-watch-poll-connecting-and-tcc-restart.md)
- `openspec/changes/add-mvp-activity-vault/tasks.md` (task 12.3)
- `openspec/changes/add-watch-backup-and-transfer/tasks.md` (task 6.1)
