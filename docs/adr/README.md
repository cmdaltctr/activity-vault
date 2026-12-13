# Architecture Decision Records (ADRs)

ADRs record decisions about direction: stack, storage, data model, privacy and distribution.
They answer "why did we choose X over Y?".
For findings, workarounds and quirks, see the [TDR index](../tdr/README.md).

## Index

| ADR                                                                | Title                                                                               | Date       | Status                |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------- | ---------- | --------------------- |
| [001](./001-tauri-v2-app-shell.md)                                 | Tauri v2 as the app shell                                                           | 2026-12-05 | Accepted              |
| [002](./002-sqlite-over-turso.md)                                  | SQLite through rusqlite, not Turso                                                  | 2026-12-05 | Accepted              |
| [003](./003-garmin-fitsdk-over-fitparser.md)                       | Decode FIT files with `@garmin/fitsdk`, not `fitparser`                             | 2026-12-05 | Accepted              |
| [004](./004-per-profile-database-and-hash-archive.md)              | One database and one hash-named archive per profile                                 | 2026-12-05 | Accepted              |
| [005](./005-maplibre-and-openfreemap.md)                           | MapLibre GL JS with OpenFreeMap tiles                                               | 2026-12-05 | Accepted              |
| [006](./006-uplot-for-charts.md)                                   | uPlot for activity charts                                                           | 2026-12-05 | Accepted              |
| [007](./007-ad-hoc-code-signing.md)                                | Ad-hoc macOS code signing                                                           | 2026-12-05 | Accepted              |
| [008](./008-stdio-mcp-mode.md)                                     | Read-only MCP server in a stdio `--mcp` mode                                        | 2026-12-05 | Accepted              |
| [009](./009-github-releases-updater.md)                            | GitHub Releases updater with a tag-only semantic-release                            | 2026-12-05 | Accepted              |
| [010](./010-ui-driven-import-and-rebuild-sessions.md)              | UI-driven import and rebuild sessions, restart through Tauri core                   | 2026-12-06 | Accepted              |
| [011](./011-watch-writes-only-through-newfiles.md)                 | Watch writes go only through GARMIN/NEWFILES                                        | 2026-12-06 | Accepted              |
| [012](./012-icloud-drive-archive-and-backup-sync.md)               | Opt-in iCloud Drive sync for immutable archives and watch backups                   | 2026-12-06 | Superseded by ADR-016 |
| [013](./013-bounded-offline-map-packs.md)                          | Bounded OpenFreeMap PMTiles packs served over custom protocol                       | 2026-12-06 | Accepted              |
| [014](./014-schema-v2-detailed-metrics-and-monitoring-fit.md)      | Schema v2 for detailed activity metrics, best efforts and monitoring FIT files      | 2026-12-07 | Accepted              |
| [015](./015-privacy-safe-diagnostic-logs-and-mcp-tool.md)          | Privacy-safe diagnostic logs in Settings and MCP                                    | 2026-12-07 | Accepted              |
| [016](./016-default-enabled-auto-icloud-sync.md)                   | Default-enabled automatic iCloud Drive sync with per-Mac opt-out toggles            | 2026-12-07 | Accepted              |
| [017](./017-schema-v3-garmin-connect-json-archive.md)              | Schema v3 and archived Garmin Connect JSON files                                    | 2026-12-11 | Accepted              |
| [018](./018-fit-type-7-schedule-writes-via-newfiles.md)            | FIT_TYPE_7 schedule writes via GARMIN/NEWFILES and profile calendar storage         | 2026-12-07 | Accepted              |
| [019](./019-workout-format-v2-free-step-list.md)                   | Workout format v2 with a free list of typed steps and repeats                       | 2026-12-11 | Accepted              |
| [020](./020-profile-sex-and-birth-year-for-vo2-ratings.md)         | Profile sex and birth year for VO2 Max ratings                                      | 2026-12-11 | Accepted              |
| [021](./021-hide-deleted-imported-workouts.md)                     | Deleted imported workouts are hidden by key, not removed from the archive           | 2026-12-12 | Accepted              |
| [022](./022-opt-in-mcp-workout-writes-and-full-query-surface.md)   | Opt-in MCP workout writes, 21-tool query surface and cross-process calendar locking | 2026-12-12 | Accepted              |
| [023](./023-saved-routes-valhalla-routing-and-mcp-boundary.md)     | Saved routes, FOSSGIS Valhalla routing and the MCP route boundary                   | 2026-12-12 | Accepted              |
| [024](./024-opt-in-follow-roads-auto-snap.md)                      | Opt-in "Follow roads" automatic snapping in the route builder                       | 2026-12-12 | Accepted              |
| [025](./025-workout-default-routes.md)                             | Workout default routes, schedule-time copy and one-batch "Send workout and route"   | 2026-12-13 | Accepted              |
| [026](./026-icloud-sync-deletes-and-watch-moves.md)                | iCloud sync carries deletes and watch moves, merged under the store lock            | 2026-12-13 | Accepted              |
| [027](./027-remember-deleted-workout-serials-for-schedule-sync.md) | Remember deleted workout serials so calendar sync removes their watch entries       | 2026-12-13 | Accepted              |
| [028](./028-multisport-files-one-activity-per-session.md)          | Multisport FIT files as one activity per session                                    | 2026-12-13 | Accepted              |

## How to add an ADR

1. Copy [`TEMPLATE.md`](./TEMPLATE.md) to `NNN-kebab-case-title.md`. Use the next free three-digit number.
2. Fill in every section. Link [`docs/research.md`](../research.md) and the OpenSpec design decision.
3. Add one row to the index above. Do not rewrite other rows.
4. Write the ADR in the same PR as the code it describes (`AGENTS.md` section 9).

## Status values

- **Proposed:** written, not yet agreed.
- **Accepted:** agreed. ADR-001 to ADR-009 were agreed when the plan was approved on 2026-12-05.
- **Superseded:** replaced by a later ADR. Add `Superseded by ADR-NNN` to its header.
- **Deprecated:** no longer relevant, and no single ADR replaces it.

Never rewrite an accepted ADR. Write a new one that supersedes it.
