# Proposal

## Why

Sending standalone workouts puts them in the watch's Workouts list, but the Training Calendar on the watch stays empty and asks to connect to Garmin Connect. The Fenix 3 HR's `GarminDevice.xml` already declares `FIT_TYPE_7` (schedules) via `GARMIN/NEWFILES`, and `@garmin/fitsdk` includes `MesgNum.SCHEDULE`, so Activity Vault can let the owner schedule dated workouts and sync them completely offline with no Garmin account. At the same time, the owner wants a Garmin Connect-style Calendar view in the app to browse completed activities by Week, Month, and Year alongside scheduled workouts.

## What Changes

- **Saved workouts and local calendar:** store reusable workout templates and dated calendar entries per profile in `profiles/<uuid>/training-calendar.json`, outside `activities.db`, so rebuilding a profile database from `archive/` never removes training plans. Completed activities remain strictly derived from `activities.db`.
- **Calendar activity queries (`vault-core`):** add lightweight local-date SQLite queries (`list_calendar_activities` and `get_calendar_year_days`) returning activity summaries without GPS coordinates so Week, Month, and Year views load quickly and stay independent of the Mac's time zone.
- **Schedule FIT encoder and decoder (`FIT_TYPE_7`):** encode `schedules` FIT files (`MesgNum.SCHEDULE`: `manufacturer`, `product`, `serialNumber`, `timeCreated`, `completed`, `type`, `scheduledTime`) paired with matching workout `file_id` identities in TypeScript using `@garmin/fitsdk`. Decode any existing `GARMIN/SCHEDULE/SCHEDULE.FIT` from a mounted watch (read-only) so existing external watch schedule entries are preserved on sync.
- **Safe watch sync through `GARMIN/NEWFILES`:** extend `vault-core` `write_to_newfiles` with `WriteKind::Schedule` to write the combined schedule `.FIT` and paired workout `.FIT` files in one batch after checking that `GarminDevice.xml` declares `FIT_TYPE_7` input support, preserving every ADR-011 guard (flat `NEWFILES`, `create_new`, `sync_all`, free space + 2 MB, update guard, no delete, overwrite or rename).
- **Calendar sidebar view (`Week | Month | Year`) and Workouts shortcut:** add `Calendar` as a primary destination in the left sidebar (`SideNav`). Show completed activities (sport-coloured left accent indicator, sport name, key metrics, clickable to open `ActivityPage`) alongside visually distinct scheduled workouts across Week, Month (Monday to Sunday grid with toggleable Weekly Totals column and sport-filtered Month Totals bar), and Year (12 mini-months in a 4-column by 3-row grid with day activity bars and click-to-jump) views, with `Today`, `<` / `>`, period label, and `Week | Month | Year` switcher controls. Keep local template scheduling, sync preview, "Sync calendar to watch" with eject instructions, and an optional "Save and schedule" action in the Workouts builder.

Not built: Garmin Connect sync or cloud plans, adaptive coaching plans, scheduling courses in version 1, deleting old workout files from `GARMIN/WORKOUTS` on the watch, or Connect IQ watch faces and widgets (`.PRG` apps built with the Monkey C SDK).

## Capabilities

### New Capabilities

- `training-calendar`: browse completed profile activities alongside scheduled workouts across Week, Month, and Year calendar views, save reusable structured workouts per profile, schedule them onto calendar dates, and sync `FIT_TYPE_7` schedule and workout files safely to a Garmin watch offline.

### Modified Capabilities

None. (Builds on `watch-transfer`, `profiles`, and existing activity queries without changing their existing requirements.)

## Impact

- Rebased `feat/add-training-calendar` onto `dev` (`edcc1c8`), where ADR-014 (Schema v2 / monitoring FIT), ADR-015 (diagnostic logs), and ADR-016 (default-enabled auto iCloud sync) are accepted and ADR-017 is reserved for `add-garmin-connect-json-import`.
- New ADR-018 extending ADR-011's explicit `GARMIN/NEWFILES` write allowlist to cover `FIT_TYPE_7` schedule files.
- New `crates/vault-core/src/calendar/` module and `VaultPaths::training_calendar_file(profile_id)` (`profiles/<uuid>/training-calendar.json`).
- New lightweight local-date SQLite queries in `crates/vault-core/src/queries/calendar.rs` (`list_calendar_activities`, `get_calendar_year_days`).
- Small extension to `crates/vault-core/src/watch/write.rs` (`WriteKind::Schedule`) plus read-only `read_watch_schedule` and `GarminDevice.xml` `FIT_TYPE_7` support check.
- New TypeScript schedule encoder, decoder and merge helpers (`src/features/transfer/lib/schedule.ts`) and optional `file_id` identity support in `src/features/transfer/lib/workout.ts`.
- New `Calendar` sidebar destination (`src/app/views.ts`, `src/app/AppHeader.tsx`, `src/app/ProfileShell.tsx`) and `src/features/calendar/` Week, Month, Year, and watch-sync UI.
- New Tauri IPC commands, `ts-rs` bindings, `src/ipc/calendar.ts`, and updates to `docs/api/ipc.md` and `docs/api/integrations.md`.
