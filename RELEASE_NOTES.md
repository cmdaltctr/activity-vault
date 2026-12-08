<!--
Write plain-English release notes for users under `## Unreleased` (or `## X.Y.Z`).
Sections map to the in-app What's New dialog:
- `### Highlights` (or any custom highlight heading)
- `### Details` (short plain-English context paragraph)
- `### Added`
- `### Changed`
- `### Fixed`
When `RELEASE_NOTES.md` is updated in a release, `release.yml` publishes these notes to GitHub Releases and the in-app updater. Otherwise it falls back to cleaned commit notes.
-->

## Unreleased

### Fixed

- Updating Activity Vault on macOS now waits for LaunchServices to finish closing the previous instance, refreshes the updated app bundle registration, and retries reopening if needed so the app reliably restarts on its own.

## 0.3.0

### Highlights

- Data tables now open at relaxed natural widths instead of stretching columns across empty space, with Excel-style hover-and-drag column resizing that remembers your widths across restarts.

### Added

- Hover-and-drag column border resizing on Overview, Personal Records, Activities, and Laps tables, including the last column, with a full-height guide line during drag.
- Persistent per-table column width storage so resized widths stay saved after restarting Activity Vault.
- Double-click any column border (or press End while focused) to reset that column to its default width.

### Changed

- Overview, Personal Records, Activities, and Laps tables now size to the sum of their column widths and scroll horizontally only when wider than the window.

## 0.2.1

### Fixed

- Updating or restarting Activity Vault on macOS now waits for the previous instance to exit before reopening the app, so it reuses your existing Dock icon instead of adding a duplicate.

## 0.2.0

### Highlights

- Update notices stay compact at the top of the window, with a dedicated What's New view for reading changes in plain English.

### Details

The changes below improve how updates are presented inside Activity Vault and how release notes are published.

### Added

- What's New dialog with grouped sections (Highlights, Details, Added, Changed, Fixed) and category icons.
- Curated `RELEASE_NOTES.md` support in the release pipeline so every release ships plain-English notes instead of raw commit logs.

### Changed

- Update banner now shows a single-line summary alongside What's New, Later, and Update and restart buttons.

### Fixed

- Long release notes no longer expand across the window header or clip the Update and restart button.

## 0.1.0

### Highlights

- First release of Activity Vault for Apple Silicon Macs, keeping original Garmin `.FIT` files verified and local.

### Added

- Multi-profile local activity vaults with SHA-256 verified `.FIT` archives, idempotent imports, and database rebuilds.
- Interactive activity routes with MapLibre GL, bounded offline map packs, and synced uPlot performance charts.
- Overview totals, Personal Records with auto-discovered sports, Heart Rate and Steps tracking, and Training Calendar with Garmin watch schedule sync.
- Verified Garmin USB watch snapshots, safe `GARMIN/NEWFILES` course and workout transfers, iCloud Drive backup sync, and an opt-in read-only MCP server.
