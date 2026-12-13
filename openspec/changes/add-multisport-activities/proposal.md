# Proposal

## Why

A FIT activity file from a multisport activity (triathlon, duathlon, brick, swimrun or any multisport profile) holds one Session message per leg, transitions included. Garmin says so: "When a user is engaged in a multi-sport activity, the summary data for each leg of the activity, including transitions, will be stored in separate Session messages within the same Activity file" ([Activity File](https://developer.garmin.com/fit/file-types/activity/)).

Today the normaliser (`src/shared/lib/fit/normalise.ts`, `firstSession` and `toActivity`) reads the sport, start time and totals from `sessionMesgs[0]` only, but builds streams, laps, heart-rate zones and best efforts from every record and lap in the file. A triathlon is stored as one "Open water swimming" activity with the swim's distance and time, the laps of all five legs, one chart and map for the whole race, and best efforts classed by the swim but computed over every leg. The headline totals disagree with the laps table, the bike and run count nowhere in totals or records, and nothing tells the owner. The code comment says multi-session files are "not handled yet".

The owner has decided: **one activity per leg**. Each session becomes its own activity with its own sport, totals, laps, streams, zones and best efforts, so each leg counts in the right sport's list, totals and records.

## What Changes

- **FIT normaliser splits multisport files.** A file with two or more sessions gives one `ParsedActivity` per session, in start-time order. Records and laps are assigned to a session by Garmin's rule (laps by `first_lap_index` and `num_laps`, otherwise by time span; records by time span). A file with one session is handled exactly as today. Rules for edges, gaps, overlaps and missing spans are in `design.md` (D1).
- **Transitions are ordinary activities** with the sport key `transition`, named "Transition" in the neutral colour. They are listed, totalled and shown in the calendar like any other activity, and get no Personal Records tab (D2).
- **Identity.** Each activity gets a `session_index`. The file hash and the `(device_serial, time_created)` duplicate key stay file-level: a file is imported whole or skipped whole, so import stays idempotent and "same activity from a second source" still works (D3).
- **Linked legs.** The activity page of a leg shows the file's legs as a row of pills (shared `PillTabs`) to move between them. No new table: legs are found by their shared `file_sha256` (D4).
- **One transaction per file.** All legs of a file are stored together or not at all, in import and in rebuild. The rebuild screen counts activity files (so its rows still add up to "Original files read") and shows the number of activities on its own line. The import summary adds the activity count when it differs from the file count (D5).
- **BREAKING (database format): schema v4.** `activities` gains `session_index`; the unique constraints change. There are no migrations: after updating, each profile shows the existing "Rebuild database" dialog, and the rebuild splits every multisport file already in the archive (D6).
- **Restore to watch writes each file once,** even when the owner selects several legs of one file (D7).
- **MCP.** Tools return legs as separate activities. `get_activity` lists the sibling legs (id and sport, no positions). The SQL tool description adds `session_index` (D7).

### Out of scope

- A combined "multisport" parent activity or race summary row.
- Hiding transitions or folding them into a neighbouring leg (listed as an open question).
- Reading `length`, `event`, `hr` (store-and-forward swim HR) or chained FIT data, which the normaliser does not read today.
- Editing, deleting, merging or re-splitting activities by hand. The app has no delete or hide command today.
- Changes to the watch banner count, which counts files before they are decoded.
- In-place SQLite migrations (ADR-004 rebuild rule).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `activity-import`: one activity per session; message-to-leg rule; all legs in one transaction; file-level duplicate rule over legs; import summary and rebuild counts with files and activities.
- `activity-list`: sport names per leg, including "Transition".
- `activity-detail`: a leg's page shows only that leg and links to the other legs of the file.
- `activity-totals`: each leg counts in its own sport in totals, the monthly chart and personal records; no Transition records tab.
- `watch-backup`: restoring several legs of one file writes the file once.
- `agent-access`: activity tools return legs as activities and `get_activity` lists sibling legs.

## Impact

- **Front end (`src/`):** `src/shared/lib/fit/` (new `sessions.ts` for the split, `normalise.ts`, `zones.ts`, `types.ts`, `process-file.ts`), `src/features/import/lib/` (counts and summary), `src/features/settings/lib/run-rebuild.ts` (rows), `src/features/activity/` (leg pills), `src/shared/lib/sports.ts` (`transition`), `src/ipc/` wrappers and regenerated bindings.
- **Rust (`crates/vault-core`):** `db/schema.sql` and `db/schema.rs` (v4), `domain/activity.rs` (`session_index`), `import/save.rs` and `import/rebuild.rs` (legs in one transaction, counts), `queries/detail.rs` (sibling legs), `queries/records_dynamic.rs` (no Transition tab), `watch/restore.rs` (one write per hash).
- **Tauri (`src-tauri`):** `commands/import.rs` and `commands/rebuild.rs` take the list of legs; `mcp/tools/read.rs` SQL description.
- **Fixtures:** `scripts/make-fixtures.mjs` and `scripts/fixtures/fit.mjs` gain synthetic multisport files.
- **Docs:** `docs/api/ipc.md`, `docs/api/mcp.md`, `docs/api/integrations.md` (FIT SDK section), `docs/research.md` (real-watch result), new ADR-028 and the `docs/adr/README.md` index.
- **Dependencies:** none.
