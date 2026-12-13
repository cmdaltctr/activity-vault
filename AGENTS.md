# AGENTS.md - garmin-app

Personal macOS app that keeps every Garmin activity safe in one place and shows it clearly.
Working name: **Activity Vault**. Bundle ID `dev.activityvault.desktop` (fixed: the data folder depends on it).
macOS only (Apple Silicon). Ships as an ad-hoc-signed `.app` for two Macs. No accounts, no cloud, no hosting.
`CLAUDE.md` is a symlink to this file.

## 1. Read first

| File                     | What it holds                                                    |
| ------------------------ | ---------------------------------------------------------------- |
| `docs/research.md`       | Research, verified versions, real-watch test results             |
| `openspec/changes/*/`    | Active plans: proposal, specs, design, tasks                     |
| `docs/adr/`, `docs/tdr/` | Decision records (section 9)                                     |
| `docs/api/`              | Every IPC command, MCP tool and external integration (section 6) |
| `README.md`, `LICENSE`   | Public overview and install steps; MIT                           |

Status (2026-12-05): planning done. Changes `add-mvp-activity-vault` (build first) and `add-watch-backup-and-transfer` (after).

## 2. Principles

1. **Original files are the source of truth.** Archive and verify the original `.FIT` before storing any parsed data. Never change it. Every database can be rebuilt from the archive.
2. **Idempotent import.** The same file or activity imported twice adds nothing.
3. **Local first.** Network calls: map tiles (OpenFreeMap), opt-in place searches (Photon), opt-in route snapping (FOSSGIS Valhalla, ADR-023, ADR-024) and offline map region pack downloads (OpenFreeMap weekly PMTiles, ADR-013), and update checks (GitHub Releases). Data leaves the Mac only through opt-in MCP agent access per profile (section 7) or automatic-by-default iCloud Drive backup sync of profiles, archives and watch snapshots, with per-Mac toggles to disable auto-sync or disable iCloud sync completely (ADR-016).
4. **Watch is read-only by default.** The app writes to a watch only through explicit user actions, and only via `vault-core`'s single `write_to_newfiles` function into flat `GARMIN/NEWFILES` (ADR-011).
5. **Free.** No paid key, API or account.
6. **Simple.** Boring tools, few dependencies, small files.
7. **No shortcuts, no over-engineering.** Implement each task fully and correctly: no stubs, skipped checks or "fix later" hacks. Do not over-engineer a simple task: build only what the task needs.

## 3. Stack (approved, versions verified 2026-12-05)

- **Front end:** React 19, TypeScript, Vite, Astryx 0.7.19 (with `@stylexjs/stylex`), `@garmin/fitsdk` 21.223, MapLibre GL 6.21 with OpenFreeMap, uPlot 1.6.32, TanStack Query, Vitest.
- **Rust:** Tauri 2.13 with the plugins `dialog` and `updater` (restart through core `request_restart`, ADR-010); `rusqlite` 0.43 (features `bundled` and `hooks`); `rmcp` 3.12 with `tokio`; `thiserror`; `ts-rs`; `cargo test`.
- **Lint, format and hooks:**
  - TypeScript: ESLint 10 (flat config) with typescript-eslint 8 strict type-checked, `eslint-plugin-react-hooks` 7 and `eslint-plugin-react-refresh`.
  - Formatting: Prettier 3.10 for TS, CSS, JSON, Markdown and YAML. Rust: `rustfmt` and `clippy`.
  - Git hooks: lefthook 2.3 (`lefthook.yml`). Commit messages: commitlint 21 with the Conventional Commits config.
  - Code health (TS): fallow 3.53 (`.fallowrc.json`) for dead code, unused exports and dependencies, duplication, import cycles and complexity. In Rust, the compiler's `dead_code` warnings and clippy cover dead code (warnings fail the build).
- WAL is set with a pragma at open. It is not a Cargo feature.
- Do not add a dependency without giving a reason in the PR. If it shapes the design, also write an ADR.

## 4. Architecture

```
React UI ──(src/ipc only)──> Tauri commands ──> vault-core (archive, db, queries, import, profiles, paths)
Agent ──(stdio, --mcp)──────> MCP server ─────┘   short-lived query-only connection per call
```

- `vault-core` owns archiving, hashing, duplicate rules, SQLite writes and queries on normalised data. It does not depend on `tauri` or `rmcp`. Commands and MCP tools are thin adapters: they parse input, call core and map errors.
- FIT decoding lives in TypeScript (`src/shared/lib/fit/`, using `@garmin/fitsdk`). Import and database rebuild both use it. Rust never decodes FIT bytes. Rebuild is staged: the UI parses archived files and Rust writes a new database, then swaps it in.
- Rust owns all disk and SQLite access. The UI has no `fs`, `shell` or `http` plugin.
  - The UI never sends a file path. Folders and zips are chosen in a Rust command that calls `tauri-plugin-dialog`.
  - Bytes reach the UI through `ipc::Response`.
- `vault-core/src/paths.rs` resolves the data folder from the bundle-ID constant. The GUI and `--mcp` both use it, so they always open the same files.
- **GUI database access:** one connection, for the open profile (`Mutex<Option<Connection>>`). DB and file work runs in `spawn_blocking`.
- **MCP database access:** opens a new connection for each tool call:
  - `READ_WRITE` without `CREATE`. A plain read-only open fails on a WAL database when the `-shm` file is missing.
  - Then `PRAGMA query_only = ON` and `busy_timeout`.
  - Then an allowlist authorizer (section 7).
- Progress uses `tauri::ipc::Channel`, not events.
- Errors: `thiserror` in core. The app sends `{ kind, message }` to the UI.
- **Types:** `ts-rs` generates `src/ipc/bindings/`.
  - Generate them with `npm run gen:types`, which sets `TS_RS_EXPORT_DIR`.
  - Commit the bindings.
  - `npm run check` fails if they are out of date.

### Folder layout

```
Cargo.toml                    # workspace, shared lints
crates/vault-core/            # no tauri, no rmcp  (do not name it `core`: clashes with Rust's core)
  src/{lib,error,paths}.rs  src/domain/  src/db/{open,schema}.rs  src/db/schema.sql
  src/archive/  src/queries/  src/import/  src/profiles/  src/watch/  src/routes/  src/storage.rs
  tests/                      # cross-module tests (save + rebuild end to end, totals)
src-tauri/
  src/main.rs                 # --mcp -> mcp::run(), else app::run()
  src/{app,state,error}.rs  src/commands/  src/mcp/
  capabilities/  tauri.conf.json  build.rs
src/
  main.tsx  app/              # App, providers, view state, navigation
  ipc/                        # the ONLY place that imports @tauri-apps/*; bindings/ is generated
  features/<feature>/         # profiles, import, activities, activity, totals, settings, updates, watch, transfer, routes
    components/  hooks/  lib/   # tests sit next to the file: *.test.ts(x)
  shared/{ui,lib}/            # lib/fit (decode + normalise), units, dates, sports, tokens
  test/setup.ts               # mockIPC
fixtures/fit/                 # synthetic FIT files only (made by scripts/make-fixtures.mjs)
scripts/                      # make-fixtures, check-file-length, check-privacy, bump-version, release-local
docs/{research.md,api/,adr/,tdr/}
.github/workflows/            # ci.yml (PRs), release.yml
.agents/skills/release/       # project release skill
```

### Size and structure rules

- **No source file over 500 lines** (tests: 700). `scripts/check-file-length.mjs` is the only check. It counts raw lines in `.rs`, `.ts` and `.tsx` files and skips `src/ipc/bindings/`.
- Functions: aim for under 60 lines. Clippy `too_many_lines` is set to 80.
- One module, one job. Split by feature, not by type. Nesting at most 3 levels: use early returns.
- Pages only compose. Logic goes in hooks, maths in `lib/`. SQL only in `vault-core/src/{db,queries,import}`.
- Rust tests go inline in `#[cfg(test)]`. If a file would go over the limit, move its tests to `<name>_tests.rs` with `#[path]`.

## 5. Dos and don'ts

**Do**

- Archive and verify the original file before storing parsed data. One transaction per file.
- Open MCP connections as section 4 says: `query_only`, allowlist authorizer, and a new connection for each call.
- Keep capabilities and the CSP minimal: OpenFreeMap tiles and styles, `blob:` workers and images, and IPC. Record the tested CSP in `docs/api/integrations.md`.
- Use typed wrappers in `src/ipc/`.
- Write atomically: `.tmp`, fsync, rename. Watch writes to `GARMIN/NEWFILES` are the one exception: `write_to_newfiles` creates new files with `create_new(true)` + `sync_all()` without `.tmp` renames on FAT and checks batch size + 2 MB free space first (ADR-011).
- Use only synthetic fixtures in tests and docs.

**Don't**

- `unwrap`/`expect` outside tests (clippy denies it).
- Log GPS positions, file paths, names or serial numbers.
- Telemetry, crash reporting, remote scripts or fonts.
- Import `@tauri-apps/*` outside `src/ipc/` (ESLint `no-restricted-imports`). Tests may import `@tauri-apps/api/mocks` only (TDR-003).
- Hold a lock across `.await`.
- Send bulk data through events. Use `ipc::Response` or a Channel.
- Write to stdout in `--mcp` mode (it carries the protocol). Log to stderr.
- Delete or rename anything on a watch. Create sub-folders in `NEWFILES`.
- Depend on pre-release crates in `vault-core`.
- Commit `.fit` (except `fixtures/fit/`), `.db`, backups or real data.

## 6. APIs and integrations (keep `docs/api/` current)

Every boundary is listed in one place. Change the doc in the same PR as the code.

| Doc                        | Lists                                                                                                                                                                   |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/api/ipc.md`          | Each Tauri command: name, input, output, errors, which feature calls it                                                                                                 |
| `docs/api/mcp.md`          | Each MCP tool: name, input, output, access level needed                                                                                                                 |
| `docs/api/integrations.md` | Each outside system: watch USB layout, FIT SDK, OpenFreeMap, Garmin Connect export, GitHub Releases (updater), MCP clients. For each: version, terms, failure behaviour |

## 7. Privacy

- Activity data shows where people live and move. Treat it as private.
- In SQLite, positions are stored only in `streams`, including the route bounds. `activities` and `laps` never hold coordinates or place names. Saved routes (with their points, names and notes) live in `profiles/<uuid>/routes.json` outside SQLite (ADR-023).
- MCP access per profile: `off` (default) · `stats` (no positions, no route names or notes) · `stats_routes`. Check the level on every tool call. Route planning and route writes need the separate `agentWriteRoutes` permission; agents never change owner-imported `gpx` or `activity` routes.
- The SQL tool uses an allowlist authorizer:
  - It allows only `SELECT` and reads of `activities`, `laps` and `devices`. It allows `streams` only at `stats_routes`.
  - It denies `ATTACH`, `PRAGMA` and writes.
  - It runs one statement, stops after a time limit (progress handler) and returns at most 500 rows.
- Real data lives outside Git. The local-only test reads the folder in `ACTIVITY_VAULT_REAL_DATA_DIR` and skips when the variable is not set.

## 8. Tests: test what matters, prove it with mutants

Write the test first and see it fail for the right reason. Then implement. (The optional `s-test` skill has the method.)

**Must test** (test-first):

- archive and checksum
- duplicate rules
- rebuild from the archive, including duplicate skipping and a failed rebuild keeping the old database
- profile isolation
- local-time month grouping: run it under two different `TZ` values and get the same result
- totals equal the sum of the list
- the FIT normaliser: units, semicircles, FIT-epoch times, missing fields
- MCP query-only access and access levels
- zip extraction safety
- anything that writes to a watch

**Do not test**: Astryx or library internals, layout and styling, trivial getters. Check the UI by hand against the spec scenarios.

- Write one test for each spec SHALL or MUST that carries risk, plus one for its error case. Do not chase coverage.
- **Mutation check on changed core logic.** Kill every surviving mutant with a test, or mark it equivalent. Report the results as killed, fixed or equivalent.
  - Rust: `git diff main > "$TMPDIR/pr.diff" && cargo mutants -p vault-core --in-diff "$TMPDIR/pr.diff"`. Install with `cargo install cargo-mutants`.
  - TypeScript: StrykerJS (dev dependency) with the Vitest runner, `--mutate` set to the changed files.
  - If a tool cannot run, check 2-4 mutants per function by hand: boundary, negated condition, dropped side effect.
- Mock only outside I/O: Tauri IPC through `mockIPC`, the clock, and the file system root. Never mock business logic.
- `npm run check` is the local CI. It runs format checks (Prettier, `cargo fmt --check`), lint (ESLint, clippy with `-D warnings`), types, `fallow audit`, file length, privacy, bindings drift, Vitest and cargo test. The same command runs before every push (lefthook `pre-push`) and in `ci.yml`, so lint always runs before code leaves the Mac.
- `fallow audit` fails on new dead code, duplication or complexity in the changed files against `main`. Before you delete something fallow calls unused, confirm it with `fallow dead-code --trace <file>:<export>`.
  - Running it before you finish a task is pre-approved.
  - Run single test files freely.
  - Ask before other full-suite runs.

## 9. Decision records

Record decisions when they are made, major or minor. Use the template in the folder. If the `s-adr` or `s-tdr` skill is available, load it.

| Record | Folder      | For                                                                           |
| ------ | ----------- | ----------------------------------------------------------------------------- |
| ADR    | `docs/adr/` | Direction: stack, storage, data model, privacy, distribution ("why X over Y") |
| TDR    | `docs/tdr/` | Findings: workarounds, bugs, watch or FIT quirks, build or signing problems   |

Write the record in the same PR as the code. Link it from the OpenSpec design or task. Never rewrite an accepted record; supersede it.

## 10. UI (Astryx)

- The Astryx CLI 0.7.19 and its MCP server (`astryx`, tools `mcp__astryx__*`) are installed on the owner's Mac. The CLI manages the `astryx` skill: do not edit it.
- Start every page from a template: run `astryx build "<idea>"`, then `astryx template <name> <path>`. Read a component's props with `astryx component <Name>`.
- Use components and tokens only (`var(--color-*|--spacing-*|--radius-*)`). No raw `<div>`, hex or px. Theme changes go through the theme.
- **Exception:** the MapLibre and uPlot mount elements may be plain elements sized by their Astryx parent. Map and chart colours come from tokens, read at runtime by `src/shared/lib/tokens.ts`.
- One sport-to-colour map (Astryx categorical palette) in `src/shared/lib/sports.ts`, used by list, map, charts and totals.
  - Every sport family colour is also an Astryx Badge variant, so list badges match the map and charts. Only the `other` family is neutral. Profile colours (`PALETTE`) are separate and may use any data colour.
  - Canvas code (map, charts) reads plain colours through `tokens.ts` and redraws when `useAppearance()` (`src/shared/lib/use-appearance.ts`) changes.
- **Shared patterns: reuse them, do not rebuild them.** Before you build a control, look in `src/shared/ui/` for one that already does the job. Astryx's default for a control is not always the app's style.
  - **Tabs:** `PillTabs` (`src/shared/ui/PillTabs.tsx`): a wrapping row of pill buttons, the selected one primary, with an optional count badge. Never use the underlined Astryx `TabList` (ESLint blocks it).
  - **Dates on time-series pages** (Heart Rate, Steps, Sleep, Training & Fitness): `HealthPeriodStepper` and `HealthRangeSwitch`, then `HealthDateFilters` (Year, Start date, End date), driven by `useHealthDateState`. The Rust summary returns `available_years` for the Year list. Activities uses the same `DateBoundsInputs`. Never ship a stepper with no Year and Start/End pickers.
  - When you delegate UI work, name the shared component in the brief.
- Tabular numbers in tables. Units: km, m, km/h, min/km. Durations: h:mm (activities), m:ss (laps). A missing value is `DASH` from `src/shared/lib/units.ts`.
- **Map** (`src/features/activity/`):
  - OpenFreeMap `positron` in light mode and `dark` in dark mode. If the style fails, a blank style with only a background keeps the route visible.
  - The route is the sport colour over a dark casing (`--color-on-light`, dark in both modes), with green start and red finish markers, fitted to the route bounds. Keep the OSM attribution.
  - The MapLibre worker is bundled and loaded from a `blob:` URL, because the CSP allows workers only from `blob:` (`docs/api/integrations.md`).
- **Charts** (uPlot):
  - One instance per data type with one shared `cursor.sync` key. The cursor index moves the map marker; the marker hides on samples with no position.
  - X axis: distance, or elapsed time when the activity has no distance (the toggle is then hidden).
  - Pace (walking, running, hiking) is a gap below 0.5 m/s (`MIN_PACE_SPEED`). Pool swims and other sports show speed.
  - The activity page asks for at most 2,000 points. The totals chart stacks monthly distance per sport, with each sport's own value on hover.

## 11. Watches

| Watch               | USB                                                                                       | Notes                                                                                                                                    |
| ------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Fenix 3 HR          | Mass storage, `/Volumes/GARMIN`, 25 MB                                                    | Verified 2026-12-05: 72 activities, serial in FIT = `<Id>` in `GarminDevice.xml`                                                         |
| Fenix 5S (Sapphire) | USB Mode must be Mass Storage (Garmin mode is MTP, unsupported). `/Volumes/GARMIN`, 54 MB | Verified 2026-12-05: 197 activities, same layout as the 3 HR, serial in FIT = `<Id>`. Has pool swims, yoga (0 m) and a lap-less activity |

- The volume is FAT. Copying with `cp -p` prints harmless `chflags` warnings (and exits non-zero).
- Right after mounting, the watch can still rewrite system files (seen: `EDM/HASH.BIN` on the 5S). Activity files do not change.
- Manual backup: `<real data dir>/backups/<watch>-<id>/<date>/` with `SHA256SUMS`.

## 12. Releases and updates

- **Public repo, MIT licence.** Anything committed is public. `npm run check` runs `scripts/check-privacy.mjs` on every tracked file. It looks for home paths, emails, tracked `.fit` or `.db` files, and the private values listed in the git-ignored `.privacy-deny` file (watch serials, names). CI runs the same check without that file.
- **Release flow:**
  - `release.yml` runs on each push to `main` (task 11.2), and by hand (`workflow_dispatch`) for a retry.
  - Job 1 runs semantic-release. A breaking change (`!` or a `BREAKING CHANGE` footer) gives a major release. `feat` gives a minor release. `fix`, `perf`, `refactor` and `revert` give a patch (custom `releaseRules`). Other types give no release.
  - semantic-release only pushes the tag. It makes no commit, so branch protection is not in the way.
  - Job 2 checks out the tag and runs `scripts/bump-version.mjs` (`package.json`, `Cargo.toml`, `Cargo.lock`, `tauri.conf.json`).
  - Then `tauri-action@v1` builds on `macos-latest`, creates the GitHub release and uploads `.dmg`, `.app.tar.gz`, `.sig` and `latest.json`.
- Never label a commit `fix:` just to force a release.
- **Two kinds of signing, do not mix them up:**
  1. **Ad-hoc macOS code signature** (`signingIdentity: "-"`). No key and no secret.
  2. **Tauri updater signing key** (`TAURI_SIGNING_PRIVATE_KEY` and its password). It is kept only in GitHub secrets and one local file outside the repo. Never paste it into a chat, log or commit. A leaked key must be rotated, which needs a manual reinstall on both Macs.
- The app checks `releases/latest/download/latest.json` on launch and offers "Update and restart". Once an update is queued, a Rust guard blocks new imports, rebuilds and watch writes. The app restarts only when no such work is running.
- If GitHub Actions is down, run `scripts/release-local.sh <version>` (see `.agents/skills/release/SKILL.md`).
- Rollback stops distribution: remove `latest.json` from the bad release. It does not downgrade anyone. Fix forward.
- Updates must never touch profiles, databases or archives.

## 13. Workflow

- OpenSpec for non-trivial changes: propose, approve, apply, verify, archive. Prefer `openspec-update-change` over hand edits.
- Branch `feat/<change-id>` (or `chore/<topic>` for the bootstrap) in this checkout. PR to `main`. CI (`ci.yml`) must pass. Conventional Commits.
- **Git hooks (lefthook, installed by `npm install`):**
  - `pre-commit`: Prettier and ESLint `--fix` on staged files (fixed files are re-staged), a `rustfmt --check` on staged `.rs` files (run `cargo fmt` if it fails), and the privacy check.
  - `commit-msg`: commitlint. A wrong type means a wrong or missing release (section 12).
  - `pre-push`: `npm run check`. Nothing is pushed unless local CI passes.
  - Never bypass a hook (`--no-verify`, `LEFTHOOK=0`). Fix the cause instead.
- **Fix issues in our code, not in dependencies.**
  - Fix every lint, format, type and test failure the checks report in our code (`src/`, `crates/`, `src-tauri/`, `scripts/`), even if you did not cause it.
  - Do not lint, format or patch dependencies or generated files (`node_modules/`, `target/`, `src/ipc/bindings/`). Keep them in the tools' ignore lists.
  - Do not silence a check to pass it. An `eslint-disable` or `#[allow(...)]` needs a one-line reason, on a single line, never for a whole file.
  - A warning that comes from a dependency is not ours to fix. Note it in the PR, and upgrade the dependency only if the task needs it.
- Recurring project guards:
  - Workspace `unsafe_code = "forbid"` prohibits raw `libc` calls; use safe wrappers already in `Cargo.lock` (such as `rustix::fs::statvfs`).
  - Canvas colour reads (`resolveColour` in `src/shared/lib/tokens.ts`) must re-run whenever `Theme` mode or map style changes. Astryx `<Theme mode>` updates `data-theme` in a layout effect before child `useEffect` hooks run.
  - Local `npm run tauri build` checks without `TAURI_SIGNING_PRIVATE_KEY` must pass `--config '{"bundle":{"createUpdaterArtifacts":false}}'` (TDR-004); never read updater secrets in agent turns.
  - CI `release.yml` installs `semantic-release` outside `package.json` under `RUNNER_TEMP`; keep `NODE_PATH` set on that step so plugin resolution stays deterministic.
- British English in docs, comments and commits. Plain words, short sentences.
- Before you say a task is done: `npm run check` passes, `docs/api/` is updated, and an ADR or TDR is written where a decision was made.
