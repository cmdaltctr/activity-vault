# Proposal

## Why

Activity Vault already imports all original `.FIT` files from Garmin Connect data exports (activities plus 24/7 `monitoringB` Heart Rate and Steps). Several high-value Garmin Connect health, training and library records exist only as JSON files inside the export archive. Settings currently displays an information banner listing four unused JSON folders under `DI_CONNECT/`.

Owners who export their Garmin Connect history want a complete, offline, local-first record of their sleep stages, abnormal heart-rate alerts, VO2 Max, fitness age, training status, training load tunnel, daily hydration, gear, saved workouts, training plans and weekly reports. Storing these files in the immutable profile archive lets every profile keep a permanent copy synced via iCloud Drive (ADR-016) and rebuild its SQLite database deterministically at any time.

## What Changes

- **Immutable `.json` archiving and iCloud Drive sync (Schema v3, ADR-017):** extend the per-profile hash-sharded archive (`profiles/<uuid>/archive/<sha[0..2]>/`) to store allowlisted Garmin Connect `.json` export files unchanged alongside `.fit` files. Extend iCloud Drive two-way sync (`crates/vault-core/src/icloud/sync.rs`) and staged database rebuild (`crates/vault-core/src/import/rebuild.rs`) to verify, sync and replay both `.fit` and `.json` files.
- **Allowlisted scanning, privacy sanitisation and Rust parsing (`vault-core`):** update folder and `.zip` scanning (`crates/vault-core/src/import/scan.rs`) to collect only the 10 allowlisted Garmin Connect JSON file patterns while ignoring account and profile JSON files. Strip email and account-ID prefixes from `source_name` before storing in `files` or returning names to the UI. Parse all 10 JSON schemas in `vault-core` using `serde_json` with content-based classification so rebuild works without original filenames. Drop `userProfilePK`, emails, paths and account identifiers during parsing.
- **Schema v3 (`PRAGMA user_version = 3`):** add 10 zero-GPS tables to `crates/vault-core/src/db/schema.sql`: `sleep_nights`, `abnormal_hr_events`, `vo2_max_records`, `max_met_metrics`, `training_history`, `hydration_logs`, `gear`, `imported_workouts`, `imported_training_plans` and `weekly_training_reports`. Existing v2 profiles trigger the existing Schema Mismatch rebuild dialog seamlessly.
- **Sleep and Abnormal HR (`DI_CONNECT/DI-Connect-Wellness/`):** import `*_sleepData.json` and `*_AbnormalHrEvents.json`. Add a **Sleep** sidebar page matching Heart Rate and Steps (`1 Day | 7 Days | 4 Weeks | 1 Year`, stacked sleep-stage duration uPlot chart, average duration and stage breakdown). Add subtle abnormal heart-rate markers and an alerts section to the existing **Heart Rate** page.
- **VO2 Max and Training Status/Load (`DI_CONNECT/DI-Connect-Metrics/`):** import `ActivityVo2Max_*.json`, `MetricsMaxMetData_*.json` and `TrainingHistory_*.json`. Add a **Training & Fitness** sidebar page showing VO2 Max trends, Fitness Age, Training Status and weekly training load plotted against the optimal load tunnel.
- **Hydration (`DI_CONNECT/DI-Connect-Aggregator/`):** import `HydrationLogFile_*.json`. Add a daily hydration intake and sweat-loss summary and trend card on **Overview**.
- **Fitness Library and Gear (`DI_CONNECT/DI-Connect-Fitness/`):** import `*_gear.json`, `*_workout.json`, `*_trainingPlan.json` and `*_weekly_training_report.json`. Display Gear and Weekly Training Reports in tabs on **Training & Fitness**. List imported workouts on the existing **Workouts** page with a "Load into builder" action feeding the existing ADR-011 send-to-watch flow. Expose a read query for imported training plans as a clean integration hook for `add-training-calendar`.
- **Read-only MCP exposure:** add all 10 new zero-GPS tables to `READABLE_TABLES` in `crates/vault-core/src/db/authorizer.rs` so `run_sql` reads them at `stats` and `stats_routes` (and blocks them at `off`). Add thin read-only MCP tools (`get_sleep_summary`, `get_training_fitness`) that reuse `vault-core` queries.
- **Settings info banner updates:** remove each JSON folder from the "Not used yet" list in `GarminConnectImportSection.tsx` as its phase ships.

**Out of scope for this change:**

- Account, social, contacts, badges, billing or profile JSON files under `DI-Connect-User/` or other non-allowlisted folders.
- Live Garmin Connect API sync, login or scraping.
- Editing imported sleep, VO2 Max, hydration, gear or weekly report records inside the app.
- Writing imported training plans directly to `training-calendar.json` (handled by `add-training-calendar` consuming the read hook provided here).
- In-place SQLite migrations from v2 to v3 (follows ADR-004 rebuild-from-archive rule).

## Capabilities

### New Capabilities

- `garmin-connect-json-import`: archive, verify, parse, deduplicate, rebuild, query, expose over read-only MCP and display Garmin Connect JSON-only export files across Wellness (Sleep and Abnormal HR), Metrics (VO2 Max, Max MET, Fitness Age and Training Status/Load), Aggregator (Hydration) and Fitness (Gear, Workouts, Training Plans and Weekly Training Reports).

### Modified Capabilities

None. Existing capabilities (`activity-import`, `agent-access`, `activity-totals`, `watch-transfer`) keep their existing guarantees and are extended cleanly by Schema v3 and the new archive file kind.

## Impact

- **New ADR:** `docs/adr/017-schema-v3-garmin-connect-json-archive.md` (recorded in `docs/adr/README.md`).
- **Rust (`vault-core`):**
  - `crates/vault-core/src/archive/`: add `ArchiveKind` (`Fit`, `Json`) for `<sha[0..2]>/<sha>.json` atomic write, read and listing.
  - `crates/vault-core/src/icloud/sync.rs`: include `.json` archive files in checksum-verified two-way iCloud sync and remote counts.
  - `crates/vault-core/src/db/schema.rs`, `schema.sql`, `authorizer.rs`: bump `SCHEMA_VERSION` to `3`, add 10 zero-GPS tables and allowlist them for MCP read-only queries.
  - `crates/vault-core/src/import/`: allowlisted JSON candidate scanning, `source_name` sanitisation, `garmin_json/` content-based parsers and transactional upserts, plus `ImportSession` and `RebuildSession` JSON handling (`RebuildCounts.json_stored`).
  - `crates/vault-core/src/queries/`: new query modules for sleep, abnormal HR, training and fitness (VO2 Max, Max MET, training history, weekly reports), hydration, gear, imported workouts and imported training plans, plus `queries/agent/` wrappers.
- **Tauri and MCP (`src-tauri`):** thin IPC commands for JSON import/rebuild steps and the new read queries; `ts-rs` bindings regenerated in `src/ipc/bindings/`; updated `run_sql` schema description and two new read-only MCP tools (`get_sleep_summary`, `get_training_fitness`).
- **Front end (`src/`):**
  - `src/app/` (`views.ts`, `AppHeader.tsx`, `ProfileShell.tsx`): add `Sleep` and `Training & Fitness` sidebar destinations.
  - `src/features/sleep/`, `src/features/training-fitness/`, `src/features/hydration/`: new Astryx views and uPlot charts using theme tokens.
  - `src/features/heart-rate/`: abnormal HR chart markers and alerts card.
  - `src/features/totals/`: daily hydration summary and trend card.
  - `src/features/transfer/`: imported Garmin Connect workouts section and builder loader on `WorkoutsPage.tsx`.
  - `src/features/import/` and `src/features/settings/`: JSON step dispatch in `run-import.ts` and `run-rebuild.ts`, plus progressive updates to `GarminConnectImportSection.tsx` and `RebuildStatus.tsx`.
- **Dependencies:** zero new crates or npm packages required (`serde_json`, `rusqlite`, `uplot` and Astryx are already installed).
- **Documentation:** update `docs/api/ipc.md`, `docs/api/mcp.md`, `docs/api/integrations.md` and `docs/research.md`.
- **Privacy:** no real export files in Git; synthetic JSON fixtures only in `fixtures/json/`; strict sanitisation verified by unit tests and `scripts/check-privacy.mjs`.
