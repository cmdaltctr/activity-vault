# ADR-017: Schema v3 and archived Garmin Connect JSON files

- **Date:** 2026-12-11
- **Status:** Accepted
- **Deciders:** Project owner

## Context

A Garmin Connect data export holds every original `.FIT` file, and Activity Vault already imports them (activities and 24/7 monitoring, [ADR-014](./014-schema-v2-detailed-metrics-and-monitoring-fit.md)). Some useful records exist only as JSON files in the export, under `DI_CONNECT/`:

- `DI-Connect-Wellness`: sleep nights and abnormal heart-rate alerts.
- `DI-Connect-Metrics`: VO2 Max, Max MET and fitness age, training status and load.
- `DI-Connect-Aggregator`: hydration logs.
- `DI-Connect-Fitness`: gear, saved workouts, training plans and weekly training reports.

The same export also holds account, social and profile JSON files. Many file names start with the owner's email address or a numeric account ID.

[ADR-004](./004-per-profile-database-and-hash-archive.md) says original files are the source of truth and every database can be rebuilt from the archive. So the JSON files must be archived too, not just parsed.

## Decision

Archive the supported JSON files unchanged next to `.FIT` files, parse them in Rust, and raise the schema to version 3 (`SCHEMA_VERSION = 3`, `PRAGMA user_version = 3`).

- **One archive, two kinds.** `ArchiveKind` (`Fit`, `Json`) gives the file extension. A JSON file is stored as `archive/<sha[0..2]>/<sha>.json` through the same `.tmp`, fsync, SHA-256 check and rename steps as a `.fit` file. iCloud Drive sync ([ADR-016](./016-default-enabled-auto-icloud-sync.md)) verifies and copies both kinds, and a pulled `.json` file flags the profile for a rebuild. The same enum tags scan candidates, import files and rebuild files, so there is one file-kind type, not three.
- **Allowlist only.** The scanner keeps a `.json` file only when its name matches one of 10 patterns (case-insensitive): `*_sleepData.json`, `*_AbnormalHrEvents.json`, `ActivityVo2Max_*.json`, `MetricsMaxMetData_*.json`, `TrainingHistory_*.json`, `HydrationLogFile_*.json`, `*_gear.json`, `*_workout.json`, `*_trainingPlan.json` and `*_weekly_training_report.json`. Any other `.json` file is never extracted from a zip, hashed, archived or recorded. All zip safety limits apply to JSON entries.
- **Clean names.** `sanitise_json_source_name` strips an email or numeric account prefix before a name reaches `files.source_name`, the UI or a log. For example, `<email>_0_sleepData.json` becomes `sleepData.json`.
- **Rust parses JSON.** FIT decoding stays in TypeScript ([ADR-003](./003-garmin-fitsdk-over-fitparser.md)), but JSON needs no SDK. Parsing in Rust keeps large JSON buffers off the IPC bridge and lets import and rebuild share one tested code path. The UI calls one command per JSON file (`import_json_file`, `insert_rebuilt_json`) inside the existing import and rebuild loops ([ADR-010](./010-ui-driven-import-and-rebuild-sessions.md)).
- **Classified by content.** An archived file is named by its hash, so the parser picks the format from the JSON keys alone. Malformed JSON is `damaged`. An empty list or an unknown shape is `not_activity` and is not archived.
- **Typed fields only.** Parsers read named fields into typed records. Account fields (`userProfilePK`, `userProfileId`, `ownerId`, emails, names, profile URLs) are never read, so they can never reach SQLite.
- **Schema v3 tables.** Ten new tables hold no coordinates or place names: `sleep_nights`, `abnormal_hr_events`, `vo2_max_records`, `max_met_metrics`, `training_history`, `hydration_logs`, `gear`, `imported_workouts`, `imported_training_plans` and `weekly_training_reports`. Rows from overlapping export windows merge by a fixed rule (for example the best sleep confirmation wins, then `source_sha256`), so any import or rebuild order gives the same rows.
- **MCP.** The read-only SQL tool may read all ten tables at `stats` and `stats_routes`. `files` stays denied. Two read-only tools, `get_sleep_summary` and `get_training_fitness`, reuse the same `vault-core` queries.

## Consequences

### Positive

- Sleep, abnormal heart rate, VO2 Max, training load, hydration, gear, workouts, training plans and weekly reports survive in the profile and can be rebuilt from the archive at any time.
- Account and social data never enter the app.
- One archive folder and one sync path cover both file kinds.

### Negative

- Existing profiles on schema v2 must run one staged rebuild after updating.
- Garmin can change its JSON field names. Parsers accept the known variants, and a file that no longer matches is recorded as `not_activity`, not lost: it is not archived, so a later version can import it again.

### Neutral

- `RebuildCounts` gains `jsonStored`. `RebuildStart` gains `fileKinds`, and each `ImportFile` gains `kind`.

## Alternatives Considered

| Option                                                | Rejected because                                                                                            |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| **Parse JSON in TypeScript, like FIT**                | Sends every JSON file across IPC twice and splits the merge rules between two languages for no gain.        |
| **A separate `json-archive/` folder**                 | Doubles archive listing, sync and rebuild code. The hash already makes each file name unique.               |
| **Keep the whole JSON payload in SQLite**             | Stores account fields and raises the risk of leaking them through MCP. Typed columns keep only what we use. |
| **Separate enums for scan, import and rebuild kinds** | Three copies of the same two values. One `ArchiveKind` is simpler and cannot drift.                         |
| **Do nothing**                                        | Sleep, training and hydration history stays locked in the export.                                           |

## References

- [Research and approved stack](../research.md)
- [ADR-004: One database and one hash-named archive per profile](./004-per-profile-database-and-hash-archive.md)
- [ADR-010: UI-driven import and rebuild sessions](./010-ui-driven-import-and-rebuild-sessions.md)
- [ADR-014: Schema v2 for detailed activity metrics and monitoring FIT files](./014-schema-v2-detailed-metrics-and-monitoring-fit.md)
- [ADR-016: Default-enabled automatic iCloud Drive sync](./016-default-enabled-auto-icloud-sync.md)
- OpenSpec change `add-garmin-connect-json-import`, design D1 to D5
- [IPC commands](../api/ipc.md)
- [MCP tools](../api/mcp.md)
