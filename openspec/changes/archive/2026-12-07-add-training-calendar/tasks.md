# Tasks

Starts after approval of this proposal, `add-watch-backup-and-transfer`, and rebasing `feat/add-training-calendar` onto `dev` (where ADR-014..016 are accepted and ADR-017 is reserved for `add-garmin-connect-json-import`). Follow `AGENTS.md`. Core storage, calendar SQLite queries, `FIT_TYPE_7` watch checks and schedule codecs are test-first with mutation checks.

## 1. Records and docs

- [x] 1.1 Write ADR-018 extending ADR-011's explicit `GARMIN/NEWFILES` allowlist to `FIT_TYPE_7` schedules (`WriteKind::Schedule`); verify `docs/adr/README.md` lists ADR-018
- [x] 1.2 Add a "Training Calendar (FIT_TYPE_7)" section to `docs/research.md` and update `docs/api/integrations.md` with `GARMIN/SCHEDULE/SCHEDULE.FIT` read-only merge rules; verify every claim is marked verified or unverified

## 2. Profile storage, calendar queries and watch support (vault-core)

- [x] 2.1 Add `VaultPaths::training_calendar_file(profile_id)` (`profiles/<uuid>/training-calendar.json`) and atomic JSON store (`crates/vault-core/src/calendar/`); verify `cargo test -p vault-core` checks profile isolation and survival across `rebuild`
- [x] 2.2 Test-first: add `list_calendar_activities(conn, start_date, end_date)` and `get_calendar_year_days(conn, year)` in `crates/vault-core/src/queries/calendar.rs` using `LocalRange` and `start_time_utc + utc_offset_s` with no GPS coordinates; verify `cargo test -p vault-core` (including two different `TZ` values and totals consistency) and `cargo mutants`
- [x] 2.3 Test-first: parse `GarminDevice.xml` `<DataType>` blocks for `FIT_TYPE_7` `InputToUnit` targeting `GARMIN/NEWFILES` and add read-only `read_watch_schedule` (`crates/vault-core/src/watch/`); verify `cargo test -p vault-core` and `cargo mutants`
- [x] 2.4 Add `WriteKind::Schedule` to `write_to_newfiles` (`crates/vault-core/src/watch/write.rs`) using unique 8-character `.FIT` names and keeping all ADR-011 and `watch_write_safety.rs` checks passing; verify `cargo test -p vault-core` and `cargo mutants`

## 3. Schedule FIT codec and merge logic (TypeScript)

- [x] 3.1 Extend `encodeWorkout` (`src/features/transfer/lib/workout.ts`) with optional `{ serialNumber, timeCreated }` FIT identity while preserving existing behaviour and tests; verify `vitest run` and StrykerJS pass
- [x] 3.2 Test-first: implement `encodeSchedule`, `decodeSchedule`, `mergeSchedules` and `localDateToFitTimestamp` (`src/features/transfer/lib/schedule.ts`); verify round-trip decode matches paired workout identities and passes under two different `TZ` values plus StrykerJS

## 4. Tauri commands, bindings and IPC

- [x] 4.1 Add Tauri commands `list_calendar_activities`, `get_calendar_year_days`, `get_training_calendar`, `save_workout_template`, `delete_workout_template`, `set_calendar_entry`, `delete_calendar_entry`, `read_watch_schedule` (`ipc::Response`), `watch_schedule_support`, and `sync_training_calendar_to_watch` (holding `UpdateGuard` and watch job queue); verify `cargo test` in `src-tauri`
- [x] 4.2 Run `npm run gen:types`, add `src/ipc/calendar.ts` typed wrappers (including `listCalendarActivities` and `getCalendarYearDays`) with Vitest `mockIPC` tests, and update `docs/api/ipc.md`; verify `npm run check:bindings` and `vitest run src/ipc/calendar.test.ts` pass

## 5. Astryx UI (Calendar navigation, Week/Month/Year views, and Workouts shortcut)

- [x] 5.1 Add `Calendar` as a primary destination in `SideNav` (`src/app/views.ts`, `src/app/AppHeader.tsx`, `src/app/ProfileShell.tsx`) with return navigation from `ActivityPage`, plus Calendar top bar controls (`Today`, `<` / `>`, period label, `Week | Month | Year` segmented control) and pure calendar grid/totals helpers in `src/features/calendar/lib/`; verify `npx astryx doctor` and unit tests pass
- [x] 5.2 Build Week, Month, and Year views in `src/features/calendar/` using Astryx components, tokens, and `src/shared/lib/sports.ts`: Month Monday to Sunday grid (muted adjacent-month days), completed activity chips (sport-coloured left accent, sport name, distance/duration/calories, click opens `ActivityPage`), visually distinct scheduled workouts, toggleable rightmost `Weekly Totals` column (`Distance`, `Time`, `Calories`) with footer toggle, bottom `Month Totals` summary bar with sport filter dropdown (`All Activities` + sports present; `Activities`, `Distance`, `Time`, `Calories`), Week 7-day full-card columns with weekly totals summary, and Year 4-column by 3-row 12 mini-month grid with day activity bars, distinct scheduled indicator, and click-to-jump into Month view; verify `npx astryx doctor` and React tests pass
- [x] 5.3 Add local workout template picker, date scheduling/rescheduling/deletion, upcoming scheduled list, and "Sync calendar to watch" dialog with sync preview and eject instructions in `src/features/calendar/`; verify `npx astryx doctor` and React tests pass
- [x] 5.4 Add optional "Save and schedule" action and date input to `WorkoutsPage.tsx` without breaking one-off "Send to watch"; verify `npx astryx doctor`, React tests, and Orca light/dark visual checks across Week, Month, and Year views pass

## 6. Verification and live watch test

- [x] 6.1 Run `npm run check`, `npx astryx doctor` and `openspec validate add-training-calendar --strict`; verify zero errors or warnings
- [x] 6.2 Real test on Fenix 3 HR: schedule a workout onto today/tomorrow, sync calendar through `GARMIN/NEWFILES`, eject, confirm the workout appears on the watch's Training Calendar with Garmin Connect absent, and record findings in TDR-011
- [x] 6.3 Repeat verification on Fenix 5S when available and note any watch-model differences in TDR-011 (waived by project owner on 2026-12-07; same mass-storage `GARMIN/NEWFILES` and `FIT_TYPE_7` runtime check as Fenix 3 HR, documented in TDR-011)

## Workflow follow-up

- Rebase `feat/add-training-calendar` onto `dev` before implementation, open PR, verify CI and code review, then archive `add-training-calendar`.
