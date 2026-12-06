# Proposal

## Why

Sending standalone workouts puts them in the watch's Workouts list, but the Training Calendar on the watch stays empty and asks to connect to Garmin Connect. The Fenix 3 HR's `GarminDevice.xml` already declares `FIT_TYPE_7` (schedules) via `GARMIN/NEWFILES`, and `@garmin/fitsdk` includes `MesgNum.SCHEDULE`, so Activity Vault can let the owner schedule dated workouts and sync them completely offline with no Garmin account.

## What Changes

- **Saved workouts and local calendar:** store reusable workout templates and dated calendar entries per profile in `profiles/<uuid>/training-calendar.json`, outside `activities.db`, so rebuilding a profile database from `archive/` never removes training plans.
- **Schedule FIT encoder and decoder (`FIT_TYPE_7`):** encode `schedules` FIT files (`MesgNum.SCHEDULE`: `manufacturer`, `product`, `serialNumber`, `timeCreated`, `completed`, `type`, `scheduledTime`) paired with matching workout `file_id` identities in TypeScript using `@garmin/fitsdk`. Decode any existing `GARMIN/SCHEDULE/SCHEDULE.FIT` from a mounted watch (read-only) so existing external watch schedule entries are preserved on sync.
- **Safe watch sync through `GARMIN/NEWFILES`:** extend `vault-core` `write_to_newfiles` with `WriteKind::Schedule` to write the combined schedule `.FIT` and paired workout `.FIT` files in one batch after checking that `GarminDevice.xml` declares `FIT_TYPE_7` input support, preserving every ADR-011 guard (flat `NEWFILES`, `create_new`, `sync_all`, free space + 2 MB, update guard, no delete, overwrite or rename).
- **Training Calendar UI:** add a Training Calendar view (month calendar and upcoming list) plus an optional "Save and schedule" action in the Workouts builder so the owner can create reusable workouts, pin them to dates, edit or remove entries locally, preview what will be copied, and run "Sync calendar to watch" with eject instructions.

Not built: Garmin Connect sync or cloud plans, adaptive coaching plans, scheduling courses in version 1, deleting old workout files from `GARMIN/WORKOUTS` on the watch, or Connect IQ watch faces and widgets (`.PRG` apps built with the Monkey C SDK).

## Capabilities

### New Capabilities

- `training-calendar`: save reusable structured workouts, schedule them on calendar dates per profile, and sync `FIT_TYPE_7` schedule and workout files safely to a Garmin watch offline.

### Modified Capabilities

None. (Builds on `watch-transfer` and `profiles` without changing their existing requirements.)

## Impact

- New ADR-013 extending ADR-011's explicit `GARMIN/NEWFILES` write allowlist to cover `FIT_TYPE_7` schedule files.
- New `crates/vault-core/src/calendar/` module and `VaultPaths::training_calendar_file(profile_id)` (`profiles/<uuid>/training-calendar.json`).
- Small extension to `crates/vault-core/src/watch/write.rs` (`WriteKind::Schedule`) plus read-only `read_watch_schedule` and `GarminDevice.xml` `FIT_TYPE_7` support check.
- New TypeScript schedule encoder, decoder and merge helpers (`src/features/transfer/lib/schedule.ts`) and optional `file_id` identity support in `src/features/transfer/lib/workout.ts`.
- New Tauri IPC commands, `ts-rs` bindings, `src/ipc/calendar.ts`, and updates to `docs/api/ipc.md` and `docs/api/integrations.md`.
