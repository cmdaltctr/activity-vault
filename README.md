<p align="center">
  <img src="src-tauri/icons/128x128@2x.png" width="88" height="88" alt="Activity Vault icon" />
</p>

# Activity Vault

A small macOS app that keeps every activity from your Garmin watch safe on your own Mac, and shows it clearly.

Garmin watches have little storage and overwrite old activities when they are full. Activity Vault copies each activity off the watch, keeps the original file forever, and shows your routes, heart rate, elevation and monthly totals. Nothing goes to the cloud.

> Status: active development on Apple Silicon macOS. Completed specs live in `openspec/specs/` and `openspec/changes/archive/`.

## Features

- **Profiles**: one per person, each with its own separate data. A profile can hold several watches.
- **Import**: plug in the watch and the app finds new activity (`GARMIN/ACTIVITY`) and 24/7 monitoring (`GARMIN/MONITOR`) `.FIT` files. You can also import a folder or a Garmin Connect export `.zip`. Duplicates are skipped.
- **Safe archive**: original `.FIT` files are kept unchanged and checked with SHA-256. The SQLite database can always be rebuilt from them.
- **Overview & Personal Records**: monthly, yearly and all-time totals per sport, plus a read-only Personal Records view with wrapping tabs that automatically includes every recorded sport (`Steps`, `Running`, `Cycling`, `Pool Swimming`, `Strength`, `Yoga`, plus Hiking, Walking, Alpine skiing, Cardio training and any other imported sport) across `12 Weeks`, `6 Months`, `1 Year` and `All Time`.
- **Training Calendar**: `Week`, `Month` (with toggleable Weekly Totals column and sport-filtered Month Totals bar) and `Year` (12 mini-months with day activity bars) views showing completed activities alongside saved workout templates. Create new workouts inline from the schedule modal or from the Workouts page, and sync schedules safely to a watch via `FIT_TYPE_7` in `GARMIN/NEWFILES`.
- **Activity page**: sticky route map (stacked or side-by-side with charts), linked heart-rate, elevation and speed/pace charts, plus tabbed **Stats**, **Laps** (sortable with summary row) and **Time in Zones** (5-zone heart-rate breakdown).
- **Heart Rate & Steps**: dedicated 24/7 monitoring pages (`1 Day`, `7 Days`, `4 Weeks`, `1 Year`, `All`, plus `Year`, `Start date` and `End date` pickers you can type into (`DD/MM/YY`) or pick from a calendar) merging monitoring files and recorded activities per day so watch and Garmin Connect imports combine seamlessly without hiding recent or historical data.
- **Offline maps**: optional bounded regional PMTiles map packs (OpenFreeMap) so route maps render with Wi-Fi turned off.
- **Watch backups, transfers, safe eject & iCloud sync**: verified full watch snapshots (`SHA256SUMS`) with download, verify, restore and delete-to-Bin actions, safe course/workout/calendar transfer into `GARMIN/NEWFILES`, one-click safe watch eject and dark/light theme switching in the sidebar footer, and automatic-by-default iCloud Drive backup sync (with per-Mac toggles to disable auto-sync or disable iCloud sync completely).
- **Tabbed Settings & Diagnostic Logs**: organised into wrapping tabs including **Garmin Connect** export import (with progress bar), a live filterable **Logs** viewer (`All`, `Warning`, `Error`, pause, copy, clear) and a collapsible sidebar.
- **Auto-update**: the app checks GitHub Releases on launch and offers **Update and restart**.
- **AI agent access (optional)**: a read-only stdio MCP server (`--mcp`) with per-profile privacy levels (`off`, `stats`, `stats_routes`) plus `get_app_logs` for privacy-safe troubleshooting.

## Requirements

- A Mac with Apple Silicon (M1 or later).
- A Garmin watch that shows up as a USB drive (mass storage). Tested with a Fenix 3 HR. On a Fenix 5 or 5S, set **Settings > System > USB Mode > Mass Storage**.

## Install

1. Download the latest `.dmg` from [Releases](https://github.com/cmdaltctr/activity-vault/releases).
2. Open it and drag **Activity Vault** to **Applications**.
3. Open the app. macOS blocks it the first time, because the app is not signed with a paid Apple Developer ID.
4. Go to **System Settings > Privacy & Security** and click **Open Anyway**. You do this once.

Later versions install from inside the app with **Update and restart**.

## Privacy

- All data stays in `~/Library/Application Support/dev.activityvault.desktop/` on your Mac.
- The only network calls are map tiles from [OpenFreeMap](https://openfreemap.org) and update checks against GitHub Releases.
- If you turn on agent access for a profile, the agent sends what it reads to its AI provider. GPS routes are shared only if you choose "Stats and routes".

## Development

Stack: Tauri 2, React 19, TypeScript, Rust, SQLite, [Astryx](https://astryx.atmeta.com), MapLibre GL, uPlot, and Garmin's official FIT SDK.

```bash
npm install
npm run tauri dev     # run the app
npm run check         # lint, types, file-length rule, and all tests
```

- Read `AGENTS.md` first. It holds the architecture, rules and conventions (for people and AI agents).
- Plans and specs: `openspec/`. Decisions: `docs/adr/` and `docs/tdr/`. Research: `docs/research.md`.
- Never commit real activity files or databases. Tests use synthetic files from `scripts/make-fixtures.mjs`. `npm run check` includes a privacy scan.

## Licence

[MIT](LICENSE).

Not affiliated with or endorsed by Garmin. Garmin and Fenix are trademarks of Garmin Ltd. or its subsidiaries.
