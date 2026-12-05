# Proposal

## Why

Activities are only part of what lives on a watch. Settings, sport profiles, saved locations, personal records and lifetime totals are lost after a factory reset or a failed update. Garmin documents a way to restore them: copy the watch's own files into `GARMIN/NEWFILES`. The owner also wants to send routes and workouts to the watch from the app. Research (2026-12-05) found what Garmin supports and what is risky. This change builds only the supported parts.

## What Changes

- **Full watch backup**: a dated, checksummed snapshot of the whole `GARMIN/` folder (about 5 MB on the Fenix 3 HR), kept per watch inside the profile. Optional automatic snapshot when the watch is plugged in, at most once a day.
- **Restore from a snapshot**: put the watch's own settings, sport profiles, locations, records and totals back through `GARMIN/NEWFILES`, only to the same watch model, after a clear confirmation. Activities can be restored to the watch history as an experimental option.
- **Send a course**: build a course FIT file from an imported activity (its route and distance) and place it in `GARMIN/NEWFILES`.
- **Send a workout**: build a simple structured workout (warm-up, intervals, cool-down) and place it in `GARMIN/NEWFILES`.
- **First write to the watch**: these are the only actions that write to a watch. Each needs an explicit user action. The app never deletes or renames watch files.

Not built (research found it undocumented or risky): creating a user profile, heart-rate zones or settings from scratch on the watch; writing FIT types 11, 29, 39 or schedules; moving settings or sport profiles between different models (for example Fenix 3 HR to Fenix 5S); deleting activities from the watch.

## Capabilities

### New Capabilities

- `watch-backup`: take, list, verify and restore full snapshots of a watch's `GARMIN/` folder.
- `watch-transfer`: send courses and workouts from the app to a watch.

### Modified Capabilities

None. (It depends on `profiles` and `activity-import` from `add-mvp-activity-vault`, without changing their requirements.)

## Impact

- New Rust module `vault-core/src/watch/` for backup, restore and NEWFILES writes. New TypeScript encoders using the `@garmin/fitsdk` Encoder.
- Profile folder gains `watch-backups/<unit id>/<timestamp>/` with a `SHA256SUMS` manifest.
- New IPC commands in `docs/api/ipc.md`. The watch section in `docs/api/integrations.md` gains the NEWFILES rules.
- Principle change in `AGENTS.md`: the watch is read-only except for these explicit actions, which write only into `GARMIN/NEWFILES`.
- Depends on `add-mvp-activity-vault` being merged first. Watch writes use the MVP update guard, so they never run while an update installs.
