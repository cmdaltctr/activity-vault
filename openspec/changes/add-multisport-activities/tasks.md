# Tasks

Test first: write each test, see it fail for the right reason, then implement. Rebase onto the parent-sport work from `fix/review-findings` before starting (design, Context).

## 1. Synthetic fixtures

- [x] 1.1 Extend `scripts/fixtures/fit.mjs` so `encodeActivity` can write several sessions (each with its own sport, sub-sport, samples, laps, `firstLapIndex`, `numLaps` and `messageIndex`, an optional session-referenced `time_in_zone`), in summary-last order (default) or summary-first order, and an Activity message with the session count.
- [x] 1.2 Add to `scripts/make-fixtures.mjs`: `triathlon.fit` (open-water swim, transition, cycling, transition, running, summary last, with lap indices, a record exactly on each boundary and 30 s of records in one gap), `triathlon-summary-first.fit` (same data, summaries first), `duathlon-no-lap-index.fit` (running, cycling, running, no `firstLapIndex`/`numLaps`). Run the script twice and confirm the files are byte-identical. Positions stay in the public park.

## 2. Split sessions in the normaliser (`src/shared/lib/fit/`, design D1, D8)

- [x] 2.1 `sessions.test.ts` (tests first): one session keeps every record and lap; sort by start time; a boundary sample goes to the later leg; overlap is cut at the next start; gap, before-first and after-last records are dropped; end falls back to `timestamp`, then to the next start; laps by `firstLapIndex`/`numLaps`; fallback to lap start times when indices are missing, out of range or overlap; equal start times do not throw.
- [x] 2.2 Implement `sessions.ts` (pure, under 500 lines, functions under 60 lines).
- [x] 2.3 `zones.test.ts`: a leg takes only its own session-referenced `time_in_zone` (by `referenceIndex`), then its own `timeInHrZone`, then its own samples; never another leg's message. A single-session file keeps today's fallback.
- [x] 2.4 `normalise.test.ts` and `decode.test.ts` against the fixtures: `triathlon.fit` gives five activities with sport keys `open_water`, `transition`, `cycling`, `transition`, `running`, each with its own totals, laps and streams (`time` from 0 at the leg start) and `multisport` `triathlon`; the duathlon fixture gives `duathlon`; a two-leg swim and run gives `multisport`; a single-session file gives none; shared serial, product, `timeCreated` and offset; `sessionIndex` 0 to 4; the run leg's best efforts come from the run leg only and the swim leg gets no running effort; summary-first and summary-last give equal output; a session with no start time gives `damaged`; every existing single-session fixture gives the same activity as before (one entry).
- [x] 2.5 Change `DecodeResult` to `activities: ParsedActivity[]` and `process-file.ts` to send the list; update `process-file.test.ts`.

## 3. Domain, schema and save (`crates/vault-core`, design D3, D5, D6)

- [x] 3.1 `ParsedActivity.session_index: u32` and `multisport: Option<MultisportKind>` (`domain/activity.rs`); regenerate bindings with `npm run gen:types`.
- [x] 3.2 `schema.sql`: `session_index` and `multisport` columns, `UNIQUE (file_sha256, session_index)`, `UNIQUE (device_serial, time_created, session_index)`; `SCHEMA_VERSION = 4`. Test: a v3 database opens with `SchemaMismatch { found: 3, expected: 4 }`.
- [x] 3.3 `save_tests.rs` (tests first): five legs stored in one transaction with one `files` row; refused before archiving when the list is empty, indices are not 0..n, legs disagree on serial, product, `time_created` or `multisport`, `multisport` is set on a single leg or missing on several, or any stream lengths differ; a failing insert of leg 3 rolls back every leg and keeps the verified archive copy; a second import of the same bytes is `DuplicateFile`; a different file with the same `(device_serial, time_created)` is `DuplicateActivity` with no archive copy and no new rows.
- [x] 3.4 Change `save_activity` to take `&[ParsedActivity]` and implement 3.3.
- [x] 3.5 `rebuild_tests.rs` (tests first): the triathlon gives five activities; `activity_files_stored` 1, `activities_stored` 5; the file rows add up to `files_read`; a duplicate multisport file is skipped whole; a failed leg leaves the old database in place after abort.
- [x] 3.6 Change `insert_rebuilt` to take the legs and add `RebuildCounts.activity_files_stored`.
- [x] 3.7 `tests/` cross-module test: import the triathlon, rebuild, and get the same activities (sport, start, totals, lap counts, sample counts) in the same order.

## 4. Queries (`crates/vault-core/src/queries/`, design D4, D7)

- [x] 4.1 `detail_tests.rs` (tests first): `get_activity` returns `legs` (id, `session_index`, sport) for every activity of the file, in order; a single-session activity has one leg; `legs` holds no position field.
- [x] 4.2 Add `ActivityLeg` and `legs` to `ActivityDetail`; regenerate bindings.
- [x] 4.3 `records_tests.rs`: no `transition` tab in `extra_tabs`; the run leg's 5 km is the running record. Implement the skip in `records_dynamic.rs`.
- [x] 4.4 `totals_tests.rs` and `list_tests.rs` (tests first): totals of the triathlon month equal the sum of the listed legs per sport with `transition` legs left out, under two `TZ` values; totals, the monthly chart and `list_sports` hold no `transition`. Implement the exclusion.
- [x] 4.5 `list_tests.rs` and `calendar_tests.rs` (tests first): every leg row carries `multisport` (`kind`, `firstLegId`, `legCount`, `sessionIndex`); a single-session row carries none; a sport filter returns the one matching leg with its `multisport` intact; calendar weekly and month totals leave out `transition`; the year view's day sports hold no `transition`. Add `MultisportRef` to `ActivityRow` and `CalendarActivityRow`; regenerate bindings.

## 5. Restore to watch (`crates/vault-core/src/watch/restore.rs`, design D7)

- [x] 5.1 `restore_tests.rs` (tests first): the same hash given twice writes one file and reports one; a hash already on the watch is skipped once.
- [x] 5.2 Drop repeated hashes, keeping the first, in `restore_activities_to_watch_with_progress`.

## 6. Tauri and MCP (`src-tauri`)

- [x] 6.1 `save_import_file` and `insert_rebuilt_file` take `activities: Vec<ParsedActivity>`; update `ipc_import_tests.rs` and the rebuild IPC tests; update `docs/api/ipc.md` (inputs, `RebuildCounts`, `ActivityDetail.legs`).
- [x] 6.2 MCP: `get_activity` returns `legs`; list rows carry `multisport`; the totals tool holds no `transition`; add `session_index` and `multisport` to the SQL tool description and note that legs share `file_sha256`; MCP test at "Stats only" that a leg's summary and `legs` hold no positions; update `docs/api/mcp.md`.

## 7. Front end (`src/`)

- [x] 7.1 `src/ipc/` wrappers for the new command inputs; `run-import.ts` and `run-rebuild.ts` send the leg list.
- [x] 7.2 `import-counts.test.ts` (tests first): `activities` counts legs; the summary adds "(5 activities)" only when activities differ from files. Implement in `import-counts.ts`.
- [x] 7.3 `run-rebuild.test.ts`: rows show "Activity files stored" in the rows that add up to "Original files read", and "Activities stored" after them. Implement `rebuildRows`.
- [x] 7.4 `sports.ts`: explicit `transition` entry, "Transition", `other` family; test.
- [x] 7.5 Activity page: leg pills with the shared `PillTabs` (`src/shared/ui/PillTabs.tsx`), shown only for two or more legs, labelled "<n> <sport name>", the open leg selected; choosing one opens that leg. Logic in a hook, page only composes. Test the hook; check the page by hand.
- [x] 7.6 Restore result text: say that a file is copied once when several legs of it were selected.
- [x] 7.7 `group-rows.test.ts` (tests first) in `src/features/activities/lib/`: two or more rows with one `firstLegId` make one group at the first leg's place, legs in leg order; sums of distance, moving time, elapsed time and ascent; a dash for distance when no leg has one; heart rate weighted by elapsed time over legs that have one; one leg alone stays an ordinary row marked for a badge; single-session rows are untouched. Implement the pure function.
- [x] 7.8 Activity list: group row with the kind's name ("Triathlon", "Duathlon", "Multisport" from `sports.ts`), expanding to its legs; kind badge on a lone leg. Astryx components only; check by hand.
- [x] 7.9 Calendar: one chip per multisport activity on the first leg's local date with the kind's name, summed distance and whole elapsed time, opening the first leg (test the chip-building function first); activity page shows the kind's name above the leg pills.

## 8. Decision record and docs

- [x] 8.1 Write `docs/adr/028-multisport-files-one-activity-per-session.md` from the template (design D1 to D6 and D9, Garmin sources, the real Fenix 3 HR file in `docs/research.md`) and add it to `docs/adr/README.md`. Link it from this design.
- [x] 8.2 `docs/api/integrations.md` (FIT SDK section): multisport sessions, the split rule and its sources.

## 9. Verify

- [ ] 9.1 Real-watch check (owner): the file structure was checked on 2026-12-13 with a Fenix 3 HR triathlon recording (`docs/research.md`, "Real multisport file"): five sessions, lap indices, `time_in_zone` references, no records outside spans, no whole-race session. Still to do with the finished code: import that file and confirm five legs under one "Triathlon" row. If a later real file breaks a rule, write a TDR and update this design first.
- [x] 9.2 Mutation check on changed core logic. TypeScript: StrykerJS with `--mutate` on `sessions.ts`, `normalise.ts`, `zones.ts`, `import-counts.ts`, `group-rows.ts`. Rust: do not run `cargo mutants` locally without the owner's say-so; hand-check 2 to 4 mutants per changed function (boundary `≤`/`<`, negated condition, dropped side effect) in `save.rs`, `rebuild.rs`, `restore.rs`, `detail.rs`, `list.rs`, `calendar.rs`, `totals.rs` and `records_dynamic.rs`. Report killed, fixed and equivalent.
- [x] 9.3 `npm run check` passes; `openspec validate add-multisport-activities --strict` passes.
- [ ] 9.4 Owner checks by hand: rebuild dialog after updating, the "Triathlon" row and its five legs in the list, the calendar chip, totals without transitions, the leg pills, and the rebuild result rows.
