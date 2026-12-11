# Design

## Context

See `proposal.md` for motivation and `specs/garmin-connect-json-import/spec.md` for normative requirements. This change extends the existing architecture defined in `AGENTS.md`, ADR-004 (per-profile SQLite database and SHA-256 archive), ADR-008 (read-only stdio MCP server with allowlist authorizer), ADR-010 (UI-driven import and rebuild sessions), ADR-014 (Schema v2 and monitoring FIT files) and ADR-016 (default-enabled automatic iCloud Drive sync).

Current codebase facts verified against `feat/add-garmin-connect-json-import`:

- `crates/vault-core/src/archive/` hardcodes `.fit` in `archive_path`, `write_archive` and `read_archived`.
- `crates/vault-core/src/import/scan.rs` walks folders and extracts nested `.zip` archives up to 3 levels deep, 50,000 entries and 4 GB, keeping `.fit` and `.zip` files only.
- `crates/vault-core/src/import/rebuild.rs` scans `archive/<sha[0..2]>/<sha>.fit`, streams bytes to the UI for FIT decoding, and swaps `activities.rebuild.db` atomically after all files finish.
- `crates/vault-core/src/icloud/sync.rs` syncs `profiles.json`, `archive/<sha[0..2]>/<sha>.fit` and verified watch snapshots to `~/Library/Mobile Documents/com~apple~CloudDocs/Activity Vault/`, never touching SQLite databases.
- `crates/vault-core/src/db/schema.rs` sets `SCHEMA_VERSION = 2` (`PRAGMA user_version`), and `crates/vault-core/src/db/authorizer.rs` maintains a fixed `READABLE_TABLES` list for MCP SQL queries (explicitly denying `files`).
- `src/features/settings/components/GarminConnectImportSection.tsx` lists the four unused JSON folders in `UNSUPPORTED_JSON_ITEMS`.
- `src/features/heart-rate/` and `src/features/steps/` establish the health page pattern (`HealthRange`: `1 Day | 7 Days | 4 Weeks | 1 Year`, date stepping, uPlot charts using `resolveColour` from `src/shared/lib/tokens.ts`, and `useAppearance()` redraws).
- `src/features/transfer/lib/workout.ts` encodes structured `WorkoutInput` (`WorkoutBlock[]`, max 20 FIT steps) for watch transfer through `write_to_newfiles`.

## Goals / Non-Goals

**Goals:**

- Archive original allowlisted Garmin Connect `.json` export files immutably by SHA-256 alongside `.fit` files and sync them cleanly through iCloud Drive.
- Parse, sanitise and deduplicate all 10 JSON file formats across the four Garmin Connect folders deterministically in `vault-core`, so import and database rebuild produce identical rows regardless of file order.
- Enforce strict privacy boundaries: never extract or archive non-allowlisted JSON files, strip email and account prefixes from `source_name`, drop `userProfilePK` and account fields during parsing, store zero GPS coordinates in new tables, and enforce MCP access levels (`off` / `stats` / `stats_routes`).
- Deliver clear, accessible Astryx UI views for Sleep, Abnormal HR alerts, Training & Fitness (VO2 Max, Fitness Age, Training Status, Load Tunnel, Gear, Weekly Reports), Hydration and Imported Workouts.
- Provide a clean read-only integration hook (`list_imported_training_plans`) for `add-training-calendar`.

**Non-Goals:**

- Importing Garmin Connect account, social, privacy or settings JSON files.
- In-place SQLite migrations from Schema v2 to v3.
- Two-way editing or Garmin Connect cloud upload.
- Modifying `training-calendar.json` directly inside this change.

## Decisions

### D1. Unified hash-sharded archive for `.fit` and `.json` (`ArchiveKind`)

Extend `crates/vault-core/src/archive/` with `ArchiveKind { Fit, Json }` (`extension()` returns `"fit"` or `"json"`):

- Archived JSON files live at `profiles/<uuid>/archive/<sha[0..2]>/<sha256>.json`, using the exact same atomic `.tmp`, `sync_all()`, SHA-256 re-read verification and rename pipeline as `.fit` files (`write_archive_kind` / `read_archived_kind`).
- `crates/vault-core/src/icloud/sync.rs` updates `list_archive_files`, `sync_archive_one_way` and `count_remote_items` to handle both `.fit` and `.json` files in two-hex bucket folders, preserving SHA-256 verification and `profiles_needing_rebuild` notifications when `.json` files are pulled from another Mac.
- **Why:** keeping both original file types inside one immutable `archive/` directory preserves ADR-004's single-folder source of truth and ADR-016's zero-config iCloud sync without introducing a second sync path.
- **Alternative rejected:** storing JSON files in a separate `json-archive/` folder (doubles archive traversal, sync logic and rebuild checks for no benefit).

### D2. Allowlisted JSON scanning and `source_name` sanitisation

Update `crates/vault-core/src/import/scan.rs` to recognise `.json` files alongside `.fit` and `.zip`, strictly gated by a case-insensitive filename allowlist matching the 10 supported Garmin Connect export patterns:

| Family     | Folder (informational)  | Allowed basename patterns (case-insensitive)                                            |
| ---------- | ----------------------- | --------------------------------------------------------------------------------------- |
| Wellness   | `DI-Connect-Wellness`   | `*_sleepData.json`, `*_AbnormalHrEvents.json`                                           |
| Metrics    | `DI-Connect-Metrics`    | `ActivityVo2Max_*.json`, `MetricsMaxMetData_*.json`, `TrainingHistory_*.json`           |
| Aggregator | `DI-Connect-Aggregator` | `HydrationLogFile_*.json`                                                               |
| Fitness    | `DI-Connect-Fitness`    | `*_gear.json`, `*_workout.json`, `*_trainingPlan.json`, `*_weekly_training_report.json` |

- Any `.json` entry outside this allowlist (including `DI-Connect-User/*` profile/account files or unrelated local JSON files) is ignored during folder walk and never extracted from `.zip` archives.
- All existing zip safety limits (`MAX_ZIP_DEPTH = 3`, `MAX_ZIP_ENTRIES = 50_000`, `MAX_EXTRACT_BYTES = 4 GB`, `safe_relative_name`, symlink rejection, AppleDouble skipping) apply identically to `.json` entries.
- Add `CandidateKind { Fit, Json }` to `Candidate` and `ImportFileKind { Fit, Json }` to `ImportFile`.
- **Privacy sanitisation of `source_name`:** Garmin Connect names many files `<email>_0_sleepData.json`, `<id>_gear.json` or `<email>_workout.json`. Before placing a JSON candidate's name into `Candidate.source_name`, `files.source_name`, `ImportFile.name` or failure reports, pass it through `sanitise_json_source_name(raw_name)`:
  - Strip any prefix containing `@` up to the matched canonical suffix (for example `<email>_0_sleepData.json` becomes `sleepData.json`, `<email>_workout.json` becomes `workout.json`).
  - Strip leading numeric account/user prefixes (digits followed by `_`) before known suffixes (for example `<digits>_gear.json` becomes `gear.json`).
  - Preserve non-identifying date-window tokens on prefix-matched files (for example `ActivityVo2Max_2025-01-01_2025-04-01.json` stays as is after confirming it contains no `@`).
- **Why:** prevents email addresses and Garmin account IDs from ever reaching SQLite (`files.source_name`), UI error banners or diagnostic logs, while still showing clear filenames in import summaries.

### D3. Rust-side JSON parsing and content-based classification (`vault-core`)

Parse and normalise all 10 Garmin Connect JSON formats in Rust under `crates/vault-core/src/import/garmin_json/` using `serde_json` (already in `Cargo.lock`):

- **Why Rust instead of TypeScript:** unlike FIT files (which require `@garmin/fitsdk` in JS per ADR-003), JSON needs no external JS SDK. Parsing in Rust avoids shipping multi-megabyte JSON buffers across Tauri IPC twice, lets `ImportSession` and `RebuildSession` share one pure Rust implementation, and makes the full archive, parse, deduplicate and rebuild pipeline directly testable with `cargo test` and `cargo mutants`.
- **Content-based schema classification for deterministic rebuild:** archived files are named `<sha256>.json` without original filenames. `classify_and_parse(bytes: &[u8])` inspects the parsed `serde_json::Value` structure to route each file unambiguously to one of the 10 parsers:
  1. `SleepData`: array of objects containing `sleepStartTimestampGMT` or `deepSleepSeconds` / `sleepWindowConfirmationType`.
  2. `AbnormalHrEvents`: array of objects containing `abnormalHrEventGMT` and `abnormalHrValue`.
  3. `ActivityVo2Max`: array of objects containing `vo2MaxValue` and (`timestampGmt` or `activityId`) without `maxMet` or `fitnessAge`.
  4. `MetricsMaxMetData`: array of objects containing `maxMet` or `fitnessAge`.
  5. `TrainingHistory`: array of objects containing `trainingStatus` or `weeklyTrainingLoadSum` or `loadTunnelMin`.
  6. `HydrationLog`: array of objects containing `valueInML` or `estimatedSweatLossInML` or `hydrationSource`.
  7. `Gear`: array or object holding `gear` list items with `gearPk`, `gearTypeName` or `gearMakeName`.
  8. `Workout`: object or array containing `workoutList` (or array of items with `workoutName` and `workoutSegments`).
  9. `TrainingPlan`: object or array containing `trainingPlanList` or items with `trainingPlanId` / `planName`.
  10. `WeeklyTrainingReport`: object or array containing `weeklyTrainingReportExport` (or weekly report objects with `weekStartDate`).
  - Empty arrays `[]` from an allowlisted Garmin Connect export are valid no-ops: recorded as `not_activity` (or skipped cleanly without failing the import) and not archived.
  - Malformed JSON or unreadable files are recorded as `damaged` without stopping the import or rebuild.
  - Unknown JSON structures (for example an archived file that does not match any supported schema) are recorded as `not_activity`.
- **UI-driven session loop (ADR-010):**
  - During import: `ImportSession::import_json(conn, archive_dir, index)` reads and hashes the waiting JSON file, verifies its SHA-256 matches the scan hash, classifies and parses it, writes and verifies `archive/<sha[0..2]>/<sha>.json`, and upserts all parsed rows plus the `files` row inside one SQLite transaction. The UI calls `import_json_file(sessionId, index)` for `file.kind === 'json'` inside the existing `runImport` progress and cancellation loop.
  - During rebuild: `RebuildStart` includes `fileKinds: Vec<ArchiveKind>`. For `Fit` entries the UI runs the existing `readRebuildFile` + FIT decode loop; for `Json` entries the UI calls `insertRebuiltJson(sessionId, index)`, which reads and verifies `archive/<sha[0..2]>/<sha>.json`, runs the exact same `classify_and_parse` + transactional upsert into `activities.rebuild.db`, and increments `RebuildCounts.json_stored`. On `ArchiveDamaged`, the UI records the file as `damaged` and continues, matching FIT behaviour.

### D4. Schema v3 tables and deterministic deduplication (ADR-017)

Bump `SCHEMA_VERSION` from `2` to `3` in `crates/vault-core/src/db/schema.rs` and document the decision in `docs/adr/017-schema-v3-garmin-connect-json-archive.md`. Existing v2 databases trigger `Error::SchemaMismatch`, opening the existing `SchemaMismatchDialog` so the user runs one staged rebuild from `archive/`.

All 10 new tables hold **zero GPS coordinates or place names** and use `WITHOUT ROWID` where natural primary keys apply:

1. **`sleep_nights`** (`PRIMARY KEY (calendar_date)`):
   - Columns: `calendar_date` (`YYYY-MM-DD`), `sleep_start_utc`, `sleep_end_utc`, `deep_sleep_s`, `light_sleep_s`, `rem_sleep_s` (nullable), `awake_sleep_s`, `unmeasurable_s`, `confirmation_type`, `retro` (`0 | 1`), `source_sha256` (`REFERENCES files(sha256) ON DELETE SET NULL`).
   - Deterministic merge on conflict (`calendar_date`): prefer higher confirmation rank (`ENHANCED_CONFIRMED_FINAL` / `CONFIRMED` > `AUTO_CONFIRMED` > `UNCONFIRMED` > `OFF_WRIST` / other), then non-retro over retro, then greater measured sleep seconds (`deep + light + COALESCE(rem, 0)`), then lexicographically greater `source_sha256`. This guarantees identical rows regardless of import or rebuild order.
2. **`abnormal_hr_events`** (`PRIMARY KEY (event_utc, hr_value)`):
   - Columns: `calendar_date`, `event_utc`, `hr_value` (20..250), `threshold_value` (nullable 20..250), `device_serial` (nullable u32), `source_sha256`. Index on `(calendar_date)`.
   - Conflict merge: keep the whole row that ranks highest by (has `threshold_value`, has `device_serial`, greater `source_sha256`). Ranking whole rows (not filling fields one by one) keeps the result the same for any import order across three or more overlapping files.
3. **`vo2_max_records`** (`PRIMARY KEY (calendar_date, sport, timestamp_utc)`):
   - Columns: `calendar_date`, `timestamp_utc`, `sport` (normalised lowercase), `sub_sport`, `vo2_max` (`REAL > 0`), `garmin_activity_id` (nullable integer), `source_sha256`. Index on `(sport, calendar_date)`.
   - Conflict merge: deterministic upsert preferring non-null `sub_sport` / `garmin_activity_id` and lexicographically greater `source_sha256`.
4. **`max_met_metrics`** (`PRIMARY KEY (calendar_date, sport)`):
   - Columns: `calendar_date`, `sport`, `vo2_max` (nullable), `max_met` (nullable), `max_met_category`, `fitness_age` (nullable), `fitness_age_description`, `calibrated` (`0 | 1`), `source_sha256`.
   - Conflict merge: prefer `calibrated = 1`, then more populated fields, then lexicographically greater `source_sha256`.
5. **`training_history`** (`PRIMARY KEY (calendar_date, sport, timestamp_utc)`):
   - Columns: `calendar_date`, `sport`, `timestamp_utc` (default `0` when export omits timestamp), `sub_sport`, `training_status`, `fitness_level_trend`, `load_level_trend`, `weekly_load_sum`, `load_tunnel_min`, `load_tunnel_max`, `source_sha256`. Index on `(sport, calendar_date)`.
   - Conflict merge: prefer row with populated `weekly_load_sum` and `training_status`, tie-breaking by `source_sha256`.
6. **`hydration_logs`** (`PRIMARY KEY (calendar_date, timestamp_local, hydration_source, garmin_activity_id)`):
   - Columns: `calendar_date`, `timestamp_local` (default `''`), `hydration_source` (default `''`), `garmin_activity_id` (default `0`), `value_ml` (signed `REAL`, allowing negative cup-undo entries), `estimated_sweat_loss_ml` (`>= 0`), `measured_sweat_loss_ml` (`>= 0`), `capped` (`0 | 1`), `source_sha256`. Index on `(calendar_date)`.
   - Daily summary queries group by `calendar_date` and sum `value_ml`, `estimated_sweat_loss_ml` and `measured_sweat_loss_ml` (clamping daily net intake at `0` for chart display when negative adjustments appear without a matching intake).
7. **`gear`** (`PRIMARY KEY (gear_key)`):
   - Columns: `gear_key` (UUID if present, else numeric `gearPk`, else deterministic hash of `(gear_type, display_name, date_begin)`), `display_name`, `make_name`, `model_name`, `gear_type`, `status`, `date_begin`, `date_end`, `max_distance_m`, `reported_distance_m`, `reported_activities`, `source_sha256`.
   - Conflict merge: prefer record with `date_end` or higher `reported_distance_m` / `reported_activities`, tie-breaking by `source_sha256`.
8. **`imported_workouts`** (`PRIMARY KEY (workout_key)`):
   - Columns: `workout_key` (numeric `workoutId` if present, else deterministic hash of canonical `(name, sport, steps_json)`), `name`, `sport`, `description`, `estimated_duration_s`, `estimated_distance_m`, `updated_date`, `steps_json` (sanitised step tree with all owner/author/profile fields stripped), `source_sha256`.
   - Conflict merge: prefer newer `updated_date`, tie-breaking by `source_sha256`.
9. **`imported_training_plans`** (`PRIMARY KEY (plan_key)`):
   - Columns: `plan_key`, `name`, `plan_type`, `sport`, `start_date`, `end_date`, `status`, `sessions_json` (sanitised array of `{ date, title, sport, workoutKey }`), `source_sha256`.
10. **`weekly_training_reports`** (`PRIMARY KEY (week_start_date)`):
    - Columns: `week_start_date` (`YYYY-MM-DD`), `week_end_date`, `activity_count`, `distance_m`, `duration_s`, `calories`, `summary_json` (sanitised numeric summary fields only), `source_sha256`.

Strict privacy filter during parsing: every Rust serde input struct omits `userProfilePK`, `userProfileId`, `ownerId`, `email`, `fullName` and profile URLs (`#[serde(default)]` ignores unknown fields). For semi-structured JSON payloads (`steps_json`, `sessions_json`, `summary_json`), Rust constructs fresh typed structs containing only allowlisted workout/plan/metric fields before serialising to JSON, so unknown account keys can never leak into SQLite.

### D5. Queries, Tauri IPC and Read-Only MCP Exposure

Add modular read queries in `crates/vault-core/src/queries/`:

- `sleep.rs`: `get_sleep_summary(conn, range: HealthRange, end_date)` returning `SleepSummary` (`startDate`, `endDate`, averages for total/deep/light/rem/awake sleep in seconds, and daily/weekly `SleepPoint` series). Grouping uses pure `calendar_date` civil-day arithmetic from `period.rs`, completely independent of the Mac's `TZ`.
- `health.rs`: extend `HeartRateSummary` (or add `list_abnormal_hr_events(conn, start_date, end_date)`) so `HeartRatePage` fetches abnormal HR events for the active range with zero impact when the table is empty.
- `training_fitness.rs`: `get_training_fitness_summary(conn, sport: Option<&str>, range)` returning available sports, latest VO2 Max, latest Fitness Age, current Training Status, VO2 Max points, weekly load and tunnel points (`load_tunnel_min`, `load_tunnel_max`, `weekly_load_sum`), and `list_weekly_training_reports(conn)`.
- `hydration.rs`: `get_hydration_summary(conn, range: HealthRange, end_date)` returning daily aggregated intake, estimated sweat loss, measured sweat loss and range averages.
- `fitness_library.rs`: `list_gear(conn)`, `list_imported_workouts(conn)` and `list_imported_training_plans(conn)` (integration hook for `add-training-calendar`).

Expose thin Tauri commands in `src-tauri/src/commands/`, generate `ts-rs` bindings via `npm run gen:types`, and wrap them in typed `src/ipc/` modules.

For MCP (`--mcp`):

- Add all 10 new tables to `READABLE_TABLES` in `crates/vault-core/src/db/authorizer.rs`. Keep `files` denied.
- Update `SQL_DESCRIPTION` in `src-tauri/src/mcp/tools.rs` to document every new table and column.
- Add two thin read-only MCP tools in `src-tauri/src/mcp/tools.rs` (`get_sleep_summary` and `get_training_fitness`), each verifying `agent_access` (`stats` or `stats_routes`; refused at `off`) and delegating directly to `vault-core::queries` through `AgentVault`.

### D6. Astryx UI Views and Progressive Settings Banner Updates

Follow `AGENTS.md` section 10 strictly (Astryx components and tokens only; uPlot mount element exception with `resolveColour` and `useAppearance()` redraws; tabular numbers; `DASH` for missing values; no raw `<div>`, hex or px):

- **Sidebar (`src/app/views.ts`, `AppHeader.tsx`, `ProfileShell.tsx`):** add `Sleep` (next to `Heart Rate` and `Steps`) and `Training & Fitness` (next to `Personal Records` / `Activities`).
- **Sleep page (`src/features/sleep/`):**
  - Header controls identical to `HeartRateControls` (`1 Day | 7 Days | 4 Weeks | 1 Year`, `<`, `Today`, `>`).
  - Stacked sleep-stage duration uPlot chart (Deep, Light, REM when present, Awake) rendered with distinct Astryx categorical palette tokens.
  - Summary tiles for Avg Sleep (`h:mm`), Deep, Light, REM (`DASH` when absent) and Awake. In `1 Day` mode, display the night's sleep window times and confirmation status badge.
- **Heart Rate page (`src/features/heart-rate/`):**
  - Plot subtle abnormal HR event markers on the existing uPlot chart when events fall inside the active range, and render an "Abnormal Heart Rate Events" card below the summary tiles only when events exist for that range.
- **Training & Fitness page (`src/features/training-fitness/`):**
  - Tabbed layout (`Overview & Load`, `Gear`, `Weekly Reports`) so the sidebar stays compact. All three tabs are always shown, even with no data, so the page layout does not change between profiles (owner decision, 2026-12-11); an empty tab shows a plain empty state. Tabs use the shared `PillTabs` component.
  - `Overview & Load`: sport selector, range selector, metric tiles (VO2 Max, Fitness Age, Training Status, Weekly Load vs Tunnel), VO2 Max trend uPlot chart, and Weekly Training Load vs Optimal Load Tunnel shaded band uPlot chart plus status history list.
  - `Gear`: active/retired filter, gear cards/table showing name, make/model, type badge, status badge, start/end dates and distance progress toward `max_distance_m` when set.
  - `Weekly Reports`: chronological table of imported weekly training reports (week range, activities, distance, duration, calories).
- **Hydration card on Overview (`src/features/hydration/` mounted in `TotalsPage.tsx`):**
  - Shown when the profile has hydration data: range toggle (`7 Days | 4 Weeks | 1 Year`), average daily intake and sweat-loss summary tiles, and a compact uPlot bar/line chart comparing daily intake (mL/L) against sweat loss.
- **Imported Workouts on `WorkoutsPage.tsx` (`src/features/transfer/`):**
  - Show an "Imported from Garmin Connect" section when `imported_workouts` is non-empty.
  - Pure TypeScript converter (`src/features/transfer/lib/garmin-workout.ts`) maps sanitised `steps_json` into `WorkoutInput` (`WorkoutBlock[]`), truncating or warning cleanly when steps exceed `MAX_WORKOUT_STEPS` (20) or contain unsupported target/duration types (falling back to open duration/target with a plain-English notice). Clicking **Load into builder** populates the builder so the user can edit and send to a watch via existing ADR-011 transfer.
- **Settings > Garmin Connect info banner (`GarminConnectImportSection.tsx`):**
  - Remove each JSON folder from `UNSUPPORTED_JSON_ITEMS` in the same task phase that delivers its import and UI. Once all four phases land, replace the "Not used yet" list with a concise confirmation that activities, 24/7 monitoring and all four Garmin Connect JSON families import automatically while account and social JSON files are skipped for privacy.

## Risks / Trade-offs

- [Garmin Connect JSON field names and wrapper shapes vary across export years and watch generations] -> Support both top-level arrays and known Garmin wrapper objects (for example `[{ "gear": [...] }]`, `{ "workoutList": [...] }`, `{ "weeklyTrainingReportExport": [...] }`), accept both ISO-8601 GMT strings and epoch millisecond integers for timestamps, treat optional fields (`remSleepSeconds`, `measuredSweatLossInML`, `fitnessAge`) as nullable, and cover variants with synthetic fixtures.
- [Overlapping Garmin Connect export windows contain duplicate records with slightly different confirmation levels or updated totals] -> Use deterministic conflict resolution rules tied to confirmation rank, completeness and `source_sha256` tie-breakers rather than insertion order, verified by order-independence tests and rebuild-equivalence tests.
- [Garmin Connect filenames embed the owner's email address or numeric account ID] -> Apply strict allowlist scanning plus `sanitise_json_source_name` before storing `files.source_name` or sending names to the UI, and verify with unit tests that emails and `userProfilePK` never appear in SQLite, IPC payloads, MCP outputs or logs.
- [Schema v3 requires existing v2 profiles to run one staged rebuild] -> Follows ADR-004 and ADR-014; `SchemaMismatchDialog` already handles this cleanly, and existing archived `.fit` files rebuild without data loss.
- [Complex Garmin Connect workout step types (for example cadence/power targets or nested repeat groups) exceed the watch builder's current `WorkoutBlock` model] -> Preserve full sanitised `steps_json` in SQLite and map unsupported targets/durations to `open` with a visible plain-English notice when loading into `WorkoutsPage`, keeping watch FIT encoding safe and valid.
- [Syncing `.json` archives via iCloud Drive increases synced file count slightly] -> Garmin Connect JSON files are small text files (typically a few kilobytes to a few hundred kilobytes), deduplicated by SHA-256 and verified identically to `.fit` files.
