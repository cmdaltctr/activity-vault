# training-calendar Specification

## Purpose

Lets the owner browse completed profile activities alongside scheduled workouts in Garmin Connect-style Week, Month, and Year calendar views, save reusable structured workouts per profile, schedule them onto calendar dates, and sync `FIT_TYPE_7` schedules plus paired workouts safely to a Garmin watch offline.

## Requirements

### Requirement: Calendar sidebar destination

The app SHALL provide `Calendar` as a primary destination in the left sidebar (`SideNav`). Every calendar view SHALL show completed activities from the open profile's SQLite database grouped by local date (`start_time_utc + utc_offset_s`) alongside scheduled workouts from `training-calendar.json`.

#### Scenario: Database rebuild keeps scheduled workouts and reloads completed activities

- **WHEN** the owner rebuilds the open profile's SQLite database from `archive/`
- **THEN** completed activities reload from the rebuilt `activities.db` and scheduled workouts from `training-calendar.json` remain unchanged

### Requirement: Completed activity chips and distinct scheduled workouts

Each completed activity chip SHALL show a sport-coloured left accent indicator from `src/shared/lib/sports.ts`, the sport name, and key metrics (distance for distance sports, duration, and calories where recorded), and clicking it SHALL open `ActivityPage`. Scheduled workouts SHALL be visually distinct from completed activities (for example with a dashed outline or badge) and SHALL support local creation, rescheduling, and deletion.

#### Scenario: Completed activity and scheduled workout appear on the same day

- **WHEN** a calendar date has both a completed activity in `activities.db` and a scheduled workout in `training-calendar.json`
- **THEN** both items appear on that day with distinct visual styles, the completed activity shows its sport-coloured left accent and key metrics, and clicking the completed activity opens `ActivityPage`

### Requirement: Calendar view switcher and period navigation

The Calendar header SHALL provide a `Today` button, `<` and `>` period navigation arrows, the active period label (week range, month and year, or year), and a `Week | Month | Year` segmented control.

#### Scenario: Navigate periods and jump back to today

- **WHEN** the owner moves to another period with `<` or `>`, switches between `Week`, `Month`, and `Year`, and clicks `Today`
- **THEN** the period label updates to match each active view and `Today` returns to the period containing the current local date

### Requirement: Month calendar grid and weekly totals column

Month view SHALL render a Monday to Sunday calendar grid with one cell per day and muted styling for leading and trailing adjacent-month days. Month view SHALL include a toggleable rightmost `Weekly Totals` column showing per-week `Distance`, `Time`, and `Calories` for each displayed row, controlled by a `Weekly Totals` toggle in the footer.

#### Scenario: Toggle weekly totals column

- **WHEN** the owner clicks the `Weekly Totals` toggle in the Month view footer
- **THEN** the rightmost `Weekly Totals` column hides or appears with each row's `Distance`, `Time`, and `Calories`

### Requirement: Month totals summary bar with sport filter

Month view SHALL include a bottom `Month Totals` summary bar with a sport filter dropdown (`All Activities` plus individual sports present) displaying filtered `Activities` count, `Distance`, `Time`, and `Calories`.

#### Scenario: Filter month totals by sport

- **WHEN** the owner selects a single sport in the `Month Totals` sport filter dropdown
- **THEN** the `Month Totals` bar updates `Activities`, `Distance`, `Time`, and `Calories` to include only completed activities of that sport in the displayed month

### Requirement: Week calendar view

Week view SHALL render a 7-day Monday to Sunday column layout showing full daily completed activity cards and scheduled workout entries for each day, together with a weekly totals summary (`Activities`, `Distance`, `Time`, and `Calories`).

#### Scenario: Inspect a week of completed activities and scheduled workouts

- **WHEN** the owner selects `Week` view
- **THEN** seven Monday to Sunday columns display that week's completed activity cards and scheduled workouts, and the weekly totals summary equals the sum of that week's completed activities

### Requirement: Year calendar view with day indicators and jump navigation

Year view SHALL render 12 mini-month calendars (January to December, Monday to Sunday columns) arranged in a 4-column by 3-row grid. Each day with one or more recorded activities SHALL display a coloured horizontal indicator bar under the day number using the shared sport colour palette, and days with scheduled workouts SHALL display a distinct scheduled indicator. Clicking a month heading or a day in Year view SHALL jump directly to that month and day in Month view.

#### Scenario: Jump from Year view to Month view

- **WHEN** the owner clicks a month heading or a highlighted day in Year view
- **THEN** the calendar switches to Month view showing that month and day

### Requirement: Local-date privacy-safe calendar queries

`vault-core` SHALL provide `list_calendar_activities(conn, start_date, end_date)` and `get_calendar_year_days(conn, year)` over `activities.db` grouped by local date (`start_time_utc + utc_offset_s`) independently of the Mac's time zone (`TZ`), returning activity summaries with no GPS coordinates or `streams` data.

#### Scenario: Calendar queries match across time zones without GPS data

- **WHEN** `list_calendar_activities` and `get_calendar_year_days` run against the same profile database under two different `TZ` values
- **THEN** both runs return identical local dates, activity counts, sport keys, and metric totals, and include no latitude, longitude, or route bounds

### Requirement: Save and reuse workouts per profile

The owner SHALL be able to save, edit, list and delete reusable workouts inside the open profile. Saved workouts and calendar entries SHALL stay isolated per profile and SHALL survive rebuilding the profile SQLite database from `archive/`. Saved workouts written in format version 1 SHALL load without loss, keep their FIT serial number and creation time, and SHALL be written in format version 2 on the next save.

#### Scenario: Saved workout survives rebuild and stays isolated

- **WHEN** the owner saves a workout in Profile A and rebuilds Profile A's database from the archive
- **THEN** the saved workout remains available in Profile A and does not appear in Profile B

#### Scenario: Version 1 workout upgrades

- **WHEN** the app opens a version 1 `training-calendar.json` holding a warm-up, a repeat of work and rest, and a cool-down
- **THEN** the workout shows as Warm up, a repeat of the active step and Rest, and Cool down, with the same durations, targets, serial number and creation time, and the file stays version 1 until the next save

#### Scenario: Newer format refused

- **WHEN** the app opens a `training-calendar.json` with a format version above 2
- **THEN** it refuses to load it, tells the owner to update Activity Vault, and leaves the file unchanged

### Requirement: Schedule workouts on calendar dates

The owner SHALL be able to assign any saved workout to one or more calendar dates (`YYYY-MM-DD`), move an entry to another date, or remove a scheduled entry locally, and SHALL be able to optionally link or clear a saved `routeId` on any entry. Scheduled entries SHALL appear across the calendar views and in an upcoming scheduled list, showing the linked route name when present. Moving an entry without changing its route SHALL keep its existing `routeId`.

#### Scenario: Pin workout to multiple dates

- **WHEN** the owner schedules a saved workout on two dates and moves one of them to the next day
- **THEN** the calendar views and upcoming list show the workout on the updated dates only

#### Scenario: Moving a calendar entry keeps its linked route

- **WHEN** the owner moves a scheduled entry linked to "Park Loop 4k" to another date without clearing its route
- **THEN** the entry appears on the new date and keeps the same `routeId`

#### Scenario: Schedule a workout paired with a saved route

- **WHEN** the owner schedules "Z2 Chill Walk" on 2026-12-15 and links the saved route "Park Loop 4k"
- **THEN** the calendar entry stores `routeId`, the calendar card shows the linked route name, and clicking the route link opens that route in the Routes view

#### Scenario: Legacy calendar entry without routeId loads cleanly

- **WHEN** the app opens an existing `training-calendar.json` whose entries omit `routeId`
- **THEN** every entry loads with `routeId: null` and renders without error

### Requirement: Encode valid schedule and workout FIT files

Each scheduled entry SHALL encode a `MesgNum.SCHEDULE` record with `type: 'workout'`, `completed: false`, `scheduledTime` set to FIT-epoch local midnight regardless of the Mac's time zone, and `(manufacturer, product, serialNumber, timeCreated)` matching its paired workout `file_id`.

#### Scenario: Schedule round-trip and time zone stability

- **WHEN** generated schedule and workout FIT files are decoded under two different Mac `TZ` values
- **THEN** decoding succeeds without errors, each schedule entry points to its workout identity, and the local calendar date matches in both zones

### Requirement: Preserve existing watch schedule entries on sync

Before syncing a new schedule file, the app SHALL read any existing `GARMIN/SCHEDULE/SCHEDULE.FIT` from the mounted watch read-only and keep non-conflicting external entries alongside the profile's upcoming workouts.

#### Scenario: Watch already holds external schedule entries

- **WHEN** the mounted watch has an existing readable `SCHEDULE.FIT` with an unrelated entry and the owner syncs the profile calendar
- **THEN** the generated schedule batch retains the external entry alongside the profile entries

#### Scenario: Watch has no schedule file or an empty file

- **WHEN** `GARMIN/SCHEDULE/SCHEDULE.FIT` is missing or holds zero schedule messages
- **THEN** calendar sync proceeds using the profile's scheduled workouts only

### Requirement: Check watch support before syncing

Before enabling calendar sync, the app SHALL inspect the mounted watch's `GarminDevice.xml` and allow syncing only when `FIT_TYPE_7` is declared with `InputToUnit` targeting `GARMIN/NEWFILES`. Unsupported watches or unmounted watches SHALL be refused cleanly with a clear reason.

#### Scenario: Unsupported watch or no watch plugged in

- **WHEN** no owned watch is mounted or the mounted watch's `GarminDevice.xml` does not declare `FIT_TYPE_7` input support
- **THEN** calendar sync is disabled or refused with a clear plain-English message and writes nothing

### Requirement: Sync calendar safely through NEWFILES

Calendar sync SHALL copy the combined `schedules` `.FIT` file and needed workout `.FIT` files through `write_to_newfiles` in one batch using flat `GARMIN/NEWFILES`, unique 8-character `.FIT` names, `create_new`, `sync_all`, a 2 MB free-space buffer, and the update guard. Sync SHALL show eject instructions afterwards.

#### Scenario: Successful calendar sync batch

- **WHEN** the owner confirms calendar sync with enough free watch space and no queued app update
- **THEN** the schedule and workout files are created in flat `GARMIN/NEWFILES` without overwriting or deleting existing files, and eject instructions appear

#### Scenario: Update queued or low watch space

- **WHEN** an app update is waiting to restart or free space falls below the batch size plus 2 MB
- **THEN** calendar sync refuses before writing any byte and shows the reason

### Requirement: Quick schedule from workout builder

The Workouts builder SHALL allow saving a workout template and optionally scheduling it onto a chosen date before syncing, while keeping the one-off "Send to watch" workout action unchanged.

#### Scenario: Save and schedule from builder

- **WHEN** the owner builds a workout, picks a calendar date, and chooses "Save and schedule"
- **THEN** the template is saved in the profile, pinned on that date in Calendar, and ready for watch sync

### Requirement: Cross-process atomic calendar storage

Every read-modify-write operation on `profiles/<uuid>/training-calendar.json` SHALL serialise concurrent writers across processes (GUI app and `--mcp`) using an advisory exclusive lock on a sibling lock file (`training-calendar.lock`), and SHALL write via a unique sibling temporary filename (`training-calendar.<pid>.<uuid>.tmp`) with `sync_all()`, atomic rename, and parent directory `sync_all()`.

#### Scenario: Concurrent saves from two writers keep both changes

- **WHEN** two threads or processes concurrently create distinct workout templates or calendar entries for the same profile
- **THEN** neither write is lost, no temporary files remain, and `training-calendar.json` parses cleanly with both changes present

#### Scenario: Failed save leaves existing calendar intact

- **WHEN** writing the temporary file fails while saving a calendar update
- **THEN** the error is returned, the lock is released, and the previous `training-calendar.json` remains unchanged

### Requirement: Batch calendar schedule and unschedule operations

`vault-core::calendar` SHALL provide atomic batch operations to schedule a single template onto multiple `YYYY-MM-DD` dates (at least 1 and at most 60 dates per call) and to remove multiple calendar entries by ID. All dates and IDs SHALL be validated before modifying or saving `training-calendar.json`.

#### Scenario: Batch schedule rejects partial failures

- **WHEN** a batch schedule call includes two valid dates and one invalid date
- **THEN** the call fails with `invalid_input` and adds zero entries to `training-calendar.json`

#### Scenario: Batch unschedule rejects unknown entry IDs without partial deletion

- **WHEN** a batch unschedule call includes one existing entry ID and one unknown entry ID
- **THEN** the call fails with `not_found` and removes zero entries from `training-calendar.json`

### Requirement: Unlink deleted routes from calendar entries

Deleting a saved route from `routes.json` SHALL clear `routeId` on every `CalendarEntry` in `training-calendar.json` that referenced it while keeping the scheduled workout entry intact. Calendar views SHALL also tolerate any dangling `routeId` left by an interrupted crash without crashing or showing a broken label.

#### Scenario: Deleting a linked route keeps scheduled workouts

- **WHEN** a saved route linked to two scheduled calendar entries is deleted
- **THEN** the route is removed from `routes.json`, both calendar entries remain scheduled on their dates with `routeId: null`, and no dangling route name is shown

### Requirement: Workout templates carry an optional default route

A saved workout template SHALL hold one optional default `routeId` (ADR-025), saved with the entry rule: neither `routeId` nor `clearRoute` keeps the route (none on create), `routeId` sets it and SHALL exist in the profile's `routes.json`, `clearRoute` removes it, and both together SHALL be refused. A route-only change SHALL NOT change the workout FIT `timeCreated`. Deleting a route SHALL clear it from every template.

#### Scenario: Save a workout with a default route

- **WHEN** the owner picks "Park Loop 4k" in the Workouts builder's "Route (optional)" picker and saves "Z2 Walk"
- **THEN** the template stores the route's `routeId`, and loading the template into the builder again shows "Park Loop 4k"

#### Scenario: Unknown route on a template is refused

- **WHEN** a save names a `routeId` that is not in the open profile's `routes.json`
- **THEN** the save fails with a not-found message and `training-calendar.json` is unchanged

#### Scenario: Deleting the default route clears the template

- **WHEN** the owner deletes the route that "Z2 Walk" uses as its default
- **THEN** "Z2 Walk" stays saved with no route, and a dangling route ID left by a crash shows as no route

#### Scenario: Older calendar files load unchanged

- **WHEN** the app opens a `training-calendar.json` whose templates omit `routeId`
- **THEN** every template loads with no route and no `routeId` key is written for them

### Requirement: New calendar entries copy the workout's default route

A new calendar entry, single or batch, scheduled without a route choice SHALL copy its template's default `routeId` at schedule time when that route still exists. An explicit `routeId` SHALL override it and `clearRoute` SHALL link none. Moving an entry SHALL never re-copy the default, and later template route changes SHALL NOT change scheduled entries. The schedule dialog's route picker SHALL start at the template's default for a new entry.

#### Scenario: Scheduling inherits the default route

- **WHEN** the owner schedules "Z2 Walk", whose default route is "Park Loop 4k", on 2026-12-15 without touching the route picker
- **THEN** the new entry stores the "Park Loop 4k" `routeId`

#### Scenario: Explicit choice overrides the default

- **WHEN** the owner schedules "Z2 Walk" and picks "No route" in the schedule dialog
- **THEN** the new entry has no `routeId` and later moves of that entry keep it without a route

#### Scenario: Template edits do not move scheduled entries

- **WHEN** the owner changes "Z2 Walk"'s default route to "Hill Reps" after scheduling it on two dates
- **THEN** the two existing entries keep "Park Loop 4k" and only entries scheduled afterwards copy "Hill Reps"
