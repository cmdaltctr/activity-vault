# Tasks

Starts after approval of this proposal and `add-watch-backup-and-transfer`. Follow `AGENTS.md`. Core storage, `FIT_TYPE_7` watch checks and schedule codecs are test-first with mutation checks.

## 1. Records and docs

- [ ] 1.1 Write ADR-013 extending ADR-011's explicit `GARMIN/NEWFILES` allowlist to `FIT_TYPE_7` schedules (`WriteKind::Schedule`); verify `docs/adr/README.md` lists ADR-013
- [ ] 1.2 Add a "Training Calendar (FIT_TYPE_7)" section to `docs/research.md` and update `docs/api/integrations.md` with `GARMIN/SCHEDULE/SCHEDULE.FIT` read-only merge rules; verify every claim is marked verified or unverified

## 2. Profile storage and watch support (vault-core)

- [ ] 2.1 Add `VaultPaths::training_calendar_file(profile_id)` (`profiles/<uuid>/training-calendar.json`) and atomic JSON store (`crates/vault-core/src/calendar/`); verify `cargo test -p vault-core` checks profile isolation and survival across `rebuild`
- [ ] 2.2 Test-first: parse `GarminDevice.xml` `<DataType>` blocks for `FIT_TYPE_7` `InputToUnit` targeting `GARMIN/NEWFILES` and add read-only `read_watch_schedule` (`crates/vault-core/src/watch/`); verify `cargo test -p vault-core` and `cargo mutants`
- [ ] 2.3 Add `WriteKind::Schedule` to `write_to_newfiles` (`crates/vault-core/src/watch/write.rs`) using unique 8-character `.FIT` names and keeping all ADR-011 and `watch_write_safety.rs` checks passing; verify `cargo test -p vault-core` and `cargo mutants`

## 3. Schedule FIT codec and merge logic (TypeScript)

- [ ] 3.1 Extend `encodeWorkout` (`src/features/transfer/lib/workout.ts`) with optional `{ serialNumber, timeCreated }` FIT identity while preserving existing behaviour and tests; verify `vitest run` and StrykerJS pass
- [ ] 3.2 Test-first: implement `encodeSchedule`, `decodeSchedule`, `mergeSchedules` and `localDateToFitTimestamp` (`src/features/transfer/lib/schedule.ts`); verify round-trip decode matches paired workout identities and passes under two different `TZ` values plus StrykerJS

## 4. Tauri commands, bindings and IPC

- [ ] 4.1 Add Tauri commands `get_training_calendar`, `save_workout_template`, `delete_workout_template`, `set_calendar_entry`, `delete_calendar_entry`, `read_watch_schedule` (`ipc::Response`), `watch_schedule_support`, and `sync_training_calendar_to_watch` (holding `UpdateGuard` and watch job queue); verify `cargo test` in `src-tauri`
- [ ] 4.2 Run `npm run gen:types`, add `src/ipc/calendar.ts` typed wrappers with Vitest `mockIPC` tests, and update `docs/api/ipc.md`; verify `npm run check:bindings` and `vitest run src/ipc/calendar.test.ts` pass

## 5. Astryx UI (Training Calendar and Workouts shortcut)

- [ ] 5.1 Build `TrainingCalendarPage` (`src/features/calendar/`) using Astryx components and tokens only: month calendar grid, upcoming scheduled list, saved template assignment, date reschedule/delete, and "Sync calendar to watch" dialog with eject instructions; verify `npx astryx doctor` and React tests pass
- [ ] 5.2 Add optional "Save and schedule" action and date input to `WorkoutsPage.tsx` without breaking one-off "Send to watch"; verify `npx astryx doctor`, React tests and Orca light/dark visual check pass

## 6. Verification and live watch test

- [ ] 6.1 Run `npm run check`, `npx astryx doctor` and `openspec validate add-training-calendar --strict`; verify zero errors or warnings
- [ ] 6.2 Real test on Fenix 3 HR: schedule a workout onto today/tomorrow, sync calendar through `GARMIN/NEWFILES`, eject, confirm the workout appears on the watch's Training Calendar with Garmin Connect absent, and record findings in a TDR
- [ ] 6.3 Repeat verification on Fenix 5S when available and note any watch-model differences in the TDR

## Workflow follow-up

- PR to `main`, verify CI and code review, then archive `add-training-calendar`.
