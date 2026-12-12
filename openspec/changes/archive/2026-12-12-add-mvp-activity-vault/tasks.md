# Tasks

Rules for every task: follow `AGENTS.md`. Risky logic is test-first, with a mutation check (AGENTS.md section 8). Update `docs/api/` in the same task as any new command, tool or integration. No file over 500 lines (tests 700).

Two PRs. PR 1 (`chore/bootstrap`, sections 1-3) sets up the repo, tooling and release pipeline. Merging it publishes nothing, because `release.yml` stays manual. PR 2 (`feat/add-mvp-activity-vault`, sections 4-12) builds the app.

## 1. Repo and decision records (PR 1)

- [x] 1.1 Run `scripts/check-privacy.mjs` (task 2.5 writes it; for this first commit use the same patterns with `grep`), then make the initial commit of docs, OpenSpec, LICENSE and README on `main`. Then create the branch `chore/bootstrap`. Verify: `git log` and `git branch --show-current`
- [x] 1.2 Create `docs/adr/` with a template and index. Write ADR-001 Tauri v2, ADR-002 SQLite over Turso, ADR-003 `@garmin/fitsdk` over `fitparser`, and ADR-004 one database and hash-named archive per profile. Verify: each follows the template and links `docs/research.md`
- [x] 1.3 Write ADR-005 MapLibre and OpenFreeMap, ADR-006 uPlot, ADR-007 ad-hoc signing, ADR-008 stdio MCP mode with access levels and an allowlist authorizer, and ADR-009 GitHub Releases updater with a tag-only semantic-release. Verify: `docs/adr/README.md` indexes all 9
- [x] 1.4 Create `docs/tdr/` with a template and index. Write TDR-001 for the FAT `chflags` warning. Verify: the index lists it
- [x] 1.5 Create `docs/api/ipc.md`, `docs/api/mcp.md` and `docs/api/integrations.md`. Fill in the integrations: watch USB layout, FIT SDK, OpenFreeMap with the tested CSP, Garmin Connect export, GitHub Releases. Verify: every external system in the proposal's Impact is listed

## 2. Scaffold and tooling (PR 1)

- [x] 2.1 Scaffold Tauri v2, React, TypeScript and Vite, plus a Cargo workspace with `crates/vault-core` and `src-tauri`, matching the AGENTS.md folder layout. Set the bundle ID `dev.activityvault.desktop`. Verify: `npm run tauri dev` opens a window and `cargo test -p vault-core` runs
- [x] 2.2 Install the front-end packages at the proposal versions, including `@stylexjs/stylex` and TanStack Query, and run `astryx init`. Verify: an Astryx `Button` renders styled
- [x] 2.3 Add the Rust crates with workspace lints (`unwrap_used`/`expect_used` deny):
  - `rusqlite` with `bundled` and `hooks`
  - `sha2`, `zip`, `roxmltree`, `flate2`, `serde`, `thiserror`, `trash`, `uuid`, `ts-rs`
  - `rmcp`, `tokio`
  - `tauri-plugin-dialog`

  Verify: `cargo clippy --workspace -- -D warnings` passes

- [x] 2.4 Set up a strict tsconfig, ESLint, Prettier, rustfmt and Vitest with `mockIPC`.
  - ESLint 10 flat config: typescript-eslint strict type-checked, `eslint-plugin-react-hooks` recommended, `eslint-plugin-react-refresh`, and `no-restricted-imports` for `@tauri-apps/*` outside `src/ipc/`. Prettier owns formatting, so no style rules in ESLint.
  - Prettier 3 with `.prettierignore` (`src/ipc/bindings/`, `target/`, `dist/`, `CHANGELOG.md`). Default `rustfmt`.
  - Scripts: `lint`, `lint:fix`, `format`, `format:check`.
  - Verify: a deliberate `@tauri-apps/api/core` import in a feature file fails lint, a floating promise fails lint, and a badly formatted `.ts` and `.rs` file each fail `format:check`
- [x] 2.5 Add the check scripts and `npm run check`.
  - `scripts/check-file-length.mjs`: 500 lines (700 for tests), skips `src/ipc/bindings/`.
  - `scripts/check-privacy.mjs`: scans all tracked text files for home paths and emails, and for the values in a git-ignored `.privacy-deny` file (real watch serials, names). It flags tracked `.fit` (outside `fixtures/fit/`) or `.db` files. `LICENSE` is exempt from the name check.
  - `npm run gen:types` (ts-rs with `TS_RS_EXPORT_DIR`) and a drift check.
  - fallow as a pinned dev dependency, with `.fallowrc.json`: entry points `src/main.tsx` and `scripts/*.mjs`, ignore `src/ipc/bindings/` and `fixtures/`. Script `check:fallow` runs `fallow audit` (base `main`). Do not use `fallow init --hooks`: lefthook owns the hooks.
  - `npm run check`: format checks (Prettier, `cargo fmt --check`), lint (ESLint, clippy `-D warnings`), tsc, `fallow audit`, file length, privacy, drift, Vitest, cargo test.

  Verify: a 501-line dummy file, a dummy home-path line, a value from `.privacy-deny`, a stale binding, an unused exported function and a copied 30-line block each fail the check

- [x] 2.6 Add `scripts/make-fixtures.mjs`, writing to `fixtures/fit/`. It makes:
  - a synthetic walk with GPS and HR
  - an indoor ride with no distance
  - a pool swim (30 m pool, lengths, no GPS)
  - a yoga session with distance 0 and no laps
  - a file with no serial and no `localTimestamp`
  - a settings file
  - a damaged file
  - a 10,000-sample ride
  - malicious zips (path traversal, depth 4) and the depth-3 boundary zip. The 50,001-entry zip is about 4 MB, so the task 5.1 Rust test builds it in a temp folder at run time instead (zip writer as a dev-dependency feature)

  Allow `fixtures/fit/` in `.gitignore`. Verify: the decoder reads the valid files back

- [x] 2.7 Set the CSP from design D8, the fewest-permission capabilities and ad-hoc signing. Verify: `npm run tauri build` produces a `.dmg` that opens on this Mac
- [x] 2.8 Add git hooks with lefthook and commitlint (`lefthook.yml`, `commitlint.config.js` with `@commitlint/config-conventional`; hooks install on `npm install`).
  - `pre-commit` (parallel, staged files only): Prettier and ESLint `--fix` with `stage_fixed`, `cargo fmt` on `.rs`, privacy check.
  - `commit-msg`: `commitlint --edit {1}`.
  - `pre-push`: `npm run check`.

  Verify: a commit message "update stuff" is refused, a commit with a misformatted file is fixed and re-staged, and a push with a failing test is refused

## 3. Release pipeline (PR 1)

- [x] 3.1 Create the public GitHub repo (ask the owner first: this is outward-facing). Push `main` and `chore/bootstrap`. Put the full Releases URL in the README and the updater endpoint. Verify: the README renders and `scripts/check-privacy.mjs` passes on the whole history
- [x] 3.2 Generate the updater key pair with `tauri signer generate`. Store the private key and password as GitHub secrets and in a local file outside the repo. Put the public key in `tauri.conf.json`. Verify: the key never appears in git or logs
- [x] 3.3 Add `ci.yml` (pull requests, `macos-latest`, `npm run check`). Verify: the bootstrap PR runs green
- [x] 3.4 Add `release.yml` (runs on push to `main` plus `workflow_dispatch`) as in design D12 (done: v0.1.0 to v0.6.0 published by it).
  - Job 1: semantic-release with `releaseRules` for refactor and revert. It pushes the tag only and outputs the version and notes.
  - Job 2: check out the tag, run `scripts/bump-version.mjs` (`package.json`, `Cargo.toml`, `Cargo.lock`, `tauri.conf.json`), then `tauri-action@v1` creates the release with all assets.

  Verify: a manual run after the merge publishes v0.1.0 with `.dmg`, `.app.tar.gz`, `.sig` and `latest.json`

- [x] 3.5 Install v0.1.0 on the second Mac from the `.dmg` with "Open Anyway". Verify: it launches. Record any Gatekeeper behaviour in a TDR (owner confirmed on 2026-12-12: it launches; nothing beyond the expected "Open Anyway" step to record)
- [x] 3.6 Add `scripts/release-local.sh` and the project skill `.agents/skills/release/SKILL.md`, covering the normal flow, the manual flow, rollback and failure symptoms. Verify: `release-local.sh --check` runs its preflight without building
- [x] 3.7 Open PR 1 and merge it after CI and review. Then create `feat/add-mvp-activity-vault` from `main` (done: PR 1 merged)

## 4. Core: profiles and storage (vault-core)

- [x] 4.1 Test-first: `paths.rs` resolves the data folder from the bundle-ID constant, plus a test that the constant matches `tauri.conf.json`. Verify: `cargo test`
- [x] 4.2 Test-first: `profiles.json`.
  - Atomic load and save, create, rename.
  - Trimmed names that are unique ignoring case, on both create and rename.
  - UUID folders.
  - `time_zone` defaults to the Mac's zone; `agent_access` defaults to `off`.
  - Delete moves the folder to the Bin, closing the open connection first.

  Verify: `cargo test`, then the mutation check

- [x] 4.3 Test-first: watch ownership (link, look up by unit ID, move only with a confirm flag). Verify: `cargo test`, then the mutation check
- [x] 4.4 Test-first: per-profile schema and open.
  - `user_version`, a WAL pragma, `NOT NULL` duplicate key, `files.status`.
  - The MCP open: read-write without create, `query_only`, `busy_timeout`.

  Verify: `cargo test` that the tables exist, an MCP connection refuses a write, an MCP open works on a closed WAL database with no `-shm`, and a version mismatch returns a typed error

- [x] 4.5 Commands and typed `src/ipc/` wrappers for profiles; update `docs/api/ipc.md`. The delete command closes the open connection before it calls `ProfileStore::delete`. Verify: a Vitest test with `mockIPC`

## 5. Core: import pipeline

- [x] 5.1 Test-first: source scanning.
  - The folder or zip is chosen through a `tauri-plugin-dialog` command.
  - Any case, sub-folders, nested zips extracted into a cache folder.
  - `enclosed_name`, depth (the chosen zip is level 1), entry and size limits.
  - Cleanup at the end, and of leftovers at launch.

  Verify: `cargo test` on fixtures including the malicious zips, then the mutation check

- [x] 5.2 Test-first: SHA-256, the seen-file check (any status) and the archive write.
  - The archive path is `archive/<sha[0..2]>/<sha>.fit`.
  - Write `.tmp`, fsync, re-hash, rename. No partial file is left on failure.

  Verify: `cargo test`, then the mutation check

- [x] 5.3 Test-first: the TS decoder and normaliser in `src/shared/lib/fit/`.
  - Semicircles and SI units.
  - FIT-epoch `localTimestamp` converted to Unix seconds.
  - Offset rounded to 15 minutes; the profile time-zone fallback is flagged.
  - Laps and column streams.
  - Missing serial becomes 0; missing fields become nulls; a distance of 0 becomes null.
  - Sport name from sport and non-generic sub-sport; pool length and lengths for pool swims; activities with no laps.
  - Non-activity files are rejected.

  Verify: Vitest on fixtures, then StrykerJS on the normaliser

- [x] 5.4 Test-first: `save_activity`.
  - The duplicate-activity rule, including a missing serial.
  - `not_activity`, `duplicate_activity` and `damaged` hashes are recorded without an archive copy.
  - One transaction. Rows are written only after the archive is confirmed.

  Verify: `cargo test`, then the mutation check

- [x] 5.5 Import runner in the UI (scan, parse one file at a time, save, Channel progress, summary counts; damaged files do not stop the run). Verify: Vitest with `mockIPC`
- [x] 5.6 Watch detection.
  - Poll `/Volumes` every 3 s and read `GarminDevice.xml`.
  - Count files whose hash is not in `files`. Read only.
  - On `PermissionDenied`, show the "Removable Volumes" message.

  Verify: `cargo test` on a fake volume; a test that the source bytes are unchanged after import; a test that a duplicate-activity file no longer counts as new

- [x] 5.7 Test-first: the staged rebuild in Rust (`begin_rebuild`, `insert_rebuilt`, `commit_rebuild`, `abort_rebuild`; design D13), driven by synthetic `ParsedActivity` values. Verify: `cargo test` that counts match, duplicates are skipped, an abort keeps the old database, and no `-wal`/`-shm` is left over. Then the mutation check
- [x] 5.8 Rebuild runner in the UI (button in Settings, progress, result) using the shared decoder. Verify: Vitest with `mockIPC`
- [x] 5.9 Local-only test on the real backup.
  - Read `ACTIVITY_VAULT_REAL_DATA_DIR`.
  - Vitest decodes 72 activities and writes the normalised data to a temp file.
  - Rust saves the data twice: 72, then 0 new.
  - Both tests skip when the variable is not set.

  Verify: both pass on this Mac

- [x] 5.10 Update `docs/api/ipc.md` for the import and rebuild commands and write `docs/import.md`. Verify: the steps match the app

## 6. Core: queries

- [x] 6.1 Test-first: `list_activities` with sport, year and date-range filters, newest first. Verify: `cargo test`
- [x] 6.2 Test-first: `get_activity` and `get_series` (decompress, thin to N points keeping min and max, drop positions on request). Verify: `cargo test`, then the mutation check
- [x] 6.3 Test-first: totals per sport by local time for a month, a year or any date range (including the 00:30 UTC+8 case), and monthly distance per sport. Run under two `TZ` values. Verify: `cargo test`, then the mutation check
- [x] 6.4 Test that the totals equal the sum of the filtered list. Verify: it passes
- [x] 6.5 Commands and `src/ipc/` wrappers for queries; update `docs/api/ipc.md`. Verify: Vitest with `mockIPC`

## 7. Profile picker and shell UI

- [x] 7.1 Picker from an Astryx template (tiles, "Add profile", first-launch text, keyboard focus). Verify by hand against the `profiles` and `appearance` scenarios
- [x] 7.2 Create, rename and delete dialogs (colour palette, trimmed names, type-the-name confirm, watch-move warning). Verify: a Vitest test for the disabled delete button; check the rest by hand
- [x] 7.3 App header.
  - Navigation: List, Totals, Settings.
  - "Switch profile" and "Import folder or zip".
  - The watch banner: new count, "Up to date", progress, summary.
  - The update notice slot.

  Verify: by plugging in the Fenix 3 HR

- [x] 7.4 Settings view shell (sections: Updates, Database rebuild, Agent access) and the `user_version` mismatch prompt that offers a rebuild. Verify by hand

## 8. Activity list and activity page UI

- [x] 8.1 List page (Astryx Table, dash for missing values, units, tabular numbers), filters and empty state. Verify by hand against the `activity-list` scenarios, plus Vitest for the formatters
- [x] 8.2 Summary panel (pace and speed for every sport as in the `activity-detail` spec). Verify against the `activity-detail` scenarios
- [x] 8.3 MapLibre route view (positron and dark styles, route casing, fit bounds, start and finish markers, blank-style fallback, "No GPS"). Verify with Wi-Fi on and off (verified in built app on 2026-12-06: tiles render online; route, markers and clean background render with Wi-Fi off)
- [x] 8.4 uPlot charts linked to the map marker.
  - HR, elevation, and speed or pace.
  - Distance axis, or time when there is no distance.
  - Pace gaps at low speed.
  - Synced cursor; the marker hides on samples with no position.

  Verify: hovering at a known distance puts the marker at the right point

- [x] 8.5 Laps table (durations as m:ss). Verify: an activity with 5 or more laps shows them all
- [x] 8.6 Measure page load for the 10,000-sample fixture and the largest real activity. Verify: under 1 second, recorded in `docs/performance.md`

## 9. Totals and appearance UI

- [x] 9.1 Totals page and the stacked monthly chart with hover values.
  - Month and year views, with previous and next.
  - No move past the current month or year.
  - Empty state.

  Verify: against the `activity-totals` scenarios on 2019 real data

- [x] 9.2 Sport-to-colour map in `src/shared/lib/sports.ts`, and the token reader in `src/shared/lib/tokens.ts`, used everywhere. Follow macOS light and dark live in the app, map and charts. Verify: a Vitest test for the map, then switch the macOS appearance with the app open (verified live in built app on 2026-12-06)

## 10. Agent access (MCP)

- [x] 10.1 Test-first: access-level checks, and the series tool dropping positions in `stats`. Verify: `cargo test`, then the mutation check
- [x] 10.2 Test-first: the allowlist authorizer and the SQL tool.
  - `streams` is blocked in `stats`, with the "not shared" message.
  - `ATTACH`, `PRAGMA` and writes are refused.
  - One statement only, a 2 s time limit and a 500-row cap.

  Verify: `cargo test`, then the mutation check

- [x] 10.3 `--mcp` mode in `main.rs` with `rmcp` over stdio on `tokio`.
  - Tools: list_profiles, list_activities (with date range), get_activity, get_activity_series, get_totals (with date range), run_sql.
  - A new connection for each call. A version mismatch gives an error. Logs go to stderr only.

  Verify: an MCP handshake test that lists the tools

- [x] 10.4 Agent access settings section: level selector and privacy note, plus a copyable `claude mcp add` command and a Claude Desktop JSON entry, both with the shell-quoted app path. Verify by hand
- [x] 10.5 Write `docs/api/mcp.md`. Then connect Claude Code to the installed build and ask "How far did I cycle in 2019?". Verify: the answer matches the totals page (verified live against installed app on 2026-12-06: 242.8 km cycling in 2019 matched Overview > 2019)

## 11. Updates in the app

- [x] 11.1 Add the updater plugin (restart through Tauri core, ADR-010).
  - Launch check, the "Update available" notice, "Update and restart", "Later", and "Check for updates" in Settings.
  - The Rust update guard that refuses new imports and rebuilds once an update is queued.
  - Error states: download failed, and running from the disk image or a read-only location.

  Verify: a `cargo test` for the guard, and Vitest (mocked updater) for the notice states

- [x] 11.2 Switch `release.yml` to run on push to `main` as well as by hand. Verify: the workflow file and `AGENTS.md` section 12 agree

## 12. Integration

- [x] 12.1 Fresh install on this Mac: create a profile and import from the Fenix 3 HR. Verify: 72 activities, with totals matching `docs/research.md` (cycling 442.2 km, walking 135.1 km) (verified live on 2026-12-06: 442.2 km cycling; 72 original + 1 new walk = 73 activities)
- [x] 12.2 Re-plug the watch. Verify: it shows "Up to date". Then rebuild the database. Verify: the counts are the same (verified live on 2026-12-06: Fenix 3 HR banner showed "Up to date"; rebuild read 73 original files, stored 73 activities, 0 duplicates skipped, 0 damaged)
- [x] 12.3 Second Mac: create a profile and import the Fenix 5S (USB Mode: Mass Storage). Verify: 197 activities as in `docs/research.md`, pool swims show pace per 100 m, yoga shows no distance. Record any other differences in a TDR (verified live on 2026-12-06 on separate profile: 198 activities imported, 12 `lap_swimming` showing metres, `min/100 m` pace and `30 m` pool length, 106 yoga showing `–` distance, and MCP `stats` matched totals while blocking `streams`; recorded in TDR-009)
- [x] 12.4 Add the app UI rules (sport colours, map and chart conventions) to `AGENTS.md` section 10. Verify: they match the code
- [x] 12.5 Ship a second release (owner confirmed on 2026-12-12: both Macs update in the app and keep their data).
  - Verify: both Macs show "Update available".
  - Verify: they update without an "Open Anyway" step and keep all data.
  - Verify: the watch can still be read; check the Removable Volumes behaviour.

  Record the result in a TDR

- [x] 12.6 Run `npm run check` and `openspec validate add-mvp-activity-vault --strict`. Verify: both pass

## Workflow follow-up

- Open PR 2 from `feat/add-mvp-activity-vault` to `main`, watch CI, and handle review comments per the global rules.
- After merge, run `release.yml` and confirm the update reaches both Macs.
- Archive the change and verify the archived specs.
- Next change: `add-watch-backup-and-transfer`.
