# Proposal

## Why

A FIT activity file from a multisport activity (triathlon, duathlon, brick, swimrun or any multisport profile) holds one Session message per leg, transitions included. Garmin says so: "When a user is engaged in a multi-sport activity, the summary data for each leg of the activity, including transitions, will be stored in separate Session messages within the same Activity file" ([Activity File](https://developer.garmin.com/fit/file-types/activity/)).

Today the normaliser (`src/shared/lib/fit/normalise.ts`, `firstSession` and `toActivity`) reads the sport, start time and totals from `sessionMesgs[0]` only, but builds streams, laps, heart-rate zones and best efforts from every record and lap in the file. A triathlon is stored as one "Open water swimming" activity with the swim's distance and time, the laps of all five legs, one chart and map for the whole race, and best efforts classed by the swim but computed over every leg. The headline totals disagree with the laps table, the bike and run count nowhere in totals or records, and nothing tells the owner. The code comment says multi-session files are "not handled yet".

The owner has decided: **one activity per leg, shown as one multisport activity**. Each session is stored as its own activity with its own sport, totals, laps, streams, zones and best efforts, so each leg counts in the right sport's totals and records. In the list and the calendar the legs of one file appear together as one row named "Triathlon", "Duathlon" or "Multisport", which opens to show the legs. The owner should never have to ask where the triathlon went.

A real Fenix 3 HR triathlon file was decoded on 2026-12-13 and fits the rules below (`docs/research.md`, "Real multisport file").

## What Changes

- **FIT normaliser splits multisport files.** A file with two or more sessions gives one `ParsedActivity` per session, in start-time order. Records and laps are assigned to a session by Garmin's rule (laps by `first_lap_index` and `num_laps`, otherwise by time span; records by time span). A file with one session is handled exactly as today. Rules for edges, gaps, overlaps and missing spans are in `design.md` (D1).
- **Transitions are stored, and shown only inside their multisport activity.** A transition is an activity with the sport key `transition`, named "Transition" in the neutral colour. It appears as a leg in the group and has its own page. It is left out of totals, the monthly chart, the calendar totals, the sport filter and personal records (D2).
- **One row per multisport activity (D9).** Every leg stores the file's multisport kind: `triathlon` (swim, bike, run), `duathlon` (run, bike, run) or `multisport` (anything else), worked out from the legs' parent FIT sports with transitions ignored. The activity list shows one group row per file with the kind's name, the first leg's start, and the summed distance and time (transitions included in the time); it expands to the legs. With a sport filter on, the matching leg is an ordinary row with a badge naming the kind. The calendar shows one chip per multisport activity.
- **Identity.** Each activity gets a `session_index`. The file hash and the `(device_serial, time_created)` duplicate key stay file-level: a file is imported whole or skipped whole, so import stays idempotent and "same activity from a second source" still works (D3).
- **Linked legs.** The activity page of a leg shows the multisport name and the file's legs as a row of pills (shared `PillTabs`) to move between them. No new table: legs are found by their shared `file_sha256` (D4).
- **One transaction per file.** All legs of a file are stored together or not at all, in import and in rebuild. The rebuild screen counts activity files (so its rows still add up to "Original files read") and shows the number of activities on its own line. The import summary adds the activity count when it differs from the file count (D5).
- **BREAKING (database format): schema v4.** `activities` gains `session_index` and `multisport`; the unique constraints change. There are no migrations: after updating, each profile shows the existing "Rebuild database" dialog, and the rebuild splits every multisport file already in the archive (D6).
- **Restore to watch writes each file once,** even when the owner selects several legs of one file (D7).
- **MCP.** Tools return legs as separate activities, each with its multisport kind. `get_activity` lists the sibling legs (id and sport, no positions). Totals leave out transitions, as the app does. The SQL tool description adds `session_index` and `multisport` (D7).

### Out of scope

- A stored parent activity or a combined race page with one map and chart for the whole race. The group row is built from the legs when the list is shown; there is no parent row in the database.
- Folding a transition into a neighbouring leg.
- Naming kinds beyond triathlon and duathlon (swimrun, brick and others are "Multisport").
- Reading `length`, `event`, `hr` (store-and-forward swim HR) or chained FIT data, which the normaliser does not read today.
- Editing, deleting, merging or re-splitting activities by hand. The app has no delete or hide command today.
- Changes to the watch banner count, which counts files before they are decoded.
- In-place SQLite migrations (ADR-004 rebuild rule).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `activity-import`: one activity per session; message-to-leg rule; all legs in one transaction; file-level duplicate rule over legs; import summary and rebuild counts with files and activities.
- `activity-list`: sport names per leg, including "Transition"; one group row per multisport activity; no "Transition" sport filter.
- `activity-detail`: a leg's page shows only that leg, names the multisport activity and links to the other legs of the file.
- `activity-totals`: each leg counts in its own sport in totals, the monthly chart and personal records; transitions count in none of them.
- `training-calendar`: one chip per multisport activity; calendar totals count legs by sport and leave out transitions.
- `watch-backup`: restoring several legs of one file writes the file once.
- `agent-access`: activity tools return legs as activities with their multisport kind, `get_activity` lists sibling legs, and totals leave out transitions.

## Impact

- **Front end (`src/`):** `src/shared/lib/fit/` (new `sessions.ts` for the split, `normalise.ts`, `zones.ts`, `types.ts`, `process-file.ts`), `src/features/import/lib/` (counts and summary), `src/features/settings/lib/run-rebuild.ts` (rows), `src/features/activity/` (leg pills), `src/features/activities/` (group rows), `src/features/calendar/` (one chip per multisport activity), `src/shared/lib/sports.ts` (`transition`, multisport names), `src/ipc/` wrappers and regenerated bindings.
- **Rust (`crates/vault-core`):** `db/schema.sql` and `db/schema.rs` (v4), `domain/activity.rs` (`session_index`, `multisport`), `import/save.rs` and `import/rebuild.rs` (legs in one transaction, counts), `queries/detail.rs` (sibling legs), `queries/list.rs` and `queries/calendar.rs` (multisport fields, no `transition` in the sport list), `queries/totals.rs` and `queries/records_dynamic.rs` (transitions left out), `watch/restore.rs` (one write per hash).
- **Tauri (`src-tauri`):** `commands/import.rs` and `commands/rebuild.rs` take the list of legs; `mcp/tools/read.rs` SQL description.
- **Fixtures:** `scripts/make-fixtures.mjs` and `scripts/fixtures/fit.mjs` gain synthetic multisport files.
- **Docs:** `docs/api/ipc.md`, `docs/api/mcp.md`, `docs/api/integrations.md` (FIT SDK section), `docs/research.md` (real-watch result), new ADR-028 and the `docs/adr/README.md` index.
- **Dependencies:** none.
