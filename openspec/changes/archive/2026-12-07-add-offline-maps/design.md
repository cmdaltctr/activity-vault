# Design

## Context

See `proposal.md` for motivation and `specs/offline-maps/spec.md` for required behaviour. Builds on `add-mvp-activity-vault` (`RouteMap.tsx`, `VaultPaths`, update guard, `ipc::Response` and `Channel`).

Verified external facts (2026-12-06):

- OpenFreeMap publishes weekly full-planet PMTiles archives at `https://btrfs.openfreemap.com/areas/planet/<version>/tiles.pmtiles`, listed in `https://btrfs.openfreemap.com/files.txt` (verified `areas/planet/20261122_124456_pt/tiles.pmtiles`, HTTP/2 200, `accept-ranges: bytes`, 87,618,190,068 bytes).
- OpenFreeMap styles `https://tiles.openfreemap.org/styles/positron` and `https://tiles.openfreemap.org/styles/dark` use the same `openmaptiles` vector schema, sprite sheet `https://tiles.openfreemap.org/sprites/ofm_f384/ofm`, and three fonts (`Noto Sans Regular`, `Noto Sans Bold`, `Noto Sans Italic`) from `https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf`, plus an optional low-zoom `ne2_shaded` raster layer (`maxzoom: 6`).
- Photon (`https://photon.komoot.io/api/?q=<query>&limit=6`) is free with no API key and returns GeoJSON features with `properties.extent` (`[minLon, maxLat, maxLon, minLat]`) or point geometry.
- MapLibre GL JS 6.21 supports `maplibregl.addProtocol(scheme, handler)` on the main thread and forwards worker tile and asset requests to it with `AbortController` support.
- `Cargo.lock` already includes `reqwest` `0.13.5` (via `tauri-plugin-updater`), `flate2` `1.1`, `rusqlite` `0.43`, `rustix`, `serde_json` and `uuid`.

## Goals / Non-Goals

**Goals:** downloadable city and regional OpenFreeMap packs with identical offline Light/Dark styling, streaming progress and cancel, shared local storage across profiles, strict privacy boundaries, and minimal CSP changes.

**Non-Goals:** full-planet downloads, routing or elevation contours, third-party map tiles or accounts, Garmin watch `.img` map uploads, or passive caching during normal browsing.

## Decisions

### D1. OpenFreeMap weekly PMTiles planet archive

Extract bounding-box tiles from the latest weekly `areas/planet/<version>/tiles.pmtiles` discovered from `https://btrfs.openfreemap.com/files.txt` instead of hammering `tiles.openfreemap.org/planet/...` per tile.

- **Why:** keeps the exact OpenMapTiles vector schema used by `positron` and `dark`, supports HTTP byte-range reads against Cloudflare R2, and honours OpenFreeMap fair-use guidance.
- **Alternative rejected:** scraping individual `.pbf` tiles from `tiles.openfreemap.org` (slow, thousands of small requests, violates bulk-scraping expectations) or integrating Protomaps daily builds (different schema, would require maintaining separate custom map styles).

### D2. Place search via Photon in Rust

Place queries go from the UI (debounced 400 ms) through a Tauri command to `src-tauri`, which queries `https://photon.komoot.io/api/`.

- **Why:** Rust owns all HTTP calls (`AGENTS.md` Section 4), Photon has no browser CORS guarantees, and Rust can enforce a >= 1 request per second rate limit with a descriptive `User-Agent`. When a result omits `properties.extent`, Rust computes a default 15 km square bounding box around its point coordinates.
- **Privacy rule:** only the search text leaves the Mac. Activity GPS points are never sent to Photon.

### D3. Minimal PMTiles v3 reader and coalesced range planner in vault-core

Implement pure PMTiles v3 header parsing, varint root/leaf directory decoding, Hilbert `(z, x, y)` to `tile_id` conversion, and coalesced HTTP Range batch planning (merging adjacent tile byte ranges up to 2 MB chunks) in `vault-core/src/maps/`.

- **Why:** avoids adding pre-release crates or `unsafe` code under workspace `unsafe_code = "forbid"`, and lets unit tests and `cargo mutants` run fast offline against a synthetic PMTiles v3 fixture.
- **Alternative rejected:** pulling an external async PMTiles crate with extra HTTP/codec dependencies.

### D4. Shared MBTiles storage and cached style assets

Save packs under shared `VaultPaths::maps_dir()` (`~/Library/Application Support/dev.activityvault.desktop/maps/`):

```text
maps/
  packs.json
  packs/<uuid>.mbtiles
  packs/*.tmp
  assets/
    styles/positron.json
    styles/dark.json
    sprites/ofm.{json,png,@2x.json,@2x.png}
    fonts/<fontstack>/<range>.pbf
```

- **Why:** map data holds no personal activity tracks, so sharing across profiles avoids duplicate downloads and app updates leave `Application Support` untouched. Writing each pack to `packs/<uuid>.mbtiles.tmp`, calling `sync_all()`, verifying schema and metadata, and atomically renaming matches `AGENTS.md` Section 5.
- **Bounds and limits:** include zoom levels `0..=5` over the region plus requested zooms `6..=14` over the bounding box so zooming out works offline. Refuse packs estimated or measured above 250 MB, and verify free disk space covers the estimate plus 100 MB using `rustix::fs::statvfs`.
- **Shared assets:** cache `positron` and `dark` style JSONs, sprite files (`ofm_f384`), and Latin/common Unicode font glyph ranges (`0-255` through `768-1023`, plus symbol ranges used by the style) on first download if missing or stale.

### D5. Offline-first MapLibre custom protocol (`av-map://`)

Register `addProtocol('av-map', ...)` in `RouteMap.tsx` backed by two binary `ipc::Response` commands (`read_offline_map_tile` and `read_offline_map_asset`).

- **Why:** MapLibre proxies worker requests through the main-thread `addProtocol` handler, eliminating any local localhost HTTP server, open port, or CSP expansion (`connect-src` stays limited to `ipc: http://ipc.localhost https://tiles.openfreemap.org`). Rust serves uncompressed MVT bytes (gunzipping with `flate2` if stored compressed in MBTiles).
- **Fallback chain:** rewritten offline style JSON points `openmaptiles` vector source to `av-map://tiles/{z}/{x}/{y}.pbf`, `glyphs` to `av-map://fonts/{fontstack}/{range}.pbf`, and `sprite` to `av-map://sprites/ofm`, omitting `ne2_shaded` so offline maps do not stall waiting on shaded raster tiles. When `av-map://tiles/...` finds no matching tile locally, `RouteMap`'s protocol handler fetches `https://tiles.openfreemap.org/planet/latest/{z}/{x}/{y}.pbf` if online, or returns an empty response cleanly when offline so MapLibre never blocks route rendering.

### D6. Cancellation, startup cleanup, and update guard

- Hold an `AtomicBool` cancellation flag and `JoinHandle` slot in `AppState` for the active map download (`one` concurrent download at a time). Cancelling stops HTTP range requests and deletes `packs/<uuid>.mbtiles.tmp`.
- On launch, remove any stale `maps/packs/*.tmp` files alongside existing `import-*` cache cleanup.
- Refuse new map downloads with `update_pending` whenever the app updater has an update queued for restart.

### D7. UI integration (Astryx)

- **Settings > Offline maps:** search input with debounced results showing name, region/country, bounding box size and estimated download MB; live progress bar + Cancel button; Saved maps list with coverage, disk size, created date and Delete confirmation.
- **Activity page:** "Download map for this area" button beside map controls when the route bounding box is not already covered by saved packs. Opens a compact confirmation with a user-editable local pack name (default e.g. activity name or date) and estimated size.

## Risks / Trade-offs

- [OpenFreeMap weekly bucket layout or `files.txt` changes] → Discover the latest `.pmtiles` path dynamically from `files.txt`, pin parsing with tests, and fail with a clear plain-English error if missing.
- [Photon public API rate-limits or goes offline] → Debounce in UI (400 ms), throttle in Rust (>= 1 req/s), send a clean `User-Agent`, and explain the error plainly while still allowing Activity-area downloads from local route bounds.
- [Range download takes longer than expected on slow Wi-Fi] → Batch adjacent tiles into coalesced ranges, stream byte and tile counts through `Channel`, and allow instant cancel with `.tmp` cleanup.
- [Style or glyph URLs drift between OpenFreeMap releases] → Rewrite the fetched `positron` and `dark` style JSON structurally in Rust rather than hardcoding layers, so upstream style updates continue working.
