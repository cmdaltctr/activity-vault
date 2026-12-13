# Research and approved stack

Status: **approved 2026-12-05.** The plan is in `openspec/changes/add-mvp-activity-vault/`; it is the source of truth for the design.
"Verified" means checked on 2026-12-05 against a live source, `npm view` or `cargo info`. Unverified items are marked.

## 1. Summary

| Part           | Choice                                                                                                      | Version                                     | Why                                                                                                                                       |
| -------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| App shell      | Tauri v2, plugins `dialog`, `updater`, `process`                                                            | 2.13.0 (verified)                           | Small `.app` (~10 MB), web UI, Rust for files and database                                                                                |
| UI             | React 19 + Vite + TypeScript, TanStack Query                                                                | -                                           | Astryx requires React 19                                                                                                                  |
| Design         | Astryx (`@astryxdesign/core`, `theme-neutral`)                                                              | 0.7.19, MIT (verified)                      | User's chosen design. Needs `@stylexjs/stylex` ^0.19                                                                                      |
| Map            | MapLibre GL JS                                                                                              | 6.21.0, BSD-3 (verified)                    | Free, no key, vector tiles                                                                                                                |
| Map tiles      | OpenFreeMap styles `positron` (light) and `dark`                                                            | URLs return 200 (verified)                  | Free, no key, no sign-up. Offline PMTiles later if wanted                                                                                 |
| Charts         | uPlot                                                                                                       | 1.6.32, MIT (verified)                      | ~48 KB, fast at 10k+ points, synced cursor across charts                                                                                  |
| FIT decoding   | `@garmin/fitsdk` (official, in the UI)                                                                      | 21.223.0 (verified)                         | Most complete; see section 5                                                                                                              |
| Database       | SQLite via `rusqlite`, features `bundled` + `hooks`; WAL set by pragma                                      | 0.43.0, MIT (verified)                      | Local, single file per profile. Turso rejected: pre-1.0                                                                                   |
| MCP            | `rmcp` (official Rust SDK) on `tokio`                                                                       | 3.12.1, Apache-2.0 (verified)               | Read-only agent access over stdio                                                                                                         |
| Rust support   | `thiserror`, `ts-rs`, `sha2`, `zip`, `roxmltree`, `flate2`, `trash`, `uuid`                                 | -                                           | Errors, generated TS types, hashing, import                                                                                               |
| Releases       | semantic-release + `tauri-action@v1`                                                                        | 26.0.1 / v1 (verified)                      | Free GitHub runners for a public repo                                                                                                     |
| Mutation tests | `cargo-mutants` (`--in-diff FILE`), StrykerJS                                                               | 27.1.0 / 10.1.1 (verified)                  | Prove tests catch bugs                                                                                                                    |
| Lint           | ESLint (flat config) + typescript-eslint strict type-checked + react-hooks + react-refresh; clippy for Rust | 10.16.0 / 8.74.0 / 7.1.1 / 0.5.8 (verified) | Type-aware rules (for example floating promises from IPC calls). Biome 2.6 and oxlint 1.96 are faster but have weaker type-aware coverage |
| Format         | Prettier (TS, CSS, JSON, Markdown, YAML); rustfmt for Rust                                                  | 3.10.2 / 1.10.0 (verified)                  | Boring defaults, no style rules in ESLint                                                                                                 |
| Code health    | fallow (dead code, unused deps, dupes, cycles, complexity; TS only). Rust: compiler `dead_code` + clippy    | 3.53.0, MIT (verified)                      | Catches what lint misses, scoped to changed files with `fallow audit`                                                                     |
| Git hooks      | lefthook + commitlint (Conventional Commits)                                                                | 2.3.1 / 21.3.0 (verified)                   | One config for JS and Rust jobs, run in parallel. commitlint protects semantic-release                                                    |

Toolchain on this Mac (verified): macOS 27.2.1 arm64, Node 26.12.1, Rust 1.99.1, Xcode Command Line Tools.

## 2. Getting data off the watches

- **Fenix 3 HR:** mounts as a USB drive at `/Volumes/GARMIN` (verified, see the real-data test below).
- **Fenix 5S:** has a setting, Settings > System > USB Mode, with "Mass Storage" or "Garmin" (MTP). Choose Mass Storage and it mounts as a drive. Source: Garmin Fenix 5 manual. MTP-only is the 5 Plus and later. Verified 2026-12-05 (see below).
- **Files:** activities are in `GARMIN/ACTIVITY/*.FIT` on the Fenix 3 HR (verified). Folder case can vary by model, so the app matches names ignoring case.
- **Watch deletes old history when memory is low.** _Unverified, but this is why the app must keep its own copy._
- **Garmin Connect:** a bulk "Export your data" zip and per-activity "Export Original" both give `.FIT` files. The app accepts a folder or zip of `.FIT` files, so old Connect history can be imported too.
- **Garmin Connect API libraries:** fragile. `garth` stopped working after Garmin changed login in March 2026. Not used.
- **Fallback if a watch only offers MTP:** Rust crate `mtp-rs` exists (unverified for Garmin). Simpler fallback: copy with OpenMTP, then import the folder.

### Real-data test (2026-12-05, Fenix 3 HR, `@garmin/fitsdk` 21.223.0)

- Watch mounted as USB mass storage at `/Volumes/GARMIN` (25 MB volume). 72 files in `GARMIN/ACTIVITY`.
- All 72 decoded with no errors and passed integrity checks. Total time 150 ms.
- All are `file_id.type = activity`, each with one `session`. No duplicate `(serial_number, time_created)` keys. The FIT serial number equals `<Id>` in `GarminDevice.xml`.
- Every file has `activity.localTimestamp`. UTC offsets seen: 0, +1, +2 and +8 hours.
- Sports seen: cycling 33 (442.2 km), walking 30 (135.1 km), running 7 (10.7 km), hiking 2 (24.5 km); all `sub_sport = generic`.
- 69 have GPS, 67 have heart rate, 72 have altitude. Largest file: 5,523 records.
- Record fields: `timestamp, positionLat, positionLong, altitude, enhancedAltitude, speed, enhancedSpeed, heartRate, cadence, fractionalCadence, distance, temperature, cycleLength16`.
- Note: `positionLat/positionLong` come back as semicircles. Convert: degrees = value × 180 / 2^31.
- Note: `date_time` fields come back as JS `Date` objects. `localTimestamp` is a `local_date_time` in seconds since the FIT epoch (1989-12-31 00:00:00 UTC = Unix 631065600). Convert both to Unix seconds before subtracting.

### Real-data test (2026-12-05, Fenix 5S Sapphire, `@garmin/fitsdk` 21.223.0)

- USB Mode was Mass Storage. Mounted at `/Volumes/GARMIN` (54 MB volume). Same upper-case folder layout as the Fenix 3 HR, plus `WORKOUTS/` with sub-folders.
- Full `GARMIN/` backup: 419 files, 11 MB, all matching the watch. The watch rewrote `EDM/HASH.BIN` during the first copy, just after mounting; a second copy matched.
- 197 activity files, all decoded with no errors in 355 ms. One serial number, equal to `<Id>`. No duplicate keys. Every file has `localTimestamp`; offsets 0, +1 and +2 hours.
- Sports: cycling 60 (327.9 km), yoga 105 (`training/yoga`, distance 0), pool swimming 12 (8.1 km, 30 m pool, lengths and no GPS), hiking 6 (57.3 km), walking 5 (28.8 km), cardio 8, strength 1.
- 71 have GPS, 185 have heart rate, 79 have altitude. Largest file: 4,204 records. One strength activity has no lap messages.
- Plan changes from this test: sub-sport names, pace per 100 m for pool swims, distance 0 shown as a dash, and an activity without laps.

### Real multisport file (2026-12-13, Fenix 3 HR, `@garmin/fitsdk` 21.223.0)

A 34-second test recording with the watch's Triathlon profile, made indoors with no GPS fix. Read from the watch without changing it.

- One file, decoded with no errors. The Activity message has `type = autoMultiSport` and `num_sessions = 5`.
- Five sessions, in file order and start-time order: `swimming/openWater`, `transition/generic`, `cycling/generic`, `transition/generic`, `running/generic`. There is no extra session for the whole race.
- Each session has `message_index` 0 to 4, `first_lap_index` equal to it and `num_laps = 1`. Five laps, one per session, each with the session's sport and `lap_trigger = sessionEnd`.
- Each session starts at the second the one before it ends. `start_time + total_elapsed_time` gives the true end of every leg. The last session's `timestamp` is 19 seconds later than that: it is the time the activity was saved, not the end of the leg.
- Ten `time_in_zone` messages: one for each lap and one for each session, matched by `reference_mesg` and `reference_index`.
- Five `sport` messages, one per session, in the same order.
- 16 records, none in a gap, before the first leg or after the last. The last leg's final record is 0.076 s after `start_time + total_elapsed_time` (8.924 s elapsed, record at +9 s), because record times are whole seconds. The splitting rule therefore rounds the elapsed time up to the whole second; without that, this record would be dropped.
- Not covered by this file: positions and distance (no GPS fix), a long recording, several laps in one leg, and the Fenix 5S.

This matches the splitting rule in the `add-multisport-activities` design, with one change: the leg end is rounded up to the whole second.

### Local-only check on the real backups (task 5.9)

The two tests below repeat the checks above with the app's own decoder and save code. They read the newest backup of each watch: 72 activities for the Fenix 3 HR and 197 for the Fenix 5S. Without `ACTIVITY_VAULT_REAL_DATA_DIR` both tests skip, so CI stays green. Run them in this order, from the repo root:

1. `export ACTIVITY_VAULT_REAL_DATA_DIR=<real data dir>` (the folder that holds `backups/`).
2. `npx vitest run src/shared/lib/fit/real-data.test.ts`. It decodes the files and writes the activities to a JSON file in `$TMPDIR` (mode 600).
3. `cargo test -p vault-core --test real_data -- --nocapture`. It saves each watch twice into a temporary profile (all new, then 0 new), checks the counts and km per sport in the lists above (within 0.05 km), and deletes the JSON file. It skips if step 2 did not run first.

## 3. Architecture (summary)

The full design is in `openspec/changes/add-mvp-activity-vault/design.md`. In short:

```
React UI (Astryx, MapLibre, uPlot, fitsdk decoder)
        |  Tauri commands, ipc::Response for bytes, ipc::Channel for progress
Rust: vault-core (archive, hashing, duplicates, SQLite, queries, profiles, paths)
        |  same query layer
Rust: --mcp mode (rmcp over stdio, query-only connections, allowlist authorizer)
```

- Data folder: `~/Library/Application Support/dev.activityvault.desktop/`, holding `profiles.json`, `profiles/<uuid>/activities.db` and `profiles/<uuid>/archive/<sha[0..2]>/<sha256>.fit`.
- Tables: `devices`, `files` (every seen hash, with a status), `activities`, `laps`, `streams` (compressed column arrays). Positions are only in `streams`.
- Duplicates: SHA-256 of the file, then `(device_serial, time_created)`.
- Monthly totals group by `start_time_utc + utc_offset_s`, so each activity counts in the month of its own local time.

## 4. Installing on the second Mac and updates

- Build a `.dmg` with an ad-hoc code signature (`signingIdentity: "-"`). Apple Silicon needs at least this.
- First install: open the app, then System Settings > Privacy & Security > **Open Anyway**. This is needed once.
- Later versions install through the in-app updater (`tauri-plugin-updater`, feed on GitHub Releases, signed with the Tauri updater key). The updater does not set the quarantine flag, so no new "Open Anyway" should be needed. _Unverified: tested with the second release (MVP task 12.5)._
- macOS may ask again, or silently deny, removable-volume access after an update, because ad-hoc signatures change. The app explains how to allow it again.
- Paid Apple Developer ID ($99/yr) removes all warnings. Not needed unless macOS starts blocking ad-hoc apps (one unconfirmed report on macOS 26.5). **Test on the second Mac early.**

## 5. Decisions made

**D1. Where to read FIT files: Garmin's official `@garmin/fitsdk` (chosen).**

- Rejected: Rust `fitparser` 0.12.0 (MIT). It would keep the whole import in Rust, but it is a community library and less complete.
- Chosen: `@garmin/fitsdk`. It is JavaScript, Garmin's own SDK, and gets a new release about every two weeks (latest 2026-12-01). It tracks the FIT profile, expands components (for example `speed` to `enhanced_speed`), merges HR from chest straps and reads developer fields.
- Cost: decoding runs in the UI, so import and rebuild both pass through the UI (design D2 and D13).

**D2. MVP scope (approved):**

1. Profile picker: create, rename, pick, delete.
2. Import from a plugged-in watch (auto-detected) or from a chosen folder or zip of `.FIT` files.
3. Activity list: date, sport, distance, time, HR.
4. Activity page: route on the map, HR, elevation and speed charts with a linked cursor, laps table.
5. Totals: this month and this year per sport, monthly bar chart.
6. Light and dark mode.
7. Added later in planning: auto-update and read-only MCP agent access.

Later: heatmap of all routes, offline maps, personal records, GPX export, delete activities from the watch after a safe copy.

## 6. Reference project

Endurain (https://github.com/endurain-project/endurain): self-hosted, Vue + FastAPI + Postgres, uses fitdecode. A good reference for the import pipeline and sport mapping. Not reused directly.

## 7. Writing to the watch (researched 2026-12-05)

Verified against Garmin sources unless marked UNVERIFIED.

| What                                                                                                                         | Status                                                                 | Source                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Restore the watch's own `Settings.fit`, `SPORTS/*`, `Totals.fit`, `Records.fit`, locations by copying into `GARMIN/NEWFILES` | Documented by Garmin                                                   | https://support.garmin.com/en-US/?faq=AXV7LuWgc73v21nq6nbDa6                                                                                                |
| Course files (FIT type 6)                                                                                                    | Garmin file spec and recipe; NEWFILES works on the Fenix 3 (community) | https://developer.garmin.com/fit/file-types/course/                                                                                                         |
| Workout files (FIT type 5)                                                                                                   | Garmin file spec and recipe                                            | https://developer.garmin.com/fit/file-types/workout/                                                                                                        |
| Activities copied back to NEWFILES show in watch history                                                                     | Community only, UNVERIFIED on the Fenix 3 HR                           | https://forums.garmin.com/outdoor-recreation/outdoor-recreation-archive/f/fenix-5-series/294769/bulk-restore-fit-files-following-garmin-express-deletion    |
| Writing user profile, HR zones or settings from scratch                                                                      | Not documented. Do not build                                           | -                                                                                                                                                           |
| FIT types 29 and 39 (listed by the Fenix 3 HR)                                                                               | Not in the public SDK type list. Do not write                          | `profile.js` in the FIT JS SDK                                                                                                                              |
| Settings and sport files between models                                                                                      | Reported incompatible (UNVERIFIED). Same-model only                    | -                                                                                                                                                           |
| Restored sport profiles can come back corrupted                                                                              | Forum reports                                                          | https://forums.garmin.com/outdoor-recreation/outdoor-recreation-archive/f/fenix-5-plus-series/149936/hard-reset-firmware-reinstall-data-location-and-backup |

- Encoder note: the `@garmin/fitsdk` Encoder ignores sub-field names. Write raw `durationValue` and `targetValue`, and check with a decode round trip.
- The Fenix 3 HR `GARMIN/` folder is 4.9 MB in total, so full snapshots are cheap.
- Conclusion: back up the whole folder; restore only documented file groups to the same model; send courses and workouts. "Create a profile on the watch" is not supported by Garmin, so it is not built.

## 8. Releases (researched 2026-12-05)

- GitHub Actions is free for standard GitHub-hosted runners in public repositories (https://docs.github.com/en/actions/concepts/billing-and-usage).
- `tauri-action` (tags `v1` and `action-v1.0.0` exist) builds, creates the release, uploads assets and writes `latest.json` for the Tauri updater (https://github.com/tauri-apps/tauri-action).
- semantic-release 26.0.1 only pushes the tag (no git or github plugin), so there is one release creator and no commit to a protected `main`.
- Hosting on GitHub Releases needs no other storage, because the repo is public.

## 9. Offline maps (researched 2026-12-06)

Verified against live endpoints on 2026-12-06 unless marked UNVERIFIED.

- **OpenFreeMap weekly planet PMTiles:** `https://btrfs.openfreemap.com/files.txt` lists weekly archives such as `areas/planet/20261122_124456_pt/tiles.pmtiles` (verified: HTTP/2 200, `accept-ranges: bytes`, 87,618,190,068 bytes). Using HTTP byte-range requests extracts a city or regional bounding box without scraping `tiles.openfreemap.org` per tile.
- **OpenFreeMap styles and shared assets:** `https://tiles.openfreemap.org/styles/positron` and `https://tiles.openfreemap.org/styles/dark` share the `openmaptiles` vector schema, sprite sheet `https://tiles.openfreemap.org/sprites/ofm_f384/ofm`, and three fonts (`Noto Sans Regular`, `Noto Sans Bold`, `Noto Sans Italic`) at `https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf` (verified). Both include an optional low-zoom `ne2_shaded` raster layer (`maxzoom: 6`), which is omitted in rewritten offline styles.
- **Photon place search:** `https://photon.komoot.io/api/?q=<query>&limit=6` is free with no API key and returns GeoJSON features with `properties.extent` (`[minLon, maxLat, maxLon, minLat]`) or point geometry (verified). Rate-limit behaviour under sustained load is UNVERIFIED; the Rust client throttles requests to at most 1 req/s and sends a descriptive `User-Agent`.
- **MapLibre GL JS custom protocol:** MapLibre GL JS `6.21.0` supports `addProtocol(scheme, handler)` on the main thread and proxies worker tile, sprite and glyph requests through it with `AbortController` support (verified against package types; live offline `.app` tile rendering is UNVERIFIED until task 7.2).
- **Rust HTTP dependency:** `reqwest` `0.13.5` is already present in `Cargo.lock` via `tauri-plugin-updater` (verified).

## 10. Training Calendar (FIT_TYPE_7) (researched 2026-12-06, updated 2026-12-07)

Verified on 2026-12-06 and 2026-12-07 against the Fenix 3 HR and `@garmin/fitsdk` `21.223.0` unless marked UNVERIFIED. See [TDR-011](./tdr/011-fenix-training-calendar-fit-type-7.md).

- **Watch XML capability declaration (verified 2026-12-06, Fenix 3 HR):** `GarminDevice.xml` declares `<DataType><Name>FIT_TYPE_7</Name>` with `OutputFromUnit` at `GARMIN/SCHEDULE/*.FIT` and `InputToUnit` at `GARMIN/NEWFILES/*.FIT`. The Fenix 3 HR already contains `GARMIN/SCHEDULE/SCHEDULE.FIT` (79 bytes when empty).
- **Fenix 5S `FIT_TYPE_7` declaration (waived 2026-12-07, TDR-011):** Live Fenix 5S testing was waived by the project owner because it shares the same mass-storage layout as the Fenix 3 HR. At runtime, `vault-core` checks `GarminDevice.xml` for `FIT_TYPE_7` `InputToUnit` at `GARMIN/NEWFILES` before enabling calendar sync.
- **FIT SDK schedule schema (verified 2026-12-06, `@garmin/fitsdk` 21.223.0):** `Profile.types.file['7']` is `'schedules'` and `Profile.MesgNum.SCHEDULE` (`28`) defines `manufacturer`, `product`, `serialNumber`, `timeCreated`, `completed` (must be encoded as `uint8` `0` or `1`, see TDR-011), `type` (`'workout'` or `'course'`), and `scheduledTime` (`localDateTime`, a raw `uint32` count of local seconds since the FIT epoch `1989-12-31 00:00:00`, per TDR-005).
- **Workout file pairing (verified 2026-12-07, TDR-011):** Each `MesgNum.SCHEDULE` record references its paired `FIT_TYPE_5` workout file through the workout `file_id` fields `(manufacturer, product, serialNumber, timeCreated)`. Both files are written together in one `write_to_newfiles` batch (`WriteKind::Schedule`).
- **Local-midnight `scheduledTime` encoding (verified 2026-12-07, TDR-011):** Calendar dates (`YYYY-MM-DD`) are encoded as FIT-epoch local midnight using pure UTC calendar arithmetic (`Date.UTC(year, month - 1, day, 0, 0, 0) / 1000 - 631065600`) so Mac time zones never shift dates.
- **Schedule read-only merge (verified 2026-12-07, TDR-011):** Before writing a new `FIT_TYPE_7` batch to `GARMIN/NEWFILES`, Activity Vault reads any existing `GARMIN/SCHEDULE/SCHEDULE.FIT` read-only and merges non-conflicting external entries (deduplicated by `(serialNumber, timeCreated, scheduledTime)`).
- **20-workout cap on older watches (conservative UI warning, exact firmware limit UNVERIFIED):** Older watches may enforce a firmware limit on stored workouts, so the UI warns when distinct synced workouts exceed 20.

## 11. Garmin Connect JSON export (researched 2026-12-11)

- The bulk export holds JSON-only data in `DI_CONNECT/`: Wellness (sleep, abnormal heart-rate alerts), Metrics (VO2 Max, Max MET, training history), Aggregator (hydration) and Fitness (gear, workouts, training plans, weekly reports). FIT files do not carry these.
- Many file names start with the owner's email or numeric account ID, and many records hold `userProfilePK`. The app reads only 10 name patterns, cleans the names and drops account fields (ADR-017, `docs/api/integrations.md`).
- Export files cover overlapping date windows, so the same night or day appears in two files. Rows merge by a fixed rank with the file hash as the last tie-break.
- Dates are local `calendarDate` values. Queries group by these strings and never use the Mac's time zone (tested under two `TZ` values).
- Parsing is in Rust (`serde_json`, already a dependency), not TypeScript: JSON needs no FIT SDK, and Rust already owns hashing and SQLite (ADR-017).
- Checked against the owner's real export on 2026-12-11 (TDR-016): 24 allowlisted files, about 1,700 records, none damaged, and no account ID or email in the database. The real export has no REM or sleep scores, empty gear and plan lists, and a weekly report file that holds only report settings.

## 12. Sources

- Garmin FIT JS SDK: https://github.com/garmin/fit-javascript-sdk
- Fenix 5 USB mode: https://www8.garmin.com/manuals/webhelp/fenix5/EN-US/GUID-1500E73F-F386-49AF-A542-25D4B1655A08.html
- garth shutdown: https://aifitnessapi.com/libraries/garth
- Astryx: https://astryx.atmeta.com, https://github.com/meta/astryx (tokens, typography, visualization docs)
- MapLibre vs Mapbox licence: https://giscarta.com/blog/mapbox-vs-maplibre
- OpenFreeMap: https://openfreemap.org
- OpenFreeMap PMTiles index: https://btrfs.openfreemap.com/files.txt
- PMTiles v3 specification: https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md
- Photon geocoder: https://photon.komoot.io
- uPlot performance: https://deepwiki.com/leeoniya/uPlot/8-performance
- Tauri macOS signing: https://tauri.app/distribute/sign/macos/
- SQLite WAL and read-only opens: https://sqlite.org/wal.html
- rusqlite `hooks` feature (authorizer, progress handler): https://docs.rs/rusqlite
- cargo-mutants `--in-diff`: https://mutants.rs/in-diff.html
- Apple, open unknown-developer apps: https://support.apple.com/guide/mac-help/open-a-mac-app-from-an-unknown-developer-mh40616/mac
- Sequoia Gatekeeper change: https://www.idownloadblog.com/2024/08/07/apple-macos-sequoia-gatekeeper-change-install-unsigned-apps-mac
