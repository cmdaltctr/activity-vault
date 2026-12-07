# Design

## Context

See `proposal.md` for motivation and `specs/training-calendar/spec.md` for required behaviour. Builds on `add-watch-backup-and-transfer` (`write_to_newfiles`, `WorkoutsPage.tsx`, `encodeWorkout`, watch job queue, update guard) and existing query and UI primitives (`LocalRange` in `crates/vault-core/src/queries/period.rs`, `src/shared/lib/sports.ts`, `SideNav` in `src/app/AppHeader.tsx`).

Rebase note: `feat/add-training-calendar` is rebased onto `dev` (`edcc1c8`), where ADR-014 (Schema v2 / monitoring FIT), ADR-015 (diagnostic logs), and ADR-016 (default-enabled auto iCloud sync) are accepted and ADR-017 is reserved for `add-garmin-connect-json-import`. Record this change's watch-write allowlist extension as **ADR-018**, and live watch hardware findings as **TDR-011** (`TDR-010` is already taken on `dev`).

Verified facts (2026-12-06):

- Fenix 3 HR `GarminDevice.xml` explicitly declares `<DataType><Name>FIT_TYPE_7</Name>` with `OutputFromUnit` at `GARMIN/SCHEDULE/*.FIT` and `InputToUnit` at `GARMIN/NEWFILES/*.FIT`. The watch already carries `GARMIN/SCHEDULE/SCHEDULE.FIT` (79 bytes when empty).
- `@garmin/fitsdk` `21.223.0` defines `Profile.types.file['7'] === 'schedules'` and `Profile.MesgNum.SCHEDULE` (`28`) with fields `manufacturer`, `product`, `serialNumber`, `timeCreated`, `completed`, `type` (`'workout'` or `'course'`), and `scheduledTime` (`localDateTime` `uint32`).
- `@garmin/fitsdk` leaves `localDateTime` as a raw `uint32` integer count of local seconds since the FIT epoch `1989-12-31 00:00:00` (TDR-005).
- Garmin watches ingest `FIT_TYPE_7` files from `GARMIN/NEWFILES`, match each schedule message to a workout file by `(manufacturer, product, serialNumber, timeCreated)` (matching the workout's `file_id`), and rewrite `GARMIN/SCHEDULE/SCHEDULE.FIT`.
- The `activities` table in `crates/vault-core/src/db/schema.sql` stores `start_time_utc`, `utc_offset_s`, `sport`, `sub_sport`, `distance`, `elapsed_time`, `moving_time`, and `calories` with no GPS coordinates (coordinates live only in `streams`).

## Goals / Non-Goals

**Goals:** Garmin Connect-style Week, Month, and Year calendar views showing completed activities alongside scheduled workouts; fast local-date SQLite calendar queries with no GPS data; profile-local workout templates and calendar entries that survive SQLite rebuilds; offline `FIT_TYPE_7` + paired workout `.FIT` encoding verified by round-trip decoding; read-only merge of existing watch `SCHEDULE.FIT`; and strict adherence to ADR-011 safe `NEWFILES` writes (extended by ADR-018).

**Non-Goals:** Garmin Connect cloud sync, adaptive plans, course scheduling in v1, deleting older workout files from `GARMIN/WORKOUTS`, or Connect IQ `.PRG` apps.

## Decisions

### D1. Profile-scoped JSON store outside SQLite (`training-calendar.json`)

Store workout templates and dated schedule entries in `profiles/<uuid>/training-calendar.json` via `vault-core/src/calendar/` using atomic `.tmp` + `sync_all()` + rename writes. Completed activities stay strictly in `activities.db` and are merged with scheduled workouts in the UI by local date (`YYYY-MM-DD`).

- **Why:** `activities.db` is strictly derived from `archive/` and can be dropped and rebuilt at any time. Keeping training plans in a sibling profile JSON file ensures database rebuilds never erase workouts or scheduled dates, and matches `profiles.json` and `watch-backups/`.
- **Alternative rejected:** tables inside `activities.db` (would either lose data on rebuild or complicate archive-only rebuild guarantees).

### D2. Shared workout FIT identity `(serialNumber, timeCreated)`

Extend `encodeWorkout` in `src/features/transfer/lib/workout.ts` to accept an optional `{ serialNumber, timeCreated }` FIT identity alongside its default generated values. Each saved workout template stores a deterministic random `serialNumber` (`uint32` >= 1) and a `timeCreated` (`uint32` FIT seconds) updated whenever the workout steps, sport or name change.

- **Why:** a watch matches a `MesgNum.SCHEDULE` entry to a workout `.FIT` file by the workout `file_id`'s `(serialNumber, timeCreated)`. Saving the current revision's identity lets multiple calendar dates point to one workout template without creating duplicate workout files on the watch, while changing `timeCreated` on edit ensures the watch ingests updated steps.

### D3. Timezone-independent `scheduledTime` encoding

Convert `YYYY-MM-DD` dates to `localDateTime` FIT seconds using pure UTC calendar arithmetic (`Date.UTC(year, month - 1, day, 0, 0, 0) / 1000 - FIT_EPOCH_UNIX_S`), never `new Date(year, month - 1, day)` local `Date` setters.

- **Why:** matches `src/shared/lib/fit/time.ts` (design D4) so changing the Mac's time zone or daylight-saving rules never shifts scheduled days by a day. Verified in unit tests under two distinct `TZ` values (`Europe/London` and `America/Los_Angeles`).

### D4. Read-only merge of existing `GARMIN/SCHEDULE/SCHEDULE.FIT` and capability check

In `vault-core/src/watch/`:

- Parse `GarminDevice.xml` `<DataType>` elements to verify `FIT_TYPE_7` lists an `<InputToUnit>` pointing to `NEWFILES` (case-insensitive) before enabling sync.
- Provide read-only `read_watch_schedule(volume)` looking up `GARMIN/SCHEDULE/SCHEDULE.FIT` (case-insensitive) via `find_child`, returning `Option<Vec<u8>>` through `ipc::Response` without modifying the watch.
- TypeScript `decodeSchedule` extracts any existing `scheduleMesgs` on the watch and `mergeSchedules` combines upcoming/active local profile schedule entries with external non-conflicting entries (deduplicated by `(serialNumber, timeCreated, scheduledTime)`).

- **Why:** when a watch ingests a new `FIT_TYPE_7` file from `NEWFILES`, Garmin firmware replaces the active schedule table. Reading and merging existing watch entries avoids wiping entries put there from the watch itself or earlier tools.

### D5. Single-batch NEWFILES sync under ADR-011 guards (ADR-018)

Add `WriteKind::Schedule` in `crates/vault-core/src/watch/write.rs` (recorded in ADR-018). One click of "Sync calendar to watch" constructs the workout `.FIT` bytes for distinct scheduled workouts plus one `schedules` `.FIT` file and passes the entire batch through `write_to_newfiles`.

- **Why:** `write_to_newfiles` checks traversal, symlinks, flat `GARMIN/NEWFILES`, `create_new(true)`, `sync_all()`, and free space covering the whole batch + 2 MB before writing a byte, and holds `UpdateGuard` + the watch job queue lock. All existing `WriteKind::Course` / `WriteKind::Workout` naming (`[A-Z0-9]{8}.FIT`) applies unchanged.

### D6. Lightweight local-date calendar queries in `vault-core`

Add `crates/vault-core/src/queries/calendar.rs` with two read-only SQLite queries over `activities` only (never touching `streams` or GPS coordinates):

- `list_calendar_activities(conn, start_date, end_date)` validates inclusive `YYYY-MM-DD` dates with `LocalRange::days(start_date, end_date)` and returns `Vec<CalendarActivityRow>` ordered chronologically (`start_time_utc ASC, id ASC`). Each row holds `id`, `local_date` (`strftime('%Y-%m-%d', start_time_utc + utc_offset_s, 'unixepoch')`), `start_time_utc`, `utc_offset_s`, `sport`, `sub_sport`, `distance`, `moving_time`, `elapsed_time`, and `calories`.
- `get_calendar_year_days(conn, year)` validates the year with `LocalRange::year(year)` and returns `Vec<CalendarYearDay>` with one entry per local date that has at least one recorded activity (`local_date`, `activity_count`, `sports`: distinct sport keys on that day in start-time order).

Expose both through thin Tauri commands (`list_calendar_activities`, `get_calendar_year_days`), export `ts-rs` types into `src/ipc/bindings/`, wrap them in `src/ipc/calendar.ts`, and list them in `docs/api/ipc.md`.

- **Why:** `list_activities` (`ActivityRow`) omits `calories`, sorts newest-first, and is built for the list page. Dedicated calendar queries return the exact fields needed for activity chips, per-week rows, and month totals in Week/Month views, and let Year view render all 12 months from one compact summary query without reading full activity rows. Grouping by `start_time_utc + utc_offset_s` with `'unixepoch'` matches `period.rs` so results never depend on `TZ`.

### D7. Left sidebar `Calendar` destination and `Week | Month | Year` Astryx UI

- **Sidebar navigation:** add `Calendar` (`{ name: 'calendar' }`) as a primary destination in `SideNav` (`src/app/views.ts`, `src/app/AppHeader.tsx`, `src/app/ProfileShell.tsx`). Clicking a completed activity chip opens `ActivityPage` and returns to `Calendar` when the user clicks Back.
- **Top header controls:** `Today` button, `<` and `>` period navigation arrows, active period label (week date range, month and year, or year), a `Week | Month | Year` segmented control, and calendar schedule/sync actions.
- **Unified activity and workout display:**
  - Completed activity chips read display names and colours from `src/shared/lib/sports.ts` (`sport()`, `colourVar()`, `badgeVariant()`). Each chip shows a sport-coloured left accent indicator, concise sport name, and key metrics (distance in km for distance sports, duration, and calories when present), and opens `ActivityPage` on click.
  - Scheduled workouts use a clearly distinct visual style (dashed border or scheduled badge) so planned sessions never look like completed activities, and can be created, rescheduled, or deleted locally.
- **Month view:** Monday to Sunday calendar grid with one cell per day (leading and trailing adjacent-month days muted). A toggleable rightmost **Weekly Totals** column shows per-week `Distance`, `Time`, and `Calories` for each displayed week row, controlled by a `Weekly Totals` toggle in the footer. A bottom **Month Totals** summary bar offers a sport filter dropdown (`All Activities` plus individual sports present in the month) and displays filtered `Activities` count, `Distance`, `Time`, and `Calories` with tabular numbers.
- **Week view:** 7-day Monday to Sunday column layout showing full daily completed activity cards and scheduled workout entries, plus a weekly totals summary (`Activities`, `Distance`, `Time`, `Calories`).
- **Year view:** 12 mini-month calendars arranged in a 4-column by 3-row grid (January to December, Monday to Sunday columns). Each day with one or more recorded activities displays a coloured horizontal indicator bar under the day number using the shared sport colour palette, and days with scheduled workouts show a distinct scheduled indicator. Clicking a month heading or any day jumps directly to that month and day in Month view.
- **Watch sync and Workouts shortcut:** sync upcoming and current-day schedule entries (warning when distinct active workouts exceed 20 so older watches do not hit firmware limits silently), preview exact files to copy, and show post-eject steps in a "Sync calendar to watch" dialog. Keep `WorkoutsPage.tsx` focused by adding an optional date field and "Save and schedule" action.

## Risks / Trade-offs

- [Watch firmware expects noon or midnight in `scheduledTime`, or needs existing `GARMIN/WORKOUTS` cleared if full] → Encode local midnight initially (matching FIT spec `localDateTime` for day entries) and verify live on Fenix 3 HR hardware in task 6.2; document the observed watch behaviour in TDR-011 and cap synced distinct workouts at 20 with a plain warning.
- [Existing `SCHEDULE.FIT` on an older watch fails to decode] → Surface a clear warning before overwriting rather than silently dropping unknown watch entries, and take/recommend a watch backup snapshot first (already integrated).
- [Dense multi-activity days in Month view could crowd cells] → Keep Month cells compact with concise chips and sport left accents, and let Week view show full daily cards.
- [Multi-step UI could bloat `WorkoutsPage.tsx`] → Keep `WorkoutsPage.tsx` focused on building/saving workouts and place Week/Month/Year calendar views, pure calendar maths (`src/features/calendar/lib/`), and watch sync logic under `src/features/calendar/`.
- [Branch drift from `dev` on ADR numbering] → Rebased `feat/add-training-calendar` onto `dev` (`edcc1c8`) before implementation so ADR-018 sits cleanly after accepted ADR-014..016 and reserved ADR-017.
