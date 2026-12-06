# ADR-013: Bounded OpenFreeMap PMTiles packs served over custom protocol

- **Date:** 2026-12-06
- **Status:** Accepted
- **Deciders:** Project owner

## Context

Activity routes already render on a blank fallback background when the Mac is offline ([ADR-005](./005-maplibre-and-openfreemap.md)), but roads, water, parks and place names vanish without network access. Downloading the full OpenFreeMap planet archive (~87.6 GB, verified 2026-12-06) is impractical for a personal desktop app, and scraping individual `.pbf` tiles from `tiles.openfreemap.org` violates fair-use guidance.

Activity Vault also enforces a strict local-first privacy model: no paid API keys, no user accounts, no local HTTP server ports, minimal Content Security Policy (CSP) hosts, and Rust ownership of all disk and network I/O. (Note: `add-offline-maps` planning docs originally referred to this record as ADR-012 before [ADR-012](./012-icloud-drive-archive-and-backup-sync.md) was accepted for iCloud Drive sync; this record takes the next free number, ADR-013.)

## Decision

Store user-chosen city and regional map packs locally as SQLite MBTiles extracted from OpenFreeMap's weekly full-planet PMTiles archive, and serve them to MapLibre GL JS through an `av-map://` custom protocol backed by Tauri IPC.

- **Place search (Photon in Rust):** Call the free Photon geocoder (`https://photon.komoot.io/api/?q=<query>&limit=6`, verified 2026-12-06) from `src-tauri` using `reqwest` `0.13.5` (already in `Cargo.lock` via `tauri-plugin-updater`), throttled to at most one request per second with a descriptive `User-Agent`. Only the typed query text leaves the Mac. Results without a bounding box fall back to a 15 km square around the returned point.
- **Bounded PMTiles extraction:** Discover the newest weekly planet file from `https://btrfs.openfreemap.com/files.txt` (`areas/planet/<version>/tiles.pmtiles`, HTTP/2 `accept-ranges: bytes` verified 2026-12-06). Implement a minimal, `unsafe`-free PMTiles v3 reader and Hilbert tile-ID planner in `vault-core`, coalescing adjacent tile reads into HTTP Range chunks up to 2 MB. Extract zooms `0..=5` over the region plus `6..=14` over the requested bounding box.
- **Shared storage and safety limits:** Save packs in shared app data (`~/Library/Application Support/dev.activityvault.desktop/maps/`): `packs.json`, `packs/<uuid>.mbtiles`, and shared `assets/` (`styles/positron.json`, `styles/dark.json`, `sprites/ofm*`, and Noto Sans glyph ranges). Cap each pack at 250 MB, check free disk space plus a 100 MB margin via `rustix::fs::statvfs`, write to `.tmp` with `sync_all()` before atomic rename, clean up stale `maps/packs/*.tmp` at launch, and refuse new downloads while an app update is queued (`update_pending`).
- **Offline-first delivery (`av-map://`):** Register `maplibregl.addProtocol('av-map', ...)` in `RouteMap.tsx`, backed by binary Tauri `ipc::Response` commands (`read_offline_map_tile`, `read_offline_map_asset`). Rewrite cached `positron` and `dark` style JSONs structurally in Rust to point tiles, sprites and fonts at `av-map://` and strip the low-zoom `ne2_shaded` raster layer. Requests missing locally fall back to `https://tiles.openfreemap.org` when online, or return empty cleanly when offline.
- **Activity shortcut without GPS leaks:** The Activity page offers "Download map for this area" using a padded bounding box around the local route with a user-editable label, never sending route GPS coordinates to Photon.

## Consequences

### Positive

- Full Light and Dark vector maps, roads and place labels render with Wi-Fi turned off, using the exact OpenFreeMap schema already rendered online.
- Zero extra CSP hosts, zero localhost HTTP servers, and zero paid API keys or accounts.
- All profiles share saved map packs, and app updates leave `Application Support/maps/` intact.
- Pure PMTiles and tile-maths logic in `vault-core` runs fast unit and mutation tests offline against synthetic fixtures.

### Negative

- Depends on OpenFreeMap's public `btrfs.openfreemap.com/files.txt` listing and Photon's free public API, neither of which carries an SLA.
- Requires maintaining a focused PMTiles v3 reader (header, varint directories, Hilbert IDs) in `vault-core`.
- Very large regions exceed the 250 MB pack cap and must be downloaded as smaller areas.
- `rustls::crypto::ring::default_provider()` is marked deprecated in `rustls` 0.23.48 (no post-quantum key exchange); we keep it deliberately with a single-line `#[allow(deprecated)]` to reuse the `ring` provider already pinned by `tauri-plugin-updater` instead of adding `aws-lc-sys`/CMake to the build.

### Neutral

- Promotes `reqwest` `0.13.5` from a transitive dependency (via `tauri-plugin-updater`) to a direct dependency of `src-tauri`.

## Alternatives Considered

| Option                                       | Rejected because                                                                                               |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| **Scrape individual tiles from OpenFreeMap** | Thousands of small requests per city; slow and violates OpenFreeMap bulk-scraping expectations.                |
| **Protomaps daily PMTiles builds**           | Uses a different vector tile schema from OpenMapTiles, requiring separate custom Light and Dark map styles.    |
| **Local localhost HTTP tile server**         | Opens a local port, complicates lifecycle management, and widens CSP `connect-src`.                            |
| **External async PMTiles crate**             | Pulls extra HTTP and codec dependencies into `vault-core` and complicates `unsafe_code = "forbid"` compliance. |
| **Do nothing**                               | Offline routes remain on a blank background without roads, water or place names.                               |

## References

- [Research and approved stack](../research.md), section 9 (Offline maps)
- [Design D1–D7](../../openspec/changes/add-offline-maps/design.md), `add-offline-maps`
- [ADR-005: MapLibre GL JS with OpenFreeMap tiles](./005-maplibre-and-openfreemap.md)
- [Integrations: OpenFreeMap and Photon](../api/integrations.md)
- OpenFreeMap: https://openfreemap.org
- PMTiles v3 specification: https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md
- Photon geocoder: https://photon.komoot.io
