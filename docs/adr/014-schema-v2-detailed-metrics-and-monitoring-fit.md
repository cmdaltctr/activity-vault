# ADR-014: Schema v2 for detailed activity metrics, best efforts and monitoring FIT files

- **Date:** 2026-12-07
- **Status:** Accepted
- **Deciders:** Project owner

## Context

Schema v1 ([ADR-004](./004-per-profile-database-and-hash-archive.md)) stored core activity totals, basic lap summaries and compressed time-series streams. Four new capabilities need data that schema v1 does not keep:

1. **Detailed activity metrics:** timer time, minimum and maximum altitude, cadence, steps, power, aerobic and anaerobic training effect, lap grade-adjusted pace (GAP), lap power, lap cadence, and five-zone heart-rate breakdown.
2. **Personal records:** fastest continuous efforts across canonical distances for running, cycling and pool swimming, plus longest sessions, biggest climbs and step records across selectable time windows.
3. **All-day heart rate:** daily resting and high heart rate, plus intraday heart-rate samples over 1-day, 7-day, 4-week and 1-year ranges.
4. **All-day steps:** daily step counts, distance and hourly step buckets over 1-day, 7-day, 4-week and 1-year ranges.

Garmin watches store daily wellness metrics as `monitoring_b` and `monitoring_daily` FIT files in `GARMIN/MONITOR` (or `GARMIN/MONITORING`), and Garmin Connect exports include them as `*_WELLNESS.fit`. Previously, watch detection and import scanned only `GARMIN/ACTIVITY`, and the FIT normaliser skipped every non-activity file as `not_activity`.

## Decision

Raise the profile database schema version from `1` to `2` (`SCHEMA_VERSION = 2` in `crates/vault-core/src/db/schema.rs`) and archive monitoring FIT files alongside activity FIT files.

- **Rebuildable Schema v2 (no in-place migrations):** Following [ADR-004](./004-per-profile-database-and-hash-archive.md), existing v1 databases trigger `schema_mismatch` on open so the user rebuilds cleanly from the immutable `.FIT` archive.
  - Extend `activities` with nullable columns: `timer_time`, `min_altitude`, `max_altitude`, `avg_cadence`, `max_cadence`, `steps`, `avg_power`, `max_power`, `aerobic_training_effect`, `anaerobic_training_effect` and `hr_zones_json`.
  - Extend `laps` with nullable columns: `timer_time`, `avg_gap`, `avg_power` and `avg_cadence`.
  - Add `activity_efforts` (cascade-deleted with `activities`) to store per-activity best efforts computed in TypeScript during FIT normalisation.
  - Add `monitoring_days`, `monitoring_hr_samples` and `monitoring_step_buckets` to store daily and intraday wellness metrics without GPS positions.
  - Allow read-only MCP SQL queries (`authorizer.rs`) to read `activity_efforts`, `monitoring_days`, `monitoring_hr_samples` and `monitoring_step_buckets`, as none of them store coordinates or source file names.
- **Monitoring FIT archiving and idempotent merging:** Watch scanning and import inspect both `GARMIN/ACTIVITY` and `GARMIN/MONITOR` (or `GARMIN/MONITORING`, matched case-insensitively). The FIT normaliser decodes `monitoringB`, `monitoringDaily` and `monitoringA` files, reconstructs `timestamp16` rollovers using each file's local-time offset, and returns a `ParsedMonitoring` payload. Rust verifies and archives the original `.FIT` file before merging daily rows (`MAX` for steps, distance and max HR; `MIN` for resting and min HR), intraday HR samples and hourly step buckets inside one transaction. Database rebuild replays archived monitoring files through the same merge logic.
- **Activity fallback for health and step queries:** When a profile has no rows in `monitoring_days` (for example, when only activity FIT files have been imported), heart-rate summaries, step summaries and step personal records fall back to activity-derived metrics (`activities.avg_heart_rate`, `activities.max_heart_rate`, `activities.steps` and foot-sport `activities.distance`) and report `source = "activities_fallback"`.

## Consequences

### Positive

- Every metric, HR zone breakdown, best effort and monitoring day can be rebuilt deterministically from the immutable `.FIT` archive without schema migration code.
- Personal records, heart-rate views and step views work straight away on existing activity-only archives through the fallback path, then upgrade automatically once monitoring files are imported.
- Privacy rules remain intact: none of the new tables or columns store latitude, longitude, route geometry or place names.

### Negative

- Existing profiles on schema v1 must run one staged database rebuild from their archive after updating.
- Watch polling and watch imports now hash monitoring FIT files in `GARMIN/MONITOR` in addition to `GARMIN/ACTIVITY`, slightly increasing first-mount hashing work.

### Neutral

- Rebuilding a database now reports `monitoringStored` alongside `activitiesStored` in `RebuildCounts`.

## Alternatives Considered

| Option                                                           | Rejected because                                                                                                                                                                      |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **In-place `ALTER TABLE` migrations from v1 to v2**              | Would leave existing activities with `NULL` for new metrics, HR zones and best efforts until re-decoded anyway, and adds migration code paths against ADR-004's archive-rebuild rule. |
| **Compute best efforts and HR zones on the fly in Rust queries** | Requires decompressing and scanning every activity's stream blob on every personal-records query, making multi-year queries slow.                                                     |
| **Store monitoring files in a separate database**                | Splits profile state across two SQLite files, breaks atomic rebuild swaps and complicates MCP read-only connections.                                                                  |
| **Do nothing**                                                   | Activity detail stays minimal, and personal records, all-day heart rate and all-day steps cannot be queried.                                                                          |

## References

- [Research and approved stack](../research.md)
- [ADR-003: Decode FIT files with `@garmin/fitsdk`, not `fitparser`](./003-garmin-fitsdk-over-fitparser.md)
- [ADR-004: One database and one hash-named archive per profile](./004-per-profile-database-and-hash-archive.md)
- [ADR-008: Read-only MCP server in a stdio `--mcp` mode](./008-stdio-mcp-mode.md)
- [ADR-010: UI-driven import and rebuild sessions](./010-ui-driven-import-and-rebuild-sessions.md)
- [IPC commands](../api/ipc.md)
- [MCP tools](../api/mcp.md)
