# Tasks

Starts after approval of this proposal. Follow `AGENTS.md`. Core map maths, PMTiles parsing and storage rules are test-first with a mutation check.

## 1. Records and docs

- [ ] 1.1 Write ADR-012 "Bounded OpenFreeMap PMTiles packs served over custom protocol" linking OpenFreeMap and Photon sources; verify `docs/adr/README.md` index lists ADR-012
- [ ] 1.2 Add an "Offline maps" section to `docs/research.md` and update `docs/api/integrations.md` (OpenFreeMap weekly `.pmtiles` bucket and Photon geocoder); verify every claim is marked verified or unverified
- [ ] 1.3 Update `AGENTS.md` Principle 3 to record opt-in offline map place searches and region downloads; verify wording matches `proposal.md`

## 2. Core map logic and storage (vault-core)

- [ ] 2.1 Add `VaultPaths::maps_dir()`, `maps_packs_dir()` and `maps_assets_dir()` in `crates/vault-core/src/paths.rs`; verify `cargo test -p vault-core` checks paths sit under shared `data_dir()` outside profiles
- [ ] 2.2 Test-first: bounding-box tile enumeration (`z0..=z14`), padded route bbox calculation, and size estimation with 250 MB cap check (`crates/vault-core/src/maps/tiles.rs`); verify `cargo test -p vault-core` and `cargo mutants` on changed lines
- [ ] 2.3 Test-first: PMTiles v3 header parser, Hilbert `(z, x, y)` to `tile_id`, varint directory decoder, and coalesced HTTP Range batch planner up to 2 MB (`crates/vault-core/src/maps/pmtiles.rs`) using a synthetic PMTiles v3 fixture; verify `cargo test -p vault-core` and `cargo mutants`
- [ ] 2.4 Test-first: Photon GeoJSON parser with default 15 km box fallback, atomic MBTiles pack writer (`.tmp`, `sync_all`, rename), `packs.json` index, disk-space + 100 MB guard, and `positron`/`dark` style JSON URL rewriter; verify `cargo test -p vault-core`

## 3. Rust downloader and geocoder (src-tauri)

- [ ] 3.1 Promote `reqwest` (`0.13.5` already in `Cargo.lock`) as a direct dependency of `src-tauri` and add Photon client (`src-tauri/src/maps/search.rs`) with >= 1 req/s throttle and clean `User-Agent`; verify mocked HTTP tests pass and no GPS coordinates leave `search_map_places`
- [ ] 3.2 Add OpenFreeMap `files.txt` resolver, coalesced Range downloader with cancellation flag, shared style/sprite/glyph cacher, and launch cleanup for `maps/packs/*.tmp` (`src-tauri/src/maps/download.rs`); verify tests pass for happy path, cancel cleanup and failed transfer cleanup

## 4. Tauri commands, bindings and IPC

- [ ] 4.1 Add commands `search_map_places`, `download_map_pack`, `cancel_map_download`, `list_map_packs`, `delete_map_pack`, `get_offline_map_style`, `read_offline_map_tile` and `read_offline_map_asset` with Channel progress, `ipc::Response` binary tiles, and update-guard refusal (`update_pending`); verify `cargo test` in `src-tauri`
- [ ] 4.2 Run `npm run gen:types`, add `src/ipc/maps.ts` typed wrappers with Vitest `mockIPC` tests, and update `docs/api/ipc.md`; verify `npm run check:bindings` and `vitest run src/ipc/maps.test.ts` pass

## 5. Offline-first MapLibre protocol (UI)

- [ ] 5.1 Add `av-map://` protocol handler and pure route-bbox / pack-coverage helpers (`src/features/activity/lib/offline-map.ts`) with Vitest and StrykerJS checks, serving local tiles, sprites and glyphs first with online fallback outside downloaded packs and blank fallback offline
- [ ] 5.2 Wire `RouteMap.tsx` to use the offline-first style and `av-map://` protocol in both Light and Dark modes without breaking cursor sync, markers or OSM attribution; verify `vitest run` and existing map tests pass

## 6. UI in Settings and Activity page

- [ ] 6.1 Build Settings > Offline maps section (`OfflineMapsSection.tsx` + hook) using Astryx components and tokens only: debounced place search, coverage and size estimate preview, live progress + Cancel, Saved maps list and Delete confirmation; verify `npx astryx doctor` and React tests pass
- [ ] 6.2 Add "Download map for this area" control to the Activity page when the route falls outside saved packs, with editable local label and no remote GPS search; verify `npx astryx doctor`, React tests and Orca light/dark visual check pass

## 7. Integration verification

- [ ] 7.1 Run `npm run check`, `npx astryx doctor` and `openspec validate add-offline-maps --strict`; verify zero errors or warnings
- [ ] 7.2 Live built-app verification: search and download a local city pack, disconnect Wi-Fi, and verify routes inside that city render full map tiles and labels in Light and Dark modes while uncovered routes fall back cleanly without errors

## Workflow follow-up

- PR to `main`, verify CI and code review, then archive `add-offline-maps`.
