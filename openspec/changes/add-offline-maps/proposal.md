# Proposal

## Why

Routes already render on a clean fallback background when the Mac is offline, but roads, water, parks and place names disappear because OpenFreeMap tiles are fetched live. Letting the user search a city or region and save its map locally keeps full route context available offline with no paid API keys or accounts.

## What Changes

- **Place search before download:** search for a city, town or region in Settings > Offline maps using the free Photon geocoder (`https://photon.komoot.io/api/`) called from Rust. Each result shows its place name, region or country, coverage box and estimated download size before the user downloads it.
- **Bounded offline map packs:** extract only the selected bounding box from OpenFreeMap's weekly public PMTiles planet archive (`https://btrfs.openfreemap.com/areas/planet/<version>/tiles.pmtiles`, discovered via `https://btrfs.openfreemap.com/files.txt`) using HTTP Range requests, and store each pack as a local SQLite MBTiles file alongside locally cached `positron` (light) and `dark` styles, sprites and core Noto Sans font glyphs.
- **Safe download lifecycle:** stream download progress over a Tauri IPC Channel, support cancellation that removes partial `.tmp` files, check free disk space with a 100 MB safety margin, enforce a 250 MB cap per pack, install atomically and block new downloads while an app update is queued.
- **Offline-first map rendering:** serve local vector tiles, styles, sprites and glyphs through a MapLibre custom protocol (`av-map://`) backed by Tauri `ipc::Response` (no local HTTP server and no extra CSP network hosts). Tiles outside downloaded packs fall back to online OpenFreeMap when connected, or leave the existing blank route view when offline.
- **Manage packs and activity shortcut:** list, inspect (name, coverage summary, disk size, download date) and delete downloaded packs in Settings > Offline maps, shared across all profiles. Add a "Download map for this area" shortcut on the activity page using a padded bounding box around the route without ever sending route GPS coordinates to any search service.

Not built: full-planet downloads, paid map keys or user accounts, turn-by-turn routing or elevation contour layers, writing `.img` maps onto Garmin watches, or passive caching of browsed map tiles.

## Capabilities

### New Capabilities

- `offline-maps`: search places, download bounded OpenFreeMap vector map packs for offline viewing, manage saved packs, and render offline-first routes in light and dark modes.

### Modified Capabilities

None. (Builds on `activity-detail` and `app-updates` without altering their existing requirements.)

## Impact

- New ADR-013 for offline map pack format, extraction and local delivery (`docs/adr/`; originally drafted as ADR-012 before iCloud Drive sync took ADR-012).
- New shared `crates/vault-core/src/maps/` module using existing workspace crates (`flate2`, `rusqlite`, `rustix`, `serde_json`, `uuid`). `reqwest` (`0.13.5`, already in `Cargo.lock` via `tauri-plugin-updater`) becomes a direct dependency of `src-tauri` for Rust-side HTTP calls.
- New shared folder `~/Library/Application Support/dev.activityvault.desktop/maps/` holding `packs.json`, `packs/<uuid>.mbtiles` and `assets/` (styles, sprites and fonts), outside per-profile databases so all profiles share downloaded maps and app updates preserve them.
- New Tauri commands and `ts-rs` bindings in `src/ipc/maps.ts` and `docs/api/ipc.md`.
- `docs/api/integrations.md` updated with OpenFreeMap weekly PMTiles downloads and Photon geocoder details; `AGENTS.md` Principle 3 updated to document opt-in offline map search and download.
