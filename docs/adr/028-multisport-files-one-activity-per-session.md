# ADR-028: Multisport FIT files as one activity per session

- **Date:** 2026-12-13
- **Status:** Accepted
- **Deciders:** Project owner

## Context

A watch's multisport profiles (triathlon, duathlon, brick, swimrun) record one FIT activity file for the whole event. Garmin's [Activity File](https://developer.garmin.com/fit/file-types/activity/) page says: "When a user is engaged in a multi-sport activity, the summary data for each leg of the activity, including transitions, will be stored in separate Session messages within the same Activity file."

Garmin also documents how to read such a file ([Activity File](https://developer.garmin.com/fit/file-types/activity/), [Decoding Activity Files](https://developer.garmin.com/fit/cookbook/decoding-activity-files/)):

- A summary message (session, lap) covers the span from its Start Time for its Total Elapsed Time.
- Files are written "summary first" or "summary last", so message order cannot be trusted. Messages belong to a session when their timestamp is inside that session's span.
- Laps belong to a session by its First Lap Index and Lap Count (Skip and Take). When a device does not write them, laps are placed by time (Where and Within).

Before this decision the normaliser read the sport, start and totals from `sessionMesgs[0]` only, but built streams, laps, zones and best efforts from every message in the file. A triathlon became one "Open water swimming" activity with the swim's totals, the laps of all five legs, and one chart and map for the whole race. The bike and run counted nowhere. The schema matched that: one file was one activity (`activities.file_sha256` unique, and `UNIQUE (device_serial, time_created)` from [ADR-004](./004-per-profile-database-and-hash-archive.md)).

**Real-file evidence.** A 34-second test recording with the Fenix 3 HR's Triathlon profile was decoded on 2026-12-13 with `@garmin/fitsdk` 21.223.0 ([research](../research.md), "Real multisport file"):

- The Activity message has `type = autoMultiSport` and `num_sessions = 5`. The word "Triathlon" is nowhere in the file.
- Five sessions in file order and start-time order: `swimming/openWater`, `transition`, `cycling`, `transition`, `running`. No extra session covers the whole race.
- Each session has `message_index` 0 to 4, `first_lap_index` equal to it and `num_laps = 1`. One `time_in_zone` message per lap and per session, matched by `reference_mesg` and `reference_index`.
- Each session starts at the second the one before it ends. The last session's `timestamp` is 19 seconds after its true end: it is the save time.
- 16 records, none outside the legs. The last record is 0.076 s after `start_time + total_elapsed_time` (8.924 s elapsed, record at +9 s), because record times are whole seconds.

**Not covered by that file (UNVERIFIED):** positions and distance (no GPS fix), a long recording, several laps in one leg, and the Fenix 5S. A device that also writes a whole-race session would give one extra activity under this rule; the Fenix 3 HR does not write one.

## Decision

Each session of an activity file becomes its own activity, called a leg. Legs are stored and counted one by one. The list and the calendar show the legs of one file together as one multisport activity.

**Splitting rule** (`src/shared/lib/fit/sessions.ts`, design D1):

- **One session: unchanged.** It gets every record, lap and `time_in_zone` message, as before. Single-session activities are the same after a rebuild.
- **Order.** Sessions are sorted by start time, ties in file order. `sessionIndex` is the position in that order, from 0. Message order is never used, so summary-first and summary-last files split the same way. A session with no start time makes the file damaged.
- **Leg end.** `startTime + totalElapsedTime`, with the elapsed time rounded up to the whole second. Record times and start times are whole seconds but the elapsed time has milliseconds; without the rounding the real file's last record would be dropped. The session `timestamp` is only the fallback, because the real file's last `timestamp` is the save time. When both are missing, the end is the next session's start; the last leg then has no end.
- **Records.** A record at time `t` belongs to leg `i` when `start_i ≤ t ≤ end_i` and `t < start_{i+1}`. A sample on a boundary goes to the leg that starts there. An overlap goes to the later leg. Records in a gap, before the first leg or after the last belong to no leg and are not stored (Garmin's rule); the archived file keeps them. Of two sessions with the same start, the earlier in file order gets no records, but its summary is stored.
- **Laps.** When every session has a whole, in-range `firstLapIndex` and `numLaps` and no two ranges overlap, laps are taken by position (Skip and Take). A lap that no range covers belongs to no leg. Otherwise each lap is placed by its start time with the record rule; a lap with no start time then makes the file damaged. Lap numbers restart at 1 in each leg.
- **Heart-rate zones.** A leg reads only its own session-referenced `time_in_zone` message (`referenceIndex` equal to the session's `messageIndex`, or its position in `sessionMesgs`), then the session's `timeInHrZone`, then its own samples. It never reads another leg's or a lap's message.
- **Shared by every leg:** device serial and product, `time_created` (fallback: the earliest session start), the local-time offset from the Activity message (with no local time, the home time zone at each leg's own start), and the multisport kind.
- **Per leg:** sport and sub-sport, parent FIT sport and foot rules (`fitSportName`, `isFootSport`), totals from the session message, streams timed from the leg start, laps, zones and best efforts.

**Transitions** (design D2). A `transition` session is a leg with sport key `transition`, named "Transition", in the neutral `other` family. It is listed and opened like any leg. It is left out wherever activities are counted by sport: totals and the monthly chart (`queries/totals.rs`, also the MCP `get_totals` and `get_monthly_distance` tools), the sport filter (`list_sports`), the personal-records tabs (`queries/records_dynamic.rs`), the calendar year view, and the calendar's weekly and month totals. A transition is not a sport, and a "Transition" row of a few minutes tells the owner nothing. "Totals equal the sum of the list" now reads: totals equal the sum of the listed legs, transitions left out.

**Identity and duplicates** (design D3). This extends ADR-004 and supersedes nothing.

- `activities` gains `session_index INTEGER NOT NULL CHECK (session_index >= 0)`.
- `UNIQUE (file_sha256, session_index)` replaces the unique `file_sha256`.
- `UNIQUE (device_serial, time_created, session_index)` replaces `UNIQUE (device_serial, time_created)`.
- The duplicate rule stays as ADR-004 set it, and stays per file. A file whose hash was seen is skipped whole. A file whose `(device_serial, time_created)` matches any stored leg is recorded as `duplicate_activity` and skipped whole, with no archive copy. The same recording from a watch and from a Garmin Connect export holds the same file id, so the second copy is still skipped.

**Linking the legs** (design D4). No new table and no parent row. The legs of a file share `file_sha256`; `session_index` orders them. `get_activity` returns `legs` (`id`, `sessionIndex`, `sport`) for every leg of the file, and the activity page shows them as pills (`PillTabs`).

**One transaction per file** (design D5). `save_import_file` and `insert_rebuilt_file` take every leg of one file. Before anything is archived, `check_legs` (`crates/vault-core/src/import/save.rs`) refuses the list with `InvalidInput` when it is empty, when leg `k` does not have `session_index` `k`, when the legs differ in serial, product, `time_created` or multisport kind, when the kind is not set exactly when there are two or more legs, when a leg's stream columns differ in length, or when a leg starts before the leg before it. One transaction then writes the `files` row and every leg. If one insert fails, no leg is stored and the verified archive copy stays. `SaveOutcome` is still one per file. The import summary adds the number of activities when it differs from the number of files. `RebuildCounts` gains `activityFilesStored` (one per file, in the rows that add up to "Original files read"); `activitiesStored` now counts legs.

**Schema v4 by rebuild** (design D6). `SCHEMA_VERSION` is 4. There is no migration, as for v2 and v3 ([ADR-014](./014-schema-v2-detailed-metrics-and-monitoring-fit.md), [ADR-017](./017-schema-v3-garmin-connect-json-archive.md)). After updating, each profile shows the schema-mismatch dialog and the owner chooses "Rebuild database"; until then the MCP tools for that profile ask for a rebuild. The rebuild reads every archived file again, so multisport files imported earlier are split. Files once recorded as `duplicate_activity` were never archived and stay as they are. An older app refuses a v4 database and rebuilds v3 from the same archive.

**The multisport kind** (design D9). The FIT file does not hold the profile name: the real file says only `autoMultiSport`. So the kind is derived (`src/shared/lib/fit/multisport.ts`) from the legs' parent FIT sports in start-time order, with transitions ignored:

| Legs                       | Kind         | Name shown   |
| -------------------------- | ------------ | ------------ |
| swimming, cycling, running | `triathlon`  | "Triathlon"  |
| running, cycling, running  | `duathlon`   | "Duathlon"   |
| anything else              | `multisport` | "Multisport" |

It is stored in one nullable column, `multisport TEXT CHECK (multisport IN ('triathlon', 'duathlon', 'multisport'))`, `NULL` for a single-session file and the same on every leg of a multi-session file. It is stored, not worked out in queries, because the parent FIT sport is not a column and a sport filter hides the sibling legs.

**Grouping in the UI** (design D9). `ActivityRow` and `CalendarActivityRow` carry `multisport: MultisportRef` (`kind`, `firstLegId`, `legCount`, `sessionIndex`), `null` for a single-session activity. No query returns a combined row. A pure function in `src/features/activities/lib/` groups two or more rows with the same `firstLegId` into one row named by the kind, with the first leg's start and the legs' summed distance and time (transitions included in the time). It expands to the legs. A lone leg left by a filter is an ordinary row with a badge naming the kind. The calendar shows one chip per multisport activity on the first leg's local date.

## Consequences

### Positive

- Each leg counts in its own sport's totals and records. A run leg can set a running record.
- A leg's summary, laps, zones, chart and map describe the same leg, so they agree.
- Summary-first and summary-last files give the same legs. Single-session files give the same activity as before.
- Import stays idempotent, and a file is stored whole or not at all.
- There is one source of totals: no parent row can be counted twice.

### Negative

- Every profile must rebuild once on each Mac after updating, and MCP access for that profile stops until it does.
- The group row and the calendar chip count transition time; the per-sport totals do not. The two numbers differ on purpose.
- A triathlon counts as one swim, one ride and one run in totals, never as one "triathlon".
- Through MCP a triathlon is five activities, two of them short transitions. Agents link legs by `file_sha256` or the `multisport` fields, and an SQL query that should match `get_totals` needs `sport <> 'transition'`.
- Records outside every leg are left out of every chart and map. The archived file keeps them.
- Restoring one leg to a watch writes the whole file, once.
- The rules rest on one short real file (see Context). If a real file breaks a rule, a TDR records it and the rule changes.

### Neutral

- Activity ids change on rebuild, as they always have. Nothing outside the database stores one.
- Privacy is unchanged: positions stay in `streams`, one row per leg with its own bounds. `legs` and `multisport` hold no positions.
- Saving a route or sending a course from a leg uses that leg's track.

## Alternatives Considered

| Option                                                 | Rejected because                                                                                                   |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| **Do nothing (first session only)**                    | The bike and run count nowhere, and a leg's totals disagree with its laps, chart and map                           |
| **One combined activity with a "multisport" sport**    | No per-sport totals or records, and one chart mixes swim, bike and run                                             |
| **A stored parent row or a `multisport_groups` table** | Holds nothing beyond `file_sha256` and the legs, and every total must exclude it or count the race twice           |
| **Split by message order**                             | Breaks summary-first files                                                                                         |
| **Split by time only**                                 | Ignores the lap indices Garmin documents                                                                           |
| **Give gap records to the nearest leg**                | Not Garmin's rule, and makes a leg's chart longer than its summary                                                 |
| **Leg end without rounding**                           | Drops the last record of the real file                                                                             |
| **Session `timestamp` as the leg end**                 | In the real file the last `timestamp` is the save time, 19 seconds late                                            |
| **A duplicate key per leg**                            | Would let a second source add "missing" legs to a stored file, which one transaction per file already prevents     |
| **Do not store transitions**                           | Loses data from the file and breaks the leg order                                                                  |
| **Fold a transition into the next leg**                | Changes Garmin's numbers and needs merge rules for laps and zones                                                  |
| **A "Transition" row in totals**                       | Noise: a transition is not a sport                                                                                 |
| **Read the profile name from the file**                | The file does not hold it                                                                                          |
| **Work out the kind in SQL, or group legs in SQL**     | The parent FIT sport is not a column, a sport filter hides sibling legs, and the list is not paged                 |
| **Migrate v3 databases in place**                      | The archive is the source of truth and every format change is a rebuild (ADR-004); a rebuild also splits old files |

## References

- [Research and approved stack](../research.md), section "Real multisport file (2026-12-13, Fenix 3 HR, `@garmin/fitsdk` 21.223.0)"
- [`add-multisport-activities` design](../../openspec/changes/add-multisport-activities/design.md), D1 to D6 and D9, and "Decisions by the Owner"
- [ADR-003](./003-garmin-fitsdk-over-fitparser.md), [ADR-004](./004-per-profile-database-and-hash-archive.md), [ADR-014](./014-schema-v2-detailed-metrics-and-monitoring-fit.md), [ADR-017](./017-schema-v3-garmin-connect-json-archive.md)
- Garmin FIT SDK: [Activity File](https://developer.garmin.com/fit/file-types/activity/) and [Decoding Activity Files](https://developer.garmin.com/fit/cookbook/decoding-activity-files/)
- [IPC commands](../api/ipc.md), [MCP tools](../api/mcp.md), [Integrations: FIT SDK](../api/integrations.md#fit-sdk)
- Code: [`sessions.ts`](../../src/shared/lib/fit/sessions.ts), [`multisport.ts`](../../src/shared/lib/fit/multisport.ts), [`schema.sql`](../../crates/vault-core/src/db/schema.sql), [`save.rs`](../../crates/vault-core/src/import/save.rs), [`multisport.rs`](../../crates/vault-core/src/queries/multisport.rs)
