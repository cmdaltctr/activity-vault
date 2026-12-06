<p align="center">
  <img src="src-tauri/icons/128x128@2x.png" width="88" height="88" alt="Activity Vault icon" />
</p>

# Activity Vault

A small macOS app that keeps every activity from your Garmin watch safe on your own Mac, and shows it clearly.

Garmin watches have little storage and overwrite old activities when they are full. Activity Vault copies each activity off the watch, keeps the original file forever, and shows your routes, heart rate, elevation and monthly totals. Nothing goes to the cloud.

> Status: in development. The first version is planned in `openspec/changes/add-mvp-activity-vault/`.

## Features (first version)

- **Profiles**: one per person, each with its own separate data. A profile can hold several watches.
- **Import**: plug in the watch and the app finds new activities. You can also import a folder or a Garmin Connect export `.zip`. Duplicates are skipped.
- **Safe archive**: original `.FIT` files are kept unchanged and checked with SHA-256. The database can always be rebuilt from them.
- **Activity page**: route on a map, heart-rate, elevation and speed charts with a linked cursor, and laps.
- **Totals**: distance, time and count per sport for each month and year.
- **Light and dark mode**, following macOS.
- **Watch backups and transfers**: verified full watch snapshots (`SHA256SUMS`), safe restore of settings or activities to `GARMIN/NEWFILES`, plus sending GPS routes as courses and interval workouts.
- **Auto-update**: the app offers new versions on launch.
- **AI agent access (optional)**: a read-only MCP server, so an agent such as Claude can answer questions about your data. Off by default for each profile.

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
