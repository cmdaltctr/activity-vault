# Design

## Context

See `proposal.md` for the problem and scope, and `specs/` for the behaviour.

How a file becomes an activity today:

- `src/shared/lib/fit/decode.ts` decodes the bytes with `@garmin/fitsdk` and calls `normalise` (`normalise.ts`). The decoder groups messages by type (`sessionMesgs`, `lapMesgs`, `recordMesgs`, `timeInZoneMesgs`, …), so message order in the file is already lost.
- `toActivity` takes `sessionMesgs[0]` for the sport, start time and totals (`firstSession`), then builds streams from every record (`buildStreams`), laps from every lap (`buildLaps`), zones from the first session-referenced `time_in_zone` message or any `time_in_zone` message (`zones.ts`, `pickTimeInZoneMesg`), and best efforts from those streams and laps (`best-efforts.ts`).
- `process-file.ts` sends one `ParsedActivity` to Rust: `save_import_file` (import, `crates/vault-core/src/import/save.rs`, `save_activity`) or `insert_rebuilt_file` (rebuild, `import/rebuild.rs`, `insert_rebuilt`).
- Rust checks the file hash (`files`), then the duplicate key `(device_serial, time_created)` (`activity_exists`), archives and verifies the file, and writes `files`, `devices`, `activities`, `laps`, `activity_efforts` and `streams` in one transaction.
- `activities.file_sha256` is `UNIQUE`, and so is `(device_serial, time_created)` (`db/schema.sql`). `SCHEMA_VERSION` is 3 (`db/schema.rs`). A different `user_version` gives `Error::SchemaMismatch`; the GUI shows `SchemaMismatchDialog` and offers "Rebuild database"; MCP tools fail with the rebuild text. There are no migrations (ADR-004, ADR-014, ADR-017).

What Garmin documents (checked 2026-12-13):

- "When a user is engaged in a multi-sport activity, the summary data for each leg of the activity, including transitions, will be stored in separate Session messages within the same Activity file." Summary messages (session, lap, length) carry Start Time, Total Elapsed Time, Total Timer Time and Timestamp. Lap messages "should be sequential and non-overlapping". ([Activity File](https://developer.garmin.com/fit/file-types/activity/))
- Files are written "summary first" (all sessions and laps first, ordered by start time, then records) or "summary last" (each lap and session written at the end of its interval; for a triathlon: swim session, transition session, bike session, transition session, run session, then Activity with Session Count 5). (same page, "Message Sequence")
- "The summary messages represent a time span defined by the Start Time and Total Elapsed Time properties", and "the summary messages can be processed based on the message start time rather than the order that they appear in the file." "If there is only one Session message in the file, then all messages in the file belong to that single session. If there are multiple Session messages in the file, then messages are considered to be part of a session if their timestamp occurs within the time span of that session." Laps: "the Session message provides the First Lap Index and Lap Count properties … Skip() and Take()", and "Not all manufacturers provide the First Lap Index and Lap Count properties. If these values are not provided, then the Where() and Within() technique can be used". ([Decoding Activity Files](https://developer.garmin.com/fit/cookbook/decoding-activity-files/))
- A triathlon is typically swim, transition, bike, transition, run; transitions are their own sessions with sport `transition` when transitions are enabled. ([Garmin forum reply](https://forums.garmin.com/developer/fit-sdk/f/discussion/436246/parsing-transitions-in-multi-sport-fit-files-best-practice))

**Checked against one real file.** A short Triathlon recording from the Fenix 3 HR was decoded on 2026-12-13 (`docs/research.md`, "Real multisport file"). It has five sessions (swim, transition, bike, transition, run), no whole-race session, lap indices and `time_in_zone` references as Garmin documents, and no records outside the legs. The last session's `timestamp` is the save time, not the leg end, so D1 step 3 is right to use `startTime + totalElapsedTime` first. The file has no positions or distance, and the Fenix 5S is not tested. Tests use synthetic fixtures from `scripts/make-fixtures.mjs`; task 9.1 imports a real file with the finished code before the change is archived.

**Work in progress on the branch.** `fix/review-findings` changes `normalise.ts`, `sport.ts` and `best-efforts.ts` so foot-sport and record classing use the parent FIT sport (`fitSportName`) as well as the grouping key. This change builds on that code and must be rebased onto it.

## Goals / Non-Goals

**Goals:**

- Every session in a FIT activity file becomes one activity with the session's own sport, totals, laps, streams, zones and best efforts.
- A single-session file gives exactly the activity it gives today.
- Import stays idempotent, one transaction per file, and rebuild gives the same activities as import.
- The owner can move between the legs of one file.

**Non-Goals:**

- A combined multisport activity, race summary or "multisport" sport in totals.
- Reading `length`, `event`, `hr` or chained FIT data (not read today).
- Deleting, hiding, merging or re-splitting activities by hand.

## Decisions

### D1. Splitting rule (`src/shared/lib/fit/sessions.ts`)

A new pure module turns decoded messages into one group per session. `normalise` calls it and builds one `ParsedActivity` per group with the existing builders.

1. **One session: unchanged.** All records, laps and `time_in_zone` messages belong to it, as today and as Garmin says. This keeps every existing activity byte-for-byte the same after a rebuild, including records outside the session span.
2. **Order and index.** Sessions are sorted by `startTime`, ties kept in file order. `sessionIndex` is the position in that order (0, 1, 2…). Message order in the file is never used, so summary-first and summary-last files split the same way.
3. **Start and end.** A session without `startTime` makes the file damaged, as today ("The activity has no start time."). End is `startTime + totalElapsedTime`, with `totalElapsedTime` rounded up to the whole second: record timestamps and `startTime` are whole seconds while the elapsed time has milliseconds, and in the real Fenix 3 HR file the last leg's final record sits 0.076 s after the unrounded end. If that is missing, `timestamp` (the summary end time); if both are missing, the next session's start; the last session then has no end.
4. **Records.** A record with timestamp `t` belongs to session `i` when `start_i ≤ t ≤ end_i` and, if there is a next session, `t < start_{i+1}`. So:
   - a sample exactly on a boundary belongs to the leg that starts there;
   - overlapping spans are cut at the next session's start (the later leg wins the overlap);
   - records in a gap between legs, before the first leg or after the last leg belong to no leg and are not stored (Garmin's rule). The original file keeps them.
   - Two sessions with the same start: the earlier one in file order gets no records. Its summary is still stored. The split never turns a readable file into a damaged one.
5. **Laps.** When every session has integer `firstLapIndex` and `numLaps`, the ranges are inside the lap list, and no two ranges overlap, laps are taken by position in the decoded lap list (Garmin's Skip/Take). Otherwise every lap is placed by its `startTime` with the record rule in step 4 (Garmin's Within). A lap with no start time keeps today's behaviour (damaged). When laps are taken by position, a lap that no session's range covers belongs to no leg. Lap numbers on the page restart at 1 for each leg.
6. **Heart-rate zones.** For a multi-session file, `buildHrZones` gets only the leg's own data: the `time_in_zone` message with `referenceMesg` `session` whose `referenceIndex` equals the session's `messageIndex` (or its position in `sessionMesgs` when `messageIndex` is absent); then the session's own `timeInHrZone`; then zones computed from the leg's streams. It never falls back to a lap's or another leg's message (today's fallback "any `time_in_zone`" is kept for single-session files only). `zones_target` (max heart rate) is file-level and shared.
7. **File-level values shared by every leg:** `deviceSerial`, `deviceProduct`, `timeCreated` (fallback: the earliest session start, which for one session is today's fallback), and the local-time offset from the Activity message. When the file has no local time, the offset is estimated from the home time zone at each leg's own start.
8. **Per-leg values:** sport and sub-sport, `fitSport` and `foot` (D8), totals from the session message, streams with `time` relative to the leg start, laps, zones and best efforts from that leg's streams and laps.

`DecodeResult` becomes `{ kind: 'activity'; activities: ParsedActivity[] }` (one entry for a single-session file). `ParsedActivity` gains `sessionIndex`.

_Rejected:_ splitting only by time (ignores Garmin's lap indices); splitting by message order (breaks summary-first files); assigning gap records to the nearest leg (not Garmin's rule, and makes a leg's chart longer than its summary; owner's decision 2).

### D2. Transitions are stored, and shown only inside their multisport activity

A `transition` session becomes an activity with sport key `transition` (FIT sport `transition`, sub-sport generic), named "Transition" in the neutral `other` family in `src/shared/lib/sports.ts`. It is a leg like any other in storage, in the group row (D9), in the leg pills (D4) and on its own page.

It is left out wherever activities are counted by sport:

- totals, the monthly chart and the calendar's weekly and month totals (`sport <> 'transition'` in those queries);
- the sport filter (`list_sports` does not return `transition`);
- personal records (`queries/records_dynamic.rs` skips `transition` in the tab list, and a request for the `transition` group by name returns no records);
- the MCP totals tool, which uses the same query.

Reason: a transition is not a sport. A "Transition" totals row with two entries of a few minutes each tells the owner nothing, and it is how Garmin Connect treats them. The time is not lost: the group row and the calendar chip show the whole race time, transitions included, and each transition can still be opened. The real Fenix 3 HR file confirms transitions are separate sessions.

"Totals equal the sum of the list" still holds for legs that are not transitions: totals of a period equal the sum of the listed legs in that period with `transition` legs left out. The test states it that way.

_Rejected:_ a "Transition" row in totals (noise, owner's decision); not storing transitions (loses data from the file and breaks the leg order); folding a transition into the next leg (changes Garmin's numbers and needs merge rules for laps and zones).

### D3. Identity and the duplicate rule

- `activities` gains `session_index INTEGER NOT NULL CHECK (session_index >= 0)`.
- `activities` gains `multisport TEXT CHECK (multisport IN ('triathlon', 'duathlon', 'multisport'))`, `NULL` for a single-session file and the same value on every leg of a multi-session file (D9).
- `file_sha256` is no longer unique alone: `UNIQUE (file_sha256, session_index)`.
- The duplicate key becomes `UNIQUE (device_serial, time_created, session_index)`.
- **The duplicate rule stays file-level.** A file whose hash was seen is skipped whole (`DuplicateFile`). A file whose `(device_serial, time_created)` matches any stored activity is recorded `duplicate_activity` and skipped whole, with no archive copy. The same recording from a watch and from a Garmin Connect export holds the same file id, so the second copy is skipped as today, whichever legs it has.

Reason: the file is the unit that is archived and seen; a leg cannot come from one source and its sibling from another. Keeping the check file-level keeps import idempotent with no new code path.

_Rejected:_ a per-leg duplicate key such as `(device_serial, time_created, start_time_utc)`: it would let a second source add "missing" legs to a half-stored file, which one transaction per file already prevents.

### D4. Linking the legs: no new table

The legs of a file share `file_sha256`. `get_activity` (`queries/detail.rs`) adds `legs: Vec<ActivityLeg>` (`id`, `sessionIndex`, `sport`) for every activity with the same `file_sha256`, ordered by `session_index`. A single-session activity has one entry.

When there are two or more legs, the activity page shows the multisport name ("Triathlon") and the legs as a row of pills with the shared `PillTabs` (`src/shared/ui/PillTabs.tsx`), labelled with the leg number and sport name, the current leg selected. Choosing a pill opens that leg. The list and the calendar group the legs as D9 says.

Reason: the owner sees "part of a triathlon" on every leg and can move between legs. The unique index on `(file_sha256, session_index)` already makes the query cheap.

_Rejected:_ a `multisport_groups` table or a stored parent row (no data beyond what `file_sha256` and the legs give, and a second place for totals to disagree).

### D5. One transaction per file, and counts

- `save_import_file` and `insert_rebuilt_file` take the file's legs (`Vec<ParsedActivity>`) instead of one activity.
- Rust checks the legs before it archives anything: at least one leg; `session_index` of leg `k` is `k`; every leg has the same `device_serial`, `device_product`, `time_created` and `multisport`, and `multisport` is set exactly when there are two or more legs; every leg's streams pass `check_lengths`; start times never go backwards from one leg to the next. The rebuild runs the same check before it writes. A failure is `InvalidInput` and nothing is written.
- One transaction writes the `files` row, the device and every leg (`activities`, `laps`, `activity_efforts`, `streams`). If any insert fails, the transaction rolls back and no leg is stored; the verified archive copy stays, as today.
- `SaveOutcome` is unchanged (`imported`, `duplicate_file`, `duplicate_activity`, one per file). The import runner knows how many legs it sent: `ImportCounts` gains `activities`, and the summary reads "1 imported (5 activities)" when the activity count differs from the number of imported activity files (monitoring and Garmin Connect files are not counted, so an ordinary import shows no note). When other files were imported too, it names the activity files: "3 imported (5 activities from 1 activity file)". Progress still counts files.
- `RebuildCounts` gains `activity_files_stored` (one per stored activity file); `activities_stored` now counts legs. "Original files read" equals the sum of "Activity files stored", "Monitoring files stored", "Garmin Connect files stored", "Duplicates skipped", "Damaged files" and "Files with no activity". "Activities stored" is shown on its own line after them.

### D6. Schema v4 and the upgrade path

- `SCHEMA_VERSION` becomes 4; `schema.sql` changes as in D3. No other table changes.
- After updating, opening a profile gives the existing schema-mismatch dialog; the owner chooses "Rebuild database". Until then the MCP tools for that profile fail with "Open Activity Vault and rebuild this profile's database". Each Mac has its own database, so each Mac rebuilds once.
- The rebuild reads every archived file again, so multisport files imported before this change are split into legs. Files once recorded as `duplicate_activity` were never archived and stay as they are.
- Activity ids change on rebuild, as they always have. Nothing outside the database stores an activity id (`routes.json` copies points, `training-calendar.json` holds none).
- Decision record: **[ADR-028](../../../docs/adr/028-multisport-files-one-activity-per-session.md)** "Multisport FIT files as one activity per session", written with the code. It records D1 to D6 and supersedes nothing (ADR-004's duplicate rule is kept, with the key extended).

### D7. Everything keyed on "one file = one activity"

| Area                                  | Effect                                                                                                                                     | Change                                                                                                          |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| Delete or hide an activity            | The app has no such command.                                                                                                               | None. A future one must act on the whole file.                                                                  |
| Restore to watch (`watch/restore.rs`) | Selecting two legs of one file sends the same hash twice; `plan_targets` gives the copy a new name, so the watch would get the file twice. | `restore_activities_to_watch_with_progress` drops repeated hashes, keeping the first. The outcome counts files. |
| "Already on watch" check              | Matches by file hash.                                                                                                                      | None: a restored file is skipped once, whichever leg was chosen.                                                |
| Watch snapshots and iCloud sync       | Copy files, not activities.                                                                                                                | None.                                                                                                           |
| Personal records                      | `activity_efforts` per activity, so per leg.                                                                                               | `records_dynamic.rs` skips `transition`.                                                                        |
| Steps fallback (`health_steps.rs`)    | Sums `steps` per local day.                                                                                                                | None: the legs' steps add up to the file's.                                                                     |
| Calendar                              | Each leg would be a chip on its own local date.                                                                                            | One chip per multisport activity; totals leave out transitions (D2, D9).                                        |
| Save as route, send course            | Use one activity's streams.                                                                                                                | None: they use that leg's track.                                                                                |
| MCP activity tools                    | Return rows per leg.                                                                                                                       | `get_activity` includes `legs` (D4); rows carry the multisport kind; totals leave out transitions (D2).         |
| MCP SQL tool                          | `activities` is readable.                                                                                                                  | The tool description adds `session_index` and `multisport` and says the legs of one file share `file_sha256`.   |
| Privacy                               | Positions only in `streams`, one row per leg with its own bounds.                                                                          | None. `legs` holds ids, indices and sport keys only.                                                            |
| Watch banner                          | Counts files before decoding.                                                                                                              | None (out of scope).                                                                                            |

### D8. Sport handling for legs

Each leg uses the same sport rules as a single-session file: grouping key from `sportNames(session.sport, session.subSport)`, parent sport from `fitSportName(session.sport)`, `foot` from `isFootSport(fitSport, subSport)`, and best-effort grouping from `fitSport` and the key. So an open-water swim leg is `open_water`, the bike leg `cycling` or its sub-sport, the run leg `running` or its sub-sport, and a run leg counts in running records. This depends on the parent-sport work on the branch: the split code must call those functions per session, never with the first session's values.

### D9. One multisport activity in the list and the calendar

The owner's decision: a triathlon must look like a triathlon, not like five unrelated rows.

**Kind.** The normaliser works out one kind per multi-session file from the legs' parent FIT sports (`fitSportName`, D8), in order, with `transition` legs ignored:

| Legs                       | Kind         | Name shown   |
| -------------------------- | ------------ | ------------ |
| swimming, cycling, running | `triathlon`  | "Triathlon"  |
| running, cycling, running  | `duathlon`   | "Duathlon"   |
| anything else              | `multisport` | "Multisport" |

The FIT file does not hold the profile name ("Triathlon" is nowhere in the real file; the Activity message only says `autoMultiSport`), so the name is derived. `ParsedActivity` gains `multisport: Option<MultisportKind>`, the same on every leg; Rust refuses legs that disagree (D5) and stores it in the `multisport` column (D3). It is stored, not computed in queries, because the parent FIT sport is not a column and a sport filter hides the sibling legs.

**Rows.** `ActivityRow` and `CalendarActivityRow` gain `multisport: Option<MultisportRef>` with `kind`, `firstLegId` (the id of the file's leg 0), `legCount` and `sessionIndex`. No query returns a combined row: the list is not paged, so the UI builds the group in a pure function (`src/features/activities/lib/`).

**Activity list.**

- Rows with the same `firstLegId` form one group when two or more of them are in the result. The group row shows the kind's name, the first leg's start, the sum of the legs' distances (a dash when no leg has one), the sum of moving and of elapsed time over every leg present, transitions included, the sum of ascent, and the average heart rate weighted by elapsed time over the legs that have one. Under the date sort it sits where its first present leg sorts; under any other column it sorts by the value it shows. The Duration column shows the summed moving time, as it does for every row. A group is one item for paging and for the "N activities" count.
- The group row expands to its legs, in leg order. Each leg row opens that leg's page. Choosing the group row itself expands or collapses it.
- When only one leg of a file is in the result (a sport filter, or a date filter that cuts the race), it is an ordinary row with a badge naming the kind.
- The sport filter never offers "Transition" (D2).

**Calendar.** One chip per multisport activity, on the first leg's local date, with the kind's name, the summed distance and the whole elapsed time. It also shows the summed calories, as other chips do. It opens the first leg's page, where the pills show the rest. The calendar command returns every leg of a file that has any leg in the range, so a race that crosses a week or month edge is one whole chip on the first leg's date, and the neighbouring period shows no chip for it. The year view's day indicators show the legs' sports without `transition`. Weekly totals and the month totals bar count each leg by sport on the leg's own local date and leave out transitions (D2). The year view's count of activities on a day counts a multisport file once.

**Totals and records.** Unchanged by the group: per leg, per sport (D2, D8). A triathlon adds one to each of its three sports' counts.

Reason: grouping is a matter of how rows are shown, so it lives in the UI and needs no parent row, no second source of totals and no change to the duplicate rule. Storing only the kind keeps the schema change to one nullable column.

_Rejected:_ five loose rows with only pills on the activity page (the owner cannot find the triathlon); a stored parent activity (double counting in totals unless every query excludes it); grouping in SQL (the list is not paged, and the filter cases are simpler in a tested pure function); a combined race page with one map and chart (out of scope; the pills move between legs).

## Risks / Trade-offs

- **Only one short real file tested.** The Fenix 3 HR file fits every rule, but it is 34 seconds long with no GPS. A long race, or the Fenix 5S, may still write records a little outside session spans. Mitigation: the rules fall back to Garmin's time-span method, records outside every span are only dropped from charts (the archive keeps them), and task 9.1 checks a real file with the finished code before archive. If a real file breaks a rule, record a TDR and adjust the rule before the change is archived.
- **A possible extra summary session.** If a device wrote one session spanning the whole race as well as the legs, D1 would give an extra activity. The Fenix 3 HR does not write one. Other devices are not tested.
- **Forced rebuild.** Schema v4 makes every profile rebuild once on each Mac, and MCP access stops until it does. This is the project's normal path (ADR-014, ADR-017).
- **More rows in storage, not in the list.** A triathlon is five activities in the database and through MCP, two of them short transitions. The list and calendar show one row (D9).
- **Group time is not the sum of the sport totals.** The group row and calendar chip include transition time; the per-sport totals do not (D2). This is intended and matches Garmin Connect.
- **A race cut by a filter.** A date or sport filter can leave some legs out; the group row then sums only the legs present, or the single leg shows with a badge (D9).
- **Restore by leg restores the whole file.** Accepted: the file is the only thing a watch can take.

## Migration Plan

1. Ship schema v4. On first open of each profile the owner confirms "Rebuild database".
2. The rebuild splits archived multisport files; single-session activities are unchanged.
3. Rollback: an older app version refuses a v4 database (schema mismatch) and offers a rebuild, which recreates a v3 database from the same archive. The archive is never changed.

## Decisions by the Owner (2026-12-13)

The five open questions are closed.

1. **Transitions.** Stored and shown inside their multisport activity; left out of totals, records, the sport filter and calendar totals (D2).
2. **Records outside every leg.** Left out of every leg's charts and map (D1 step 4). The archive keeps them. The real file had none.
3. **Marking legs.** One group row per multisport activity in the list and one chip in the calendar, named by kind; a lone leg gets a badge (D9).
4. **Restoring one leg.** The whole file is restored once, and the result text says so (D7).
5. **Rebuild screen wording.** "Activity files stored" in the rows that add up, and "Activities stored" on its own line (D5).
