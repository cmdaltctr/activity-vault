# garmin-connect-json-import Specification

## Purpose

Extends Activity Vault's Garmin Connect importer, immutable SHA-256 profile archive, iCloud Drive sync, Schema v3 SQLite database, read-only MCP server and Astryx UI to import and display the four JSON-only Garmin Connect data families: Wellness, Metrics, Aggregator and Fitness.

## Requirements

### Requirement: Allowlisted Garmin Connect JSON scanning

Folder and `.zip` scanning SHALL collect only the 10 allowlisted Garmin Connect JSON filename patterns (case-insensitive): `*_sleepData.json`, `*_AbnormalHrEvents.json`, `ActivityVo2Max_*.json`, `MetricsMaxMetData_*.json`, `TrainingHistory_*.json`, `HydrationLogFile_*.json`, `*_gear.json`, `*_workout.json`, `*_trainingPlan.json` and `*_weekly_training_report.json`. Non-allowlisted `.json` files SHALL NOT be extracted, hashed, archived or recorded in `files`.

#### Scenario: Mixed Garmin Connect export ignores account JSON files

- **WHEN** the owner imports a Garmin Connect export `.zip` containing activity `.FIT` files, `*_sleepData.json`, `HydrationLogFile_*.json` and `user_profile.json`
- **THEN** the scanner collects the `.FIT` files and the two allowlisted JSON files, and skips `user_profile.json` without extracting or archiving it

### Requirement: Zip extraction safety for JSON entries

All existing `.zip` extraction guards (maximum depth 3, 50,000 entries, 4 GB extracted bytes, path traversal checks and symlink rejection) SHALL apply equally to allowlisted `.json` entries.

#### Scenario: Unsafe JSON zip entry is rejected

- **WHEN** a `.zip` archive contains a JSON entry with a path traversal (`../evil_sleepData.json`) or a symlink
- **THEN** the scanner skips the unsafe entry, increments `skipped_entries`, and writes nothing outside the temporary import folder

### Requirement: Immutable SHA-256 JSON archiving and iCloud Drive sync

Before storing any parsed rows from a supported JSON file, `vault-core` SHALL write the unmodified original bytes to `profiles/<uuid>/archive/<sha[0..2]>/<sha256>.json` using atomic `.tmp` write, `sync_all()`, SHA-256 verification and rename. Two-way iCloud Drive sync (ADR-016) SHALL verify and sync both `.fit` and `.json` archive files and flag profiles for rebuild when new `.json` archive files are pulled.

#### Scenario: Original JSON file is archived and verified before database commit

- **WHEN** a valid `*_sleepData.json` file is imported into a profile
- **THEN** its unchanged bytes exist at `archive/<sha[0..2]>/<sha256>.json` matching its SHA-256 before the `files` and `sleep_nights` rows commit

#### Scenario: iCloud Drive sync transfers archived JSON files

- **WHEN** Profile A has archived `.json` files on Mac 1 and runs iCloud Drive sync with Mac 2
- **THEN** the `.json` files pass SHA-256 verification, copy to iCloud Drive and Mac 2's `archive/` folder, and Mac 2 marks Profile A in `profiles_needing_rebuild`

### Requirement: Filename sanitisation and PII stripping

Before storing `source_name` in `files` or returning file names to the UI, `vault-core` SHALL strip email addresses and leading numeric account prefixes from JSON filenames. During parsing, `vault-core` SHALL discard `userProfilePK`, `userProfileId`, `ownerId`, email addresses, personal names, profile URLs and file paths. None of the Schema v3 JSON-derived tables SHALL store GPS coordinates, route bounds or place names.

#### Scenario: Email-prefixed sleep file is sanitised before storage

- **WHEN** an export contains a sleep file prefixed with an email address and numeric index before `_sleepData.json`, and its JSON body includes `userProfilePK`
- **THEN** `files.source_name` stores only `sleepData.json` with no email prefix, `sleep_nights` stores no `userProfilePK`, and diagnostic logs contain neither the email nor the account ID

### Requirement: Schema v3 upgrade and mismatch detection

`vault-core` SHALL raise `SCHEMA_VERSION` (`PRAGMA user_version`) to `3` and create the 10 zero-GPS JSON-derived tables (`sleep_nights`, `abnormal_hr_events`, `vo2_max_records`, `max_met_metrics`, `training_history`, `hydration_logs`, `gear`, `imported_workouts`, `imported_training_plans` and `weekly_training_reports`). Opening an existing Schema v2 database SHALL return `schema_mismatch` so the existing rebuild dialog runs.

#### Scenario: Opening a Schema v2 profile prompts a database rebuild

- **WHEN** the app opens a profile whose `activities.db` has `PRAGMA user_version = 2`
- **THEN** `vault-core` returns `schema_mismatch` and the app offers the existing staged rebuild dialog without altering the database

### Requirement: Deterministic database rebuild from archived JSON files

Rebuilding a profile database from `archive/` SHALL classify every archived `.json` file from its JSON structure alone without original filenames, replay all `.fit` and `.json` files into `activities.rebuild.db`, and report `json_stored` in `RebuildCounts`. A damaged archived `.json` file SHALL be recorded as `damaged` without aborting the rebuild, and a failed or cancelled rebuild SHALL keep the live database unchanged.

#### Scenario: Staged rebuild restores all JSON tables without original filenames

- **WHEN** a profile with archived `.fit` and `.json` files runs a staged database rebuild
- **THEN** every archived `.json` file is classified by content, all 10 JSON-derived tables match the pre-rebuild state, and `RebuildCounts.json_stored` counts the rebuilt JSON files

#### Scenario: Cancelled or failed rebuild preserves the existing database

- **WHEN** a rebuild is cancelled or fails while replaying archived `.json` files
- **THEN** `activities.rebuild.db` is deleted and the previous live database remains intact

### Requirement: Idempotent import and deterministic overlap deduplication

Re-importing the same folder or `.zip` SHALL skip already-seen JSON file hashes and add zero rows. Overlapping date-window JSON files SHALL deduplicate deterministically by canonical key (`calendar_date`, `(event_utc, hr_value)`, `(calendar_date, sport, timestamp_utc)`, `(calendar_date, sport)`, hydration entry key, or stable item key) so importing overlapping files in either order yields identical rows.

#### Scenario: Overlapping sleep export windows deduplicate deterministically

- **WHEN** two distinct `*_sleepData.json` files both contain records for the same `calendarDate`, one marked `UNCONFIRMED` and one marked `ENHANCED_CONFIRMED_FINAL`
- **THEN** importing them in either order stores a single `sleep_nights` row holding the confirmed record

#### Scenario: Re-importing the same Garmin Connect export adds nothing

- **WHEN** the owner imports the same Garmin Connect `.zip` twice into the same profile
- **THEN** the second import reports all JSON and FIT files as duplicates and leaves every table count unchanged

### Requirement: Sleep import and sidebar page (`DI-Connect-Wellness`)

The app SHALL parse `*_sleepData.json` (sleep start/end GMT timestamps, deep/light/awake/unmeasurable seconds, optional `remSleepSeconds`, confirmation type and `retro`). The app SHALL provide a **Sleep** sidebar destination matching Heart Rate and Steps (`1 Day | 7 Days | 4 Weeks | 1 Year`, date stepping, stacked sleep-stage duration uPlot chart using Astryx theme tokens, and average duration and stage breakdown tiles). Sleep date grouping SHALL be independent of the Mac's `TZ`.

#### Scenario: Inspect sleep stages across ranges with missing REM data

- **WHEN** a profile imports `*_sleepData.json` from a watch without `remSleepSeconds` and the owner opens the **Sleep** page across `1 Day`, `7 Days`, `4 Weeks` and `1 Year`
- **THEN** the stacked uPlot chart renders Deep, Light and Awake stages cleanly using theme tokens, the REM summary displays `DASH`, and date grouping matches under two different `TZ` values

### Requirement: Abnormal HR events import and Heart Rate overlay (`DI-Connect-Wellness`)

The app SHALL parse `*_AbnormalHrEvents.json` (`calendarDate`, `abnormalHrEventGMT`, `abnormalHrValue`, `abnormalHrThresholdValue` and optional `deviceId`). When abnormal heart-rate events fall inside the active range on the **Heart Rate** page, the page SHALL render subtle chart markers and an alerts list showing date, time, heart-rate value and threshold value.

#### Scenario: Abnormal HR events appear on Heart Rate page

- **WHEN** a profile has imported `*_AbnormalHrEvents.json` records inside the active Heart Rate date range
- **THEN** the Heart Rate page renders subtle markers on the chart and lists each alert's date, time, heart-rate value and threshold value

### Requirement: VO2 Max and Training Status/Load import and UI (`DI-Connect-Metrics`)

The app SHALL parse `ActivityVo2Max_*.json`, `MetricsMaxMetData_*.json` and `TrainingHistory_*.json` into `vo2_max_records`, `max_met_metrics` and `training_history`. The app SHALL provide a **Training & Fitness** sidebar destination built with Astryx components and theme tokens showing VO2 Max trend, Fitness Age, Training Status and weekly training load plotted against the optimal load tunnel (`loadTunnelMin` to `loadTunnelMax`).

#### Scenario: View VO2 Max trend and weekly load tunnel

- **WHEN** a profile imports `ActivityVo2Max_*.json`, `MetricsMaxMetData_*.json` and `TrainingHistory_*.json` and the owner opens **Training & Fitness**
- **THEN** the page displays latest VO2 Max, Fitness Age, current Training Status, the VO2 Max trend chart and the weekly training load chart shaded with the optimal load tunnel

### Requirement: Hydration import and Overview summary (`DI-Connect-Aggregator`)

The app SHALL parse `HydrationLogFile_*.json` (`calendarDate`, `timestampLocal`, `valueInML`, `estimatedSweatLossInML`, `measuredSweatLossInML`, `hydrationSource`, `capped`, `activityId`) and aggregate daily intake and sweat loss by `calendarDate`. The **Overview** page SHALL show a Hydration summary and daily intake vs sweat-loss trend card when hydration records exist for the open profile.

#### Scenario: Daily hydration aggregates multiple entries without double counting

- **WHEN** `HydrationLogFile_*.json` contains multiple intake and sweat-loss entries on the same `calendarDate` and is imported twice across overlapping date windows
- **THEN** the daily hydration query returns the exact summed intake and sweat loss for that date once, and the Overview Hydration card renders the daily trend

### Requirement: Gear and weekly training reports (`DI-Connect-Fitness`)

The app SHALL parse `*_gear.json` and `*_weekly_training_report.json` (`weeklyTrainingReportExport`) into `gear` and `weekly_training_reports`. The **Training & Fitness** page SHALL display Gear (active/retired filter, metadata, dates and distance progress) and Weekly Reports tables using Astryx components and tabular numbers. Both tabs SHALL always be shown, even when the profile has no gear or weekly report figures; an empty tab SHALL show a plain empty state.

#### Scenario: Inspect imported gear and weekly training reports

- **WHEN** a profile imports `*_gear.json` and `*_weekly_training_report.json` and opens the Gear and Weekly Reports tabs on **Training & Fitness**
- **THEN** shoes and bikes show their status, dates and usage distance, and weekly reports show chronological weekly counts, distance, duration and calories

#### Scenario: Gear and Weekly Reports tabs stay visible with no data

- **WHEN** a profile has no gear and no weekly report figures (for example, the export's weekly report file holds only settings)
- **THEN** the Gear and Weekly Reports tabs are still shown, and each shows a plain empty state

### Requirement: Imported workouts builder loader and training plan hook (`DI-Connect-Fitness`)

The app SHALL parse `*_workout.json` (`workoutList`) into `imported_workouts` and `*_trainingPlan.json` into `imported_training_plans`. The **Workouts** page SHALL list imported workouts and let the owner load one into the workout builder for editing and ADR-011 watch transfer, warning plainly when unsupported steps convert to open steps or exceed 20 steps. `vault-core` and IPC SHALL expose read-only `list_imported_training_plans` as an integration hook for `add-training-calendar`.

#### Scenario: Load an imported Garmin Connect workout into the Workouts builder

- **WHEN** a profile imports `*_workout.json` containing a structured interval workout and the owner clicks "Load into builder" on the **Workouts** page
- **THEN** the workout name, sport and mapped blocks populate the existing builder ready for editing and watch transfer via `GARMIN/NEWFILES`

#### Scenario: Show the first five imported workouts, then all

- **WHEN** a profile has more than five imported workouts
- **THEN** the **Workouts** page shows the first five, a "Show" picker offers 5, 10, 20, 50 rows or All, a "Show all" button lists every one, and "Show fewer" returns to five

#### Scenario: Delete imported workouts the owner no longer uses

- **WHEN** the owner clicks "Delete" on one imported workout, or ticks several (or "Select all") and clicks "Delete selected", then confirms
- **THEN** those workouts leave the list and stay gone after a database rebuild or a second import of the same export, while the archived `*_workout.json` is not changed ([ADR-021](../../../docs/adr/021-hide-deleted-imported-workouts.md))

#### Scenario: Query imported training plans through the calendar integration hook

- **WHEN** a profile imports `*_trainingPlan.json` and a caller invokes `list_imported_training_plans`
- **THEN** the query returns the profile's sanitised training plans and dated session metadata isolated to that profile with no account identifiers

### Requirement: Read-only MCP access for JSON-derived tables

The MCP SQL allowlist authorizer (`crates/vault-core/src/db/authorizer.rs`) SHALL allow `SELECT` reads on all 10 new zero-GPS tables at both `stats` and `stats_routes` access levels, refuse all access when profile access is `off`, and keep `files` denied. The MCP server SHALL expose read-only `get_sleep_summary` and `get_training_fitness` tools under the same per-profile access rules.

#### Scenario: Agent queries sleep and VO2 Max at stats level but is refused at off

- **WHEN** Profile A has `agent_access = stats` and Profile B has `agent_access = off`
- **THEN** `run_sql`, `get_sleep_summary` and `get_training_fitness` return Profile A's sleep, VO2 Max, hydration and gear data without GPS positions, refuse `SELECT * FROM files`, and refuse all requests for Profile B

### Requirement: Progressive Settings banner update

As each JSON family ships, `GarminConnectImportSection.tsx` SHALL remove that folder from the "Not used yet (JSON-only export files)" list. Once all four families are implemented, the banner SHALL reflect that Garmin Connect activities, monitoring FIT files and all four JSON families import automatically while non-allowlisted account files are skipped.

#### Scenario: Settings banner reflects supported JSON families

- **WHEN** all four JSON import phases are complete and the owner opens Settings > Garmin Connect
- **THEN** none of `DI-Connect-Wellness/`, `DI-Connect-Metrics/`, `DI-Connect-Aggregator/` or `DI-Connect-Fitness/` appear under "Not used yet"

### Requirement: VO2 Max rating and load tunnel explanations

When the open profile has a sex and birth year, the Training & Fitness VO2 Max tile SHALL show a rating (Superior, Excellent, Good, Fair or Poor) from Garmin's VO2 Max standard ratings table for that sex and the age in the reading's year, with an info control showing that table row, and a rating card with a gauge in the five rating colours, the value, the rating and the percentile range. The Weekly Load vs Tunnel tile SHALL show an info control explaining Below, In and Above tunnel.

#### Scenario: VO2 Max rating from sex and age

- **WHEN** the profile's sex is female, its birth year is 1990, and the latest VO2 Max is 43.0 recorded in 2025
- **THEN** the VO2 Max tile shows an Excellent badge, and its info control lists the women 30–39 ranges (Superior 47.4 and up, Excellent 42.4–47.4, Good 37.8–42.4, Fair 34.4–37.8, Poor below 34.4)

#### Scenario: No rating without sex and birth year

- **WHEN** the profile has no sex or no birth year
- **THEN** the VO2 Max tile shows no rating badge, and its info control says to set sex and birth year in Settings

#### Scenario: Load tunnel explained

- **WHEN** the Weekly Load vs Tunnel tile shows a zone badge
- **THEN** an info control next to it explains weekly load, the optimal tunnel and what Below, In and Above tunnel mean

### Requirement: Profile sex and birth year

Each profile SHALL store an optional sex (female or male) and an optional birth year between 1900 and the current year, both unset by default, editable in Settings under User profile. Older `profiles.json` files SHALL load with both unset. MCP tools SHALL NOT return them.

#### Scenario: Set and clear in Settings

- **WHEN** the owner sets sex and birth year for a profile, then clears them
- **THEN** each change is saved to `profiles.json` for that profile only, and other profiles are unchanged

#### Scenario: Birth year out of range

- **WHEN** the owner enters a birth year before 1900 or after the current year
- **THEN** the app refuses it with a message giving the allowed range, and the stored value is unchanged

### Requirement: Tiles show only the chosen period

The Training & Fitness headline tiles SHALL show the newest reading inside the chosen dates, and SHALL show a dash and "No reading in this period" when the period has none.

#### Scenario: Period after the last reading

- **WHEN** the owner steps to four weeks that end after the last VO2 Max reading
- **THEN** the VO2 Max tile shows a dash and "No reading in this period", and no rating card shows

#### Scenario: Period with readings

- **WHEN** the chosen period holds VO2 Max readings
- **THEN** the tile shows the newest of them with its date
