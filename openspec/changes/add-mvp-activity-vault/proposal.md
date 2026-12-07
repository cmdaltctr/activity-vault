# Proposal

## Why

Garmin watches have very little storage (the Fenix 3 HR has about 25 MB) and overwrite old activities when full. Garmin Connect is the only other copy, and it is a cloud service outside our control.

We want a local, permanent home for every activity from every watch in the household, with a clear view of routes, heart rate, elevation and monthly totals.

Research is done and the stack is approved. A real-data test read all 72 files on the Fenix 3 HR without error, so we can build now.

## What Changes

- New macOS app (Tauri v2, React 19, Astryx design) that installs as a single `.app` on each Mac.
- Netflix-style profile picker at launch. Each profile has its own SQLite database and its own archive of original `.FIT` files.
- Import from a plugged-in Garmin watch (detected automatically), from a folder, or from a `.zip` (for example a Garmin Connect export).
- Every imported file is copied unchanged into the profile archive, and the copy is verified before any parsed data is stored. Duplicate files and duplicate activities are skipped.
- Activity list with date, sport, distance, duration and heart rate.
- Activity page with the route on a free map (MapLibre + OpenFreeMap), heart-rate, elevation and speed charts with a linked cursor, and a laps table.
- Totals page with this month and this year per sport, and a monthly bar chart.
- Light and dark mode that follows macOS.
- Rebuild a profile database from its archive of original files.
- **Releases and auto-update.** A release workflow cuts a version, then GitHub Actions builds it, gives it an ad-hoc code signature and signs the update with the Tauri updater key. Installed apps offer "Update and restart" on launch. The repo is public, under the MIT licence, with a README.
- Read-only MCP server mode (`--mcp`), so an AI agent can explain a profile's data. It is off by default for each profile. GPS positions are shared only with explicit permission.

**Out of scope for this change:**

- Covered by the follow-up change `add-watch-backup-and-transfer`: full watch backup and restore, sending courses or workouts to the watch.
- Deleting files from the watch.
- MTP-only watches.
- A heatmap of all routes, offline maps, personal records, GPX export.
- Editing activities, sync between Macs.
- Signing with a paid Apple Developer ID, Intel Macs.

## Capabilities

### New Capabilities

- `profiles`: create, rename, choose and delete profiles; keep each profile's data separate; remember which watch belongs to which profile.
- `activity-import`: find activity files on a watch, folder or zip; archive the original files; parse them; skip duplicates; rebuild a database from the archive.
- `activity-list`: list and filter a profile's activities.
- `activity-detail`: show one activity with its route, charts, summary and laps.
- `activity-totals`: show distance, time and count totals per sport for a month and a year, and a monthly chart.
- `appearance`: light and dark mode, and the Astryx look across the app.
- `app-updates`: check for a newer signed release on launch, install with one action, never touch user data.
- `agent-access`: read-only MCP server for AI agents, with a per-profile access level and no GPS unless allowed.

### Modified Capabilities

None. This is the first change in the project.

## Impact

- **New code:** a Cargo workspace (`crates/vault-core/` for core logic, `src-tauri/` for the Tauri shell and MCP mode) and `src/` in React and TypeScript.
- **Front-end dependencies:**
  - `@tauri-apps/api` and `@tauri-apps/cli` 2.x (the dialog and updater plugins are Rust only: the UI calls app commands, never a plugin)
  - `react` 19, `@astryxdesign/core` and `@astryxdesign/theme-neutral` 0.7.19, `@stylexjs/stylex` 0.19
  - `@garmin/fitsdk` 21.x, `maplibre-gl` 6.x, `uplot` 1.6, `@tanstack/react-query`
- **Rust dependencies:**
  - `rusqlite` 0.43 (features `bundled` and `hooks`), `sha2`, `zip`, `roxmltree`, `flate2`, `serde`, `thiserror`, `trash`, `uuid`, `ts-rs`
  - `rmcp` 3.x (official MCP Rust SDK, Apache-2.0) with `tokio`
  - the Tauri plugins `dialog` and `updater` (the restart after an update uses Tauri core, ADR-010)
- **Dev tools:** ESLint 10 with typescript-eslint, `eslint-plugin-react-hooks` and `eslint-plugin-react-refresh`; Prettier 3; lefthook 2; commitlint 21; fallow 3; Vitest, StrykerJS, `cargo-mutants`. Rust uses the built-in `rustfmt` and `clippy`.
- **Data on disk:** `~/Library/Application Support/dev.activityvault.desktop/` holds `profiles.json` and one folder per profile.
- **Network:** map tiles and styles from `tiles.openfreemap.org`, and the update feed and downloads from GitHub Releases. No other network calls.
- **Repo:** public on GitHub (free macOS runners), MIT licence. No real activity data, watch serials or personal paths in the repo. `scripts/check-privacy.mjs` checks this.
- **Privacy:** when the owner turns on agent access, the agent sends what it reads to its model provider. This is the only way data can leave the Mac, and it is opt-in per profile.
- **Distribution:**
  - First install: an ad-hoc-signed `.dmg` on GitHub Releases. Each Mac needs a one-time "Open Anyway" in System Settings.
  - Later versions arrive through the in-app updater.
- **CI:** GitHub Actions (`ci.yml` on pull requests, `release.yml` by hand until the MVP is done) with `semantic-release` and `tauri-action`. Secrets: the Tauri updater signing key and its password, stored only as GitHub secrets.
