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

**Not verified on a real watch.** `docs/research.md` records that every tested Fenix 3 HR and Fenix 5S file had one session. No real multisport file from either watch has been decoded. The rules below follow Garmin's documentation; tests use synthetic fixtures from `scripts/make-fixtures.mjs`; task 9.1 checks a real file before the change is archived.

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
3. **Start and end.** A session without `startTime` makes the file damaged, as today ("The activity has no start time."). End is `startTime + totalElapsedTime`; if that is missing, `timestamp` (the summary end time); if both are missing, the next session's start; the last session then has no end.
4. **Records.** A record with timestamp `t` belongs to session `i` when `start_i ≤ t ≤ end_i` and, if there is a next session, `t < start_{i+1}`. So:
   - a sample exactly on a boundary belongs to the leg that starts there;
   - overlapping spans are cut at the next session's start (the later leg wins the overlap);
   - records in a gap between legs, before the first leg or after the last leg belong to no leg and are not stored (Garmin's rule). The original file keeps them.
   - Two sessions with the same start: the earlier one in file order gets no records. Its summary is still stored. The split never turns a readable file into a damaged one.
5. **Laps.** When every session has integer `firstLapIndex` and `numLaps`, the ranges are inside the lap list, and no two ranges overlap, laps are taken by position in the decoded lap list (Garmin's Skip/Take). Otherwise every lap is placed by its `startTime` with the record rule in step 4 (Garmin's Within). A lap with no start time keeps today's behaviour (damaged). Lap numbers on the page restart at 1 for each leg.
6. **Heart-rate zones.** For a multi-session file, `buildHrZones` gets only the leg's own data: the `time_in_zone` message with `referenceMesg` `session` whose `referenceIndex` equals the session's `messageIndex` (or its position in `sessionMesgs` when `messageIndex` is absent); then the session's own `timeInHrZone`; then zones computed from the leg's streams. It never falls back to a lap's or another leg's message (today's fallback "any `time_in_zone`" is kept for single-session files only). `zones_target` (max heart rate) is file-level and shared.
7. **File-level values shared by every leg:** `deviceSerial`, `deviceProduct`, `timeCreated` (fallback: the earliest session start, which for one session is today's fallback), and the local-time offset from the Activity message. When the file has no local time, the offset is estimated from the home time zone at each leg's own start.
8. **Per-leg values:** sport and sub-sport, `fitSport` and `foot` (D8), totals from the session message, streams with `time` relative to the leg start, laps, zones and best efforts from that leg's streams and laps.

`DecodeResult` becomes `{ kind: 'activity'; activities: ParsedActivity[] }` (one entry for a single-session file). `ParsedActivity` gains `sessionIndex`.

_Rejected:_ splitting only by time (ignores Garmin's lap indices); splitting by message order (breaks summary-first files); assigning gap records to the nearest leg (not Garmin's rule, and makes a leg's chart longer than its summary; see open question 2).

### D2. Transitions are ordinary activities

A `transition` session becomes an activity with sport key `transition` (FIT sport `transition`, sub-sport generic), named "Transition" in the neutral `other` family in `src/shared/lib/sports.ts`. It appears in the list, the calendar and totals (a "Transition" row with time and count, distance usually a dash). It gets no Personal Records tab: `queries/records_dynamic.rs` skips `transition` when it lists sports.

Reason: the smallest rule that is true to the file. The legs then add up to the race time in totals and the calendar, and nothing is hidden by a special case.

_Rejected (now):_ hiding transitions from lists and totals by default (needs a filter in every query and the MCP tools); folding a transition into the next leg (changes Garmin's numbers and needs merge rules for laps and zones). See open question 1.

### D3. Identity and the duplicate rule

- `activities` gains `session_index INTEGER NOT NULL CHECK (session_index >= 0)`.
- `file_sha256` is no longer unique alone: `UNIQUE (file_sha256, session_index)`.
- The duplicate key becomes `UNIQUE (device_serial, time_created, session_index)`.
- **The duplicate rule stays file-level.** A file whose hash was seen is skipped whole (`DuplicateFile`). A file whose `(device_serial, time_created)` matches any stored activity is recorded `duplicate_activity` and skipped whole, with no archive copy. The same recording from a watch and from a Garmin Connect export holds the same file id, so the second copy is skipped as today, whichever legs it has.

Reason: the file is the unit that is archived and seen; a leg cannot come from one source and its sibling from another. Keeping the check file-level keeps import idempotent with no new code path.

_Rejected:_ a per-leg duplicate key such as `(device_serial, time_created, start_time_utc)`: it would let a second source add "missing" legs to a half-stored file, which one transaction per file already prevents.

### D4. Linking the legs: no new table

The legs of a file share `file_sha256`. `get_activity` (`queries/detail.rs`) adds `legs: Vec<ActivityLeg>` (`id`, `sessionIndex`, `sport`) for every activity with the same `file_sha256`, ordered by `session_index`. A single-session activity has one entry.

When there are two or more legs, the activity page shows them as a row of pills with the shared `PillTabs` (`src/shared/ui/PillTabs.tsx`), labelled with the leg number and sport name, the current leg selected. Choosing a pill opens that leg. Nothing else changes in the list or the calendar.

Reason: the minimum that lets the owner see "part of a multisport activity" and move between legs. The unique index on `(file_sha256, session_index)` already makes the query cheap.

_Rejected (now):_ a `multisport_groups` table or a group id (no data beyond what `file_sha256` gives); a badge in the list and calendar (open question 3).

### D5. One transaction per file, and counts

- `save_import_file` and `insert_rebuilt_file` take the file's legs (`Vec<ParsedActivity>`) instead of one activity.
- Rust checks the legs before it archives anything: at least one leg; `session_index` of leg `k` is `k`; every leg has the same `device_serial`, `device_product` and `time_created`; every leg's streams pass `check_lengths`. A failure is `InvalidInput` and nothing is written.
- One transaction writes the `files` row, the device and every leg (`activities`, `laps`, `activity_efforts`, `streams`). If any insert fails, the transaction rolls back and no leg is stored; the verified archive copy stays, as today.
- `SaveOutcome` is unchanged (`imported`, `duplicate_file`, `duplicate_activity`, one per file). The import runner knows how many legs it sent: `ImportCounts` gains `activities`, and the summary reads "1 imported (5 activities)" when the activity count differs from the file count. Progress still counts files.
- `RebuildCounts` gains `activity_files_stored` (one per stored activity file); `activities_stored` now counts legs. "Original files read" equals the sum of "Activity files stored", "Monitoring files stored", "Garmin Connect files stored", "Duplicates skipped", "Damaged files" and "Files with no activity". "Activities stored" is shown on its own line after them.

### D6. Schema v4 and the upgrade path

- `SCHEMA_VERSION` becomes 4; `schema.sql` changes as in D3. No other table changes.
- After updating, opening a profile gives the existing schema-mismatch dialog; the owner chooses "Rebuild database". Until then the MCP tools for that profile fail with "Open Activity Vault and rebuild this profile's database". Each Mac has its own database, so each Mac rebuilds once.
- The rebuild reads every archived file again, so multisport files imported before this change are split into legs. Files once recorded as `duplicate_activity` were never archived and stay as they are.
- Activity ids change on rebuild, as they always have. Nothing outside the database stores an activity id (`routes.json` copies points, `training-calendar.json` holds none).
- Decision record: **ADR-028** "Multisport FIT files as one activity per session", written with the code. It records D1 to D6 and supersedes nothing (ADR-004's duplicate rule is kept, with the key extended).

### D7. Everything keyed on "one file = one activity"

| Area                                  | Effect                                                                                                                                     | Change                                                                                                          |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| Delete or hide an activity            | The app has no such command.                                                                                                               | None. A future one must act on the whole file.                                                                  |
| Restore to watch (`watch/restore.rs`) | Selecting two legs of one file sends the same hash twice; `plan_targets` gives the copy a new name, so the watch would get the file twice. | `restore_activities_to_watch_with_progress` drops repeated hashes, keeping the first. The outcome counts files. |
| "Already on watch" check              | Matches by file hash.                                                                                                                      | None: a restored file is skipped once, whichever leg was chosen.                                                |
| Watch snapshots and iCloud sync       | Copy files, not activities.                                                                                                                | None.                                                                                                           |
| Personal records                      | `activity_efforts` per activity, so per leg.                                                                                               | `records_dynamic.rs` skips `transition`.                                                                        |
| Steps fallback (`health_steps.rs`)    | Sums `steps` per local day.                                                                                                                | None: the legs' steps add up to the file's.                                                                     |
| Calendar                              | Each leg is a chip on its own local date.                                                                                                  | None.                                                                                                           |
| Save as route, send course            | Use one activity's streams.                                                                                                                | None: they use that leg's track.                                                                                |
| MCP activity tools                    | Return rows per leg.                                                                                                                       | `get_activity` includes `legs` (D4).                                                                            |
| MCP SQL tool                          | `activities` is readable.                                                                                                                  | The tool description adds `session_index` and says the legs of one file share `file_sha256`.                    |
| Privacy                               | Positions only in `streams`, one row per leg with its own bounds.                                                                          | None. `legs` holds ids, indices and sport keys only.                                                            |
| Watch banner                          | Counts files before decoding.                                                                                                              | None (out of scope).                                                                                            |

### D8. Sport handling for legs

Each leg uses the same sport rules as a single-session file: grouping key from `sportNames(session.sport, session.subSport)`, parent sport from `fitSportName(session.sport)`, `foot` from `isFootSport(fitSport, subSport)`, and best-effort grouping from `fitSport` and the key. So an open-water swim leg is `open_water`, the bike leg `cycling` or its sub-sport, the run leg `running` or its sub-sport, and a run leg counts in running records. This depends on the parent-sport work on the branch: the split code must call those functions per session, never with the first session's values.

## Risks / Trade-offs

- **No real multisport file tested.** A Fenix may write records a little outside session spans, omit `firstLapIndex`, or write `time_in_zone` differently. Mitigation: the rules fall back to Garmin's time-span method, records outside every span are only dropped from charts (the archive keeps them), and task 9.1 checks a real file before archive. If the real file breaks a rule, record a TDR and adjust the rule before the change is archived.
- **A possible extra summary session.** If a device wrote one session spanning the whole race as well as the legs, D1 would give an extra activity. Garmin's documentation does not describe this; task 9.1 checks for it.
- **Forced rebuild.** Schema v4 makes every profile rebuild once on each Mac, and MCP access stops until it does. This is the project's normal path (ADR-014, ADR-017).
- **More rows.** A triathlon gives five activities, two of them short transitions. Accepted (open question 1).
- **Restore by leg restores the whole file.** Accepted: the file is the only thing a watch can take.

## Migration Plan

1. Ship schema v4. On first open of each profile the owner confirms "Rebuild database".
2. The rebuild splits archived multisport files; single-session activities are unchanged.
3. Rollback: an older app version refuses a v4 database (schema mismatch) and offers a rebuild, which recreates a v3 database from the same archive. The archive is never changed.

## Open Questions for the Owner

1. **Transitions.** Recommended: store and show them as "Transition" activities (D2). Alternatives: store them but hide them from the list, totals and calendar by default; or add their time to the next leg.
2. **Records outside every leg.** Recommended: leave them out of every leg's charts and map (Garmin's rule; the archive keeps them). Alternative: attach them to the nearest leg.
3. **Marking legs in the list and calendar.** Recommended: not now; the activity page shows the legs. Alternative: a small "Leg 2 of 5" badge on list rows and calendar chips.
4. **Restoring one leg.** Recommended: restore the whole file once, and say so in the result text. Alternative: the restore list shows one row per file instead of per leg.
5. **Rebuild screen wording.** Recommended: "Activity files stored" in the rows that add up, and "Activities stored" on its own line. Alternative: keep one "Activities stored" row counting files.
