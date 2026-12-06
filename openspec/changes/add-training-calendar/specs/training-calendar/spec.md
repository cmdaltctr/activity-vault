# Spec Delta

## Purpose

Lets the owner save reusable structured workouts per profile, schedule them onto calendar dates, and sync `FIT_TYPE_7` schedules plus paired workouts safely to a Garmin watch offline.

## ADDED Requirements

### Requirement: Save and reuse workouts per profile

The owner SHALL be able to save, edit, list and delete reusable workouts inside the open profile. Saved workouts and calendar entries SHALL stay isolated per profile and SHALL survive rebuilding the profile SQLite database from `archive/`.

#### Scenario: Saved workout survives rebuild and stays isolated

- **WHEN** the owner saves a workout in Profile A and rebuilds Profile A's database from the archive
- **THEN** the saved workout remains available in Profile A and does not appear in Profile B

### Requirement: Schedule workouts on calendar dates

The owner SHALL be able to assign any saved workout to one or more calendar dates (`YYYY-MM-DD`), move an entry to another date, or remove a scheduled entry locally. The app SHALL show both a month calendar grid and an upcoming scheduled list.

#### Scenario: Pin workout to multiple dates

- **WHEN** the owner schedules a saved workout on two dates and moves one of them to the next day
- **THEN** the month grid and upcoming list show the workout on the updated dates only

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
- **THEN** the template is saved in the profile, pinned on that date in Training Calendar, and ready for watch sync
