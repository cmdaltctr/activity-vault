# Integrations (outside systems)

Every system outside this repo that the app reads from, writes to or talks to.
Update this file in the same PR as the code (`AGENTS.md` section 6).
"Verified" means checked on 2026-12-05. Unchecked facts are marked UNVERIFIED.

The app makes network calls only for map viewing and opt-in offline map downloads (OpenFreeMap), opt-in place searches (Photon), opt-in route snapping (FOSSGIS Valhalla) and update checks and downloads (GitHub Releases). Data leaves the Mac only through opt-in MCP agent access per profile or opt-in iCloud Drive sync (ADR-012).

| System                                                            | Direction                         | Network           |
| ----------------------------------------------------------------- | --------------------------------- | ----------------- |
| [Garmin watch (USB mass storage)](#garmin-watch-usb-mass-storage) | Read and write (`NEWFILES` only)  | No                |
| [FIT SDK](#fit-sdk)                                               | Library in the UI                 | No                |
| [OpenFreeMap](#openfreemap)                                       | Read                              | Yes               |
| [Photon geocoder](#photon-geocoder)                               | Read (opt-in place search)        | Yes               |
| [FOSSGIS Valhalla](#fossgis-valhalla)                             | Read (opt-in route snapping)      | Yes               |
| [GPX files](#gpx-files)                                           | Read a user-chosen `.gpx` file    | No                |
| [Garmin Connect export](#garmin-connect-export)                   | Read a user-chosen folder or zip  | No                |
| [GitHub Releases](#github-releases)                               | Read (app), write (CI)            | Yes               |
| [iCloud Drive (opt-in sync)](#icloud-drive-opt-in-sync)           | Read and write (`Activity Vault`) | Managed by macOS  |
| [MCP clients](#mcp-clients)                                       | Agent reads                       | Through the agent |

## Garmin watch (USB mass storage)

- **Version / models:** Fenix 3 HR and Fenix 5S (Sapphire). Both verified on 2026-12-05.
- **Mount:** USB mass storage at `/Volumes/GARMIN`. Volume format is FAT.
  - Fenix 3 HR: 25 MB volume, 72 activity files.
  - Fenix 5S: 54 MB volume, 197 activity files. Settings > System > USB Mode must be **Mass Storage**. "Garmin" mode is MTP, which is not supported.
- **Layout used by the app:**
  - `GARMIN/ACTIVITY/*.FIT`: activity files. Folder and file-name case can vary by model, so names are matched ignoring case.
  - `GARMIN/GarminDevice.xml`: `<Description>` is the model, `<Id>` is the unit ID. On both watches, `<Id>` equals `file_id.serial_number` in every FIT file. `<DataType>` entries are also parsed to verify `FIT_TYPE_7` `InputToUnit` (`GARMIN/NEWFILES`) support before calendar sync (verified on Fenix 3 HR; Fenix 5S live check waived per [TDR-011](../tdr/011-fenix-training-calendar-fit-type-7.md)).
  - `GARMIN/SCHEDULE/SCHEDULE.FIT`: existing watch training schedule file, read-only and matched ignoring case (verified 2026-12-06 as 79 bytes when empty on Fenix 3 HR backup).
  - Fenix 5S also has `WORKOUTS/` with sub-folders. `GARMIN/NEWFILES` is the only write target.
- **Detection:** on profile open and every 3 seconds, list `/Volumes` and look for `GARMIN/ACTIVITY` and `GARMIN/GarminDevice.xml` (design D5).
- **Terms:** none apply. The app reads the owner's own files from the owner's watch.
- **Failure behaviour:**
  - macOS denies access (`PermissionDenied`): the banner tells the user to allow "Removable Volumes" for Activity Vault in System Settings > Privacy & Security. This can happen after an update, because the ad-hoc signature changes.
  - Just after mounting, the watch can still rewrite system files (seen: `EDM/HASH.BIN` on the Fenix 5S). Activity files do not change.
  - `cp -p` from the volume prints harmless `chflags` warnings. The app copies bytes itself. See [TDR-001](../tdr/001-fat-chflags-warning-on-copy.md).
  - Watch removed during import: UNVERIFIED. Each file is its own transaction and the archive copy is verified, so a partial import keeps what was saved.
- **Rules and explicit writes ([ADR-011](../adr/011-watch-writes-only-through-newfiles.md), [ADR-018](../adr/018-fit-type-7-schedule-writes-via-newfiles.md)):**
  - Detection and imports never create, modify, rename, or delete any watch file.
  - Full watch snapshots wait 10 seconds after mount before copying `GARMIN/`, verify checksums against a `SHA256SUMS` manifest, and re-copy a changed file once (without modifying the watch).
  - Explicit user actions (system restore from a verified same-model snapshot, experimental activity restore, course transfer, workout transfer, training calendar schedule sync) write only into flat `GARMIN/NEWFILES` (created if missing, matched ignoring case) via `vault-core`'s single `write_to_newfiles` function.
  - Writes never overwrite, rename, delete, follow symlinks, or create sub-folders, and require free space for the whole batch plus 2 MB before writing any byte. System restore stops if a file of the same name is already waiting in `NEWFILES`; courses, workouts, schedules (`WriteKind::Schedule`), and restored activities receive fresh 8-character `[A-Z0-9]{8}.FIT` names, so their given names are only labels and may contain `/` or `\`. Experimental activity restore skips activities whose file is already in `GARMIN/ACTIVITY` or already waiting in `NEWFILES` (hashed read-only), so restoring twice before ejecting writes nothing new.
  - **Workout with its route ([ADR-025](../adr/025-workout-default-routes.md)):** "Send workout and route" writes the `FIT_TYPE_5` workout file and the route's `FIT_TYPE_6` course file in one `write_to_newfiles` batch (`WriteKind::Workout`, `send_workout_with_course_to_watch`) under `UpdateGuard` and the watch job queue. One free-space check covers both files plus 2 MB, so a batch that does not fit writes nothing. The two writes are not atomic: if the course write fails, the workout file already written stays in `NEWFILES`, because the app never deletes on the watch. Training calendar sync never adds course files, because a course has no stable identity on the watch and repeated syncs would duplicate it.
  - **Training calendar (`FIT_TYPE_7`) capability check, read-only merge, and safe eject ([ADR-018](../adr/018-fit-type-7-schedule-writes-via-newfiles.md), [TDR-011](../tdr/011-fenix-training-calendar-fit-type-7.md)):**
    - Before enabling calendar sync, `vault-core` parses `GARMIN/GarminDevice.xml` `<DataType>` blocks and allows sync only when `FIT_TYPE_7` declares an `<InputToUnit>` targeting `GARMIN/NEWFILES` (matched ignoring case; verified on Fenix 3 HR; Fenix 5S live check waived per TDR-011). Watches without this declaration are refused cleanly before writing any byte.
    - Before writing, `vault-core` reads any existing `GARMIN/SCHEDULE/SCHEDULE.FIT` read-only (matched ignoring case, bytes passed to the UI via `ipc::Response`) without modifying the watch. TypeScript decodes existing `scheduleMesgs` (`@garmin/fitsdk` `21.223.0`) and merges non-conflicting external entries with upcoming local entries, deduplicated by `(serialNumber, timeCreated, scheduledTime)`. If `SCHEDULE.FIT` is missing or holds zero schedule messages, sync uses profile entries only. If an existing file fails to decode, the UI warns the owner before writing rather than silently dropping external entries.
    - The combined `FIT_TYPE_7` schedule file (`completed` encoded as `uint8` `0`/`1`, TDR-011) and distinct paired `FIT_TYPE_5` workout files are written together in one `write_to_newfiles` batch (`WriteKind::Schedule`) under `UpdateGuard` and the watch job queue. The UI shows a conservative warning when distinct synced workouts exceed 20.
    - Users can safely unmount a connected watch from the sidebar quick-action bar via `eject_watch`, which acquires a non-blocking `WatchQueue` lock and runs `/usr/sbin/diskutil eject <mount_point>`.

## FIT SDK

- **Version:** `@garmin/fitsdk` 21.223.0 (verified). Runs in the UI, in `src/shared/lib/fit/`. Decision: [ADR-003](../adr/003-garmin-fitsdk-over-fitparser.md).
- **Licence:** Garmin "Flexible and Interoperable Data Transfer (FIT) Protocol License Agreement" (`LICENSE.txt` in the package). It is not an OSI licence. Read it before any change to how the SDK is shipped.
- **Data quirks:** positions are semicircles (degrees = value × 180 / 2^31). `date_time` fields are JS `Date` objects. `localTimestamp` and `MesgNum.SCHEDULE` `scheduledTime` (`FIT_TYPE_7`, verified 2026-12-06 against `@garmin/fitsdk` `21.223.0`) are `local_date_time` raw `uint32` counts of local seconds since the FIT epoch (1989-12-31 00:00:00 UTC, Unix 631065600; see [TDR-005](../tdr/005-fitsdk-encoder-and-decoder-quirks.md)).
- **Workout files (`FIT_TYPE_5`):** `encodeWorkout` in `src/features/transfer/lib/workout.ts` writes `file_id`, one `workout` and one `workout_step` per FIT step ([ADR-019](../adr/019-workout-format-v2-free-step-list.md), [TDR-017](../tdr/017-fit-workout-step-encoding.md), checked 2026-12-11 against `@garmin/fitsdk` 21.223.0 by round-trip decode). The Encoder ignores sub-field names, so raw `durationValue`, `targetValue` and `customTargetValueLow`/`High` are written.
  - `workout`: `sport`, `wktName` (1 to 15 printable ASCII characters), `numValidSteps`, and `wktDescription` from the workout notes. At most 20 FIT steps: a step counts 1, a repeat counts its steps plus 1.
  - Step: `intensity` is the step type (`warmup`, `active`, `recovery`, `rest`, `cooldown`, `other`). `wktStepName` is its label: `Warm up`, the sport's active label (`Run`, `Bike`, `Walk`, `Hike`, `Swim`, `Active`), `Recover`, `Rest`, `Cool down` or `Other`.
  - Durations: `time` (seconds × 1000), `distance` (metres × 100), `open` (Lap Button Press, value 0), `calories` (kcal), `hrGreaterThan` / `hrLessThan` (bpm + 100).
  - Targets: `open` (value 0); pace as `speed` with custom low and high in mm/s (the slow pace gives the low value); `cadence` with custom low and high as entered (spm or rpm, no scale); heart-rate zone as `heartRate` with `targetValue` = zone 1 to 5 and no custom values; custom heart rate as `heartRate` with custom low and high = bpm + 100.
  - Repeat: its steps in order, then a step with `durationType = repeatUntilStepsCmplt`, `durationValue` = index of its first step and `targetValue` = repeat count (1 to 99).
  - Strings: step `notes` and `wktDescription` are cut to 254 UTF-8 bytes on a character boundary (a FIT string holds 255 bytes with its terminator) and left out when empty. The saved template keeps the full notes (step notes up to 200 characters, workout notes up to 512).
  - Failure behaviour: a value outside the bounds in design D1 of `add-garmin-style-workout-steps` makes `encodeWorkout` throw a plain-English error that names the step (for example `Step 2.1`), and nothing is written. Whether Fenix 3 HR and Fenix 5S accept `recovery` and `other` intensity, step notes, cadence and zone targets is UNVERIFIED until the live check in TDR-017.
  - Garmin Connect import: `convertGarminWorkout` maps an imported workout to the same model (design D6). It keeps step types, repeat children, time, distance, calories and lap button ends, and pace, cadence and heart-rate (bpm) targets. It warns about nested repeats (flattened), heart-rate end conditions (now lap button), power and other targets (dropped), a changed name or sport, notes over 512 characters (cut) and more than 20 FIT steps.
- **Multisport activity files ([ADR-028](../adr/028-multisport-files-one-activity-per-session.md)):** a multisport recording (triathlon, duathlon, brick, swimrun) is one activity file with one `session` message per leg, transitions included ([Activity File](https://developer.garmin.com/fit/file-types/activity/)). `src/shared/lib/fit/sessions.ts` turns each session into its own activity (leg).
  - A file with one session is read as before: every record and lap belongs to it.
  - With several sessions, legs are sorted by start time (ties in file order); message order is never used, because Garmin writes files "summary first" or "summary last". A leg ends at `startTime + totalElapsedTime`, the elapsed time rounded up to the whole second, then at the session `timestamp`, then at the next leg's start. A record belongs to the leg whose span holds its timestamp, cut at the next leg's start; records outside every leg are not stored. Laps go by `firstLapIndex` and `numLaps` when every session has a valid, non-overlapping range, otherwise by lap start time ([Decoding Activity Files](https://developer.garmin.com/fit/cookbook/decoding-activity-files/)). Each leg reads only its own session-referenced `time_in_zone` message.
  - Transition sessions (`sport = transition`) become legs with the sport key `transition`. The file does not hold the profile name (the Activity message says only `autoMultiSport`), so the kind (`triathlon`, `duathlon` or `multisport`) is derived from the legs' sports.
  - Verified on 2026-12-13 against one 34-second Fenix 3 HR triathlon recording with `@garmin/fitsdk` 21.223.0 ([research](../research.md), "Real multisport file"): five sessions, lap indices and `time_in_zone` references as documented, the last session's `timestamp` 19 seconds after the leg end (the save time), and the last record 0.076 s after the unrounded end. Positions, distance, long recordings, several laps per leg and the Fenix 5S are UNVERIFIED.
  - Failure behaviour: a session with no start time, or a lap with no start time that must be placed by time, makes the file `damaged`. Legs that do not belong together (index, serial, product, creation time or kind) are refused by Rust before anything is archived.
- **Failure behaviour:** a file that fails to decode is recorded in `files` with status `damaged` and is not archived. A file that is not an activity is recorded as `not_activity`. The import goes on with the next file.

## OpenFreeMap

- **Version:** no API version. Styles verified on 2026-12-05:
  - Light: `https://tiles.openfreemap.org/styles/positron`
  - Dark: `https://tiles.openfreemap.org/styles/dark`
  - Both styles load fonts, sprites, vector tiles and Natural Earth raster tiles from `https://tiles.openfreemap.org` only.
- **Client:** MapLibre GL JS 6.21.0, BSD-3-Clause. Decision: [ADR-005](../adr/005-maplibre-and-openfreemap.md).
- **Terms:** free, no key, no account, "as-is" with no warranty (OpenFreeMap Terms of Service). Keep the attribution visible: OpenFreeMap, © OpenMapTiles, data from OpenStreetMap.
- **Data sent:** tile requests for the area being viewed. No activity data.
- **Failure behaviour:** if the style fails to load (offline, server down), switch to a blank style with only a background layer. The route, markers and charts still work.

- **Offline map packs ([ADR-013](../adr/013-bounded-offline-map-packs.md)):**
  - Weekly full-planet PMTiles index: `https://btrfs.openfreemap.com/files.txt`, pointing to `https://btrfs.openfreemap.com/areas/planet/<version>/tiles.pmtiles` (verified 2026-12-06: HTTP/2 200, `accept-ranges: bytes`).
  - Downloads run in Rust (`reqwest` `0.13.5`) using coalesced HTTP byte-range requests up to 2 MB chunks (requiring HTTP `206 Partial Content`), caching styles (`positron`, `dark`), sprites (`ofm_f384`) and core Latin/symbol Noto Sans font glyphs (`0-1023`, `8192-8447`; non-Latin scripts such as Cyrillic, Arabic or CJK fall back to online fonts when connected) locally in `~/Library/Application Support/dev.activityvault.desktop/maps/`.
  - **Data sent (offline pack downloads):** HTTP Range requests to `btrfs.openfreemap.com` reveal the downloaded region's tile ranges to OpenFreeMap/Cloudflare (similar to viewing those tiles online). No activity tracks, profile names or watch serials are sent.
  - Local tiles and assets reach MapLibre through the `av-map://` custom protocol backed by Tauri `ipc::Response`, so no extra CSP network origins or local HTTP server are needed.
  - **Failure behaviour:** if a download fails or is cancelled, partial `.tmp` files are deleted and existing packs stay intact. Tiles missing from saved packs fall back to `https://tiles.openfreemap.org` when online, or leave the blank route view when offline.

### Content Security Policy

Tested in task 2.7 (2026-12-05): set in `src-tauri/tauri.conf.json`, built with `npm run tauri build`, and opened from the `.dmg`.

```
default-src 'self'; connect-src ipc: http://ipc.localhost https://tiles.openfreemap.org; img-src 'self' blob: data: https://tiles.openfreemap.org; style-src 'self' 'unsafe-inline'; worker-src blob:; child-src blob:
```

- `ipc:` and `http://ipc.localhost` are needed for Tauri v2 commands (Tauri CSP docs).
- MapLibre needs `blob:` workers and `blob:`/`data:` images (design D8). MapLibre 6 would load its worker from `maplibre-gl-worker.mjs` next to its own script, which Vite does not copy and `worker-src blob:` would block. So `src/features/activity/lib/map-setup.ts` (shared by `RouteMap.tsx` and the Routes page preview map) bundles the worker source (`?raw` import) and passes it to `setWorkerUrl` as a `blob:` URL. Rendered tiles verified in the built app on 2026-12-06; Wi-Fi-off check remains in task 8.3.
- No remote scripts or fonts. Fonts are bundled files, covered by `default-src 'self'`. Tauri adds hashes for its own scripts at build time.
- `style-src 'unsafe-inline'` is needed because Astryx adds `<style>` elements at runtime with no nonce option. See TDR-002.
- Capabilities: the `main` window has an empty permission list. The UI calls no plugin and no core JavaScript API; folder and zip picking runs in Rust.
- The updater, Photon place search, Valhalla routing and offline map pack downloads run in Rust, so GitHub, `photon.komoot.io`, `valhalla1.openstreetmap.de` and `btrfs.openfreemap.com` need no CSP entries.

## Photon geocoder

- **Endpoint:** `https://photon.komoot.io/api/?q=<query>&limit=6` (verified 2026-12-06).
- **Client:** Rust backend (`src-tauri/src/maps/search.rs`, `reqwest` `0.13.5`), throttled to at most 1 request per second across the app and every `--mcp` process (file-backed throttle `<data>/net/photon.throttle`, `src-tauri/src/net_throttle.rs`) with a descriptive `User-Agent`. A request whose turn would be more than 30 s away is refused with "This online service is busy with earlier requests. Try again shortly." (`network`) and is never sent, so bursts cannot reach the service. Decision: [ADR-013](../adr/013-bounded-offline-map-packs.md).
- **Terms:** free public OpenStreetMap geocoder operated by Komoot, no API key or account, fair-use rate limits (exact burst limit UNVERIFIED).
- **Data sent:** only the place name typed by the user (Settings > Offline maps, the Routes builder) or the public query text of MCP `search_places` (needs `agentWriteRoutes`). Activity GPS tracks, saved routes, profile names and watch serials are never sent.
- **Response used:** name, region, country, point, and `extent` as `bounds` when Photon returns one (`null` otherwise).
- **Failure behaviour:** offline errors, HTTP 429 rate limits, invalid responses and empty matches surface as clear plain-English messages without crashing or stalling. Activity-area map downloads work without Photon using local route bounds.

## FOSSGIS Valhalla

- **Endpoint:** `POST https://valhalla1.openstreetmap.de/route` (Valhalla `3.9.3`, probed 2026-12-12, [TDR-019](../tdr/019-valhalla-routing-and-planned-course-watch-check.md)). Decision: [ADR-023](../adr/023-saved-routes-valhalla-routing-and-mcp-boundary.md), automatic snapping [ADR-024](../adr/024-opt-in-follow-roads-auto-snap.md).
- **Client:** Rust backend (`src-tauri/src/routes/valhalla.rs`, shared `reqwest` client and `User-Agent`, plus `X-Client-Id: activity-vault.desktop`). Request building and parsing live in `crates/vault-core/src/routes/valhalla.rs`. Throttled to at least 1.1 s between calls across the app and every `--mcp` process (`<data>/net/valhalla.throttle`); as for Photon, a call whose turn would be more than 30 s away is refused as busy and never sent.
- **Request:** 2 to 10 waypoints (first and last `break`, the rest `via`), `pedestrian` costing for walking, running and hiking (`max_hiking_difficulty: 3` for hiking) or `bicycle` for cycling, `use_hills` 0.0 / 0.5 / 1.0, `elevation_interval: 30`, `directions_type: "none"`.
- **Terms:** free community server run by FOSSGIS e.V., no key or account, fair use, no SLA. Data © OpenStreetMap contributors (ODbL); the Routes builder shows the attribution and a privacy note before snapping.
- **Limits (live):** at most 10 locations per request (error 150); pedestrian paths up to 100 km (error 154).
- **Data sent:** only waypoints and routing options, and only when the owner clicks "Snap to paths", when the owner has switched on "Follow roads" in the route builder (a request about 0.8 s after the last change; the switch is off by default and is not saved, [ADR-024](../adr/024-opt-in-follow-roads-auto-snap.md)) or when an authorised agent calls `plan_route`. Never profile names, watch serials or recorded activities.
- **Failure behaviour:** timeouts, offline errors, 4xx, 429 and 5xx map to fixed plain-English messages. The upstream body, which can echo coordinates, is never shown or logged. Placed waypoints stay in the builder. Missing or no-data elevation (`null`, `-32768`) gives a route without altitude instead of an error.

## GPX files

- **Source:** a `.gpx` file the owner picks in a Rust file dialog (`PickKind::Gpx`); the UI never sends a path.
- **Parsing:** `crates/vault-core/src/routes/gpx.rs` with `roxmltree` `0.21`. Tracks (`trk/trkseg/trkpt`) first, then routes (`rte/rtept`). Files over 10 MB, DTDs, malformed XML and fewer than 2 valid points are refused.
- **Storage:** parsed points go to `profiles/<uuid>/routes.json`. The original GPX file is not archived.

## Garmin Connect export

- **Version:** the 2026 export layout was checked against a real export on 2026-12-11 (TDR-016). Gear, training plans and weekly reports were empty in that export, so those three parsers are still checked against synthetic files only.
- **What it is:** the bulk "Export your data" zip, or one activity's "Export Original". Both give `.FIT` files; the bulk export also holds the JSON files below. The user picks the folder or zip in a Rust dialog.
- **Terms:** the user's own data, downloaded by the user. The app makes no call to Garmin Connect. Connect API libraries are not used (`garth` broke after a login change in March 2026).
- **Failure behaviour:**
  - Zips (nested too) are extracted to `~/Library/Caches/dev.activityvault.desktop/import-<uuid>/`. Every entry goes through `ZipFile::enclosed_name()`; entries that point outside are skipped.
  - Limits: nesting depth 3, 50,000 entries, 4 GB uncompressed. Past a limit, the import stops with a clear error.
  - The temp folder is deleted at the end. Leftover `import-*` folders are deleted at launch.
- **JSON files (ADR-017):** only 10 file name patterns are read, by suffix or prefix, case-insensitive. Every other JSON file (account, social, settings, `user_profile.json`) is never extracted, hashed or archived.

  | Folder                   | Patterns                                                            | Tables                                                                            |
  | ------------------------ | ------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
  | `DI-Connect-Wellness/`   | `*_sleepData.json`, `*_AbnormalHrEvents.json`                       | `sleep_nights`, `abnormal_hr_events`                                              |
  | `DI-Connect-Metrics/`    | `ActivityVo2Max_*`, `MetricsMaxMetData_*`, `TrainingHistory_*`      | `vo2_max_records`, `max_met_metrics`, `training_history`                          |
  | `DI-Connect-Aggregator/` | `HydrationLogFile_*`                                                | `hydration_logs`                                                                  |
  | `DI-Connect-Fitness/`    | `*_gear`, `*_workout`, `*_trainingPlan`, `*_weekly_training_report` | `gear`, `imported_workouts`, `imported_training_plans`, `weekly_training_reports` |
  - Names often start with the owner's email or account ID. `sanitise_json_source_name` keeps only the pattern name and `YYYY-MM-DD` dates before a name reaches `files.source_name`, the UI or a log.
  - Parsing drops `userProfilePK`, owner, author and account fields, and the tables hold no coordinates.
  - Export windows overlap. When two files hold the same row key, each table keeps the row that ranks highest by a fixed rule, with the file hash as the last tie-break, so import order never changes the result.
  - A file that is not valid JSON is recorded as damaged and not archived. Valid JSON with none of the expected fields is recorded as not an activity. Neither stops the import.
  - Checked against a real export on 2026-12-11 (TDR-016): sleep, abnormal heart rate, VO2 Max, Max MET, training history, hydration and workouts parse with every column filled except REM. Gear and training plans were empty lists there, and the weekly report file held report settings, not weekly figures; those three are still unverified with real content. Re-run `crates/vault-core/tests/real_json_export.rs` with `ACTIVITY_VAULT_REAL_EXPORT_DIR` set to check a new export.

## GitHub Releases

- **Repo:** `https://github.com/cmdaltctr/activity-vault` (public, MIT).
- **Updater feed:** `https://github.com/cmdaltctr/activity-vault/releases/latest/download/latest.json`, checked on every launch.
- **Downloads:** each release holds `.dmg` (first install), `.app.tar.gz` and `.sig` (updater) and `latest.json`. Built for `aarch64-apple-darwin` by `tauri-action@v1`.
- **Client:** `tauri-plugin-updater` 2.14, used from Rust only (`src-tauri/src/commands/updates.rs`). The webview has no updater permission. Restart runs through `src-tauri/src/restart.rs` (waits for exit before reopening the macOS `.app` bundle so the Dock icon is reused, falling back to `AppHandle::request_restart()` outside a bundle; `tauri-plugin-process` is not used). The public key is in `tauri.conf.json`. Decisions: [ADR-009](../adr/009-github-releases-updater.md), [ADR-010](../adr/010-ui-driven-import-and-rebuild-sessions.md), [TDR-012](../tdr/012-macos-relaunch-without-duplicate-dock-icon.md).
- **Update guard:** "Update and restart" queues the update, so new imports and rebuilds are refused (`update_pending`). The download runs at once. The install waits until running imports and rebuilds end, then the app restarts.
- **Terms:** GitHub Actions and Releases are free for public repos on standard runners. App licence: MIT.
- **Failure behaviour:**
  - Offline or feed down: `check_for_update` fails with `update_check_failed`. The launch check ignores it apart from one log line. The profile picker opens normally.
  - Download or install stops: `update_failed` ("Update failed" with "Try again"). The installed version keeps working, and "Try again" reuses the checked update.
  - Signature does not match, or the signed version differs from the feed: `update_not_verified` ("Update could not be verified", spec `app-updates`). The update is not installed.
  - App runs from the disk image, from App Translocation, or from a folder it cannot write to: `app_not_in_applications`. The app asks the user to move it to Applications first. Rust checks the executable path and makes a test write next to the `.app`.
  - Bad release: delete `latest.json` from it so clients stop updating, then fix forward.

## MCP clients

- **Clients:** Claude Code (`claude mcp add`) and Claude Desktop (JSON config entry). Both start the app binary with `--mcp` over stdio. Tools: [mcp.md](./mcp.md).
- **Version:** `rmcp` 3.12.1 (official Rust MCP SDK, Apache-2.0, verified). Decision: [ADR-008](../adr/008-stdio-mcp-mode.md).
- **Terms and privacy:** whatever a tool returns is sent to the agent's model provider, under that provider's terms. Access is `off` by default per profile. Positions need the separate `stats_routes` level. The settings page shows this note next to the level selector.
- **Failure behaviour:**
  - Profile `off`: "profile not available".
  - Schema mismatch: "Open Activity Vault and rebuild this profile's database".
  - Gatekeeper or the ad-hoc signature may block a client from starting the installed app. UNVERIFIED: test `--mcp` from the installed `.dmg` build.

## iCloud Drive (opt-in sync)

- **Folder:** `~/Library/Mobile Documents/com~apple~CloudDocs/Activity Vault/`, branded with `icon.icns` via macOS `NSWorkspace`.
- **Synced items:** `profiles.json` (a profile newly pushed or pulled has `agentAccess` reset to `off` and `agentWriteWorkouts` and `agentWriteRoutes` reset to `false`), SHA-256 archive `.fit` and `.json` files, and verified watch snapshots (`ADR-012`). Live SQLite databases (`activities.db`, `-wal`, `-shm`) are never synced.
- **Deletes and watch moves (`ADR-026`):** `profiles.json` version 2 keeps `deletedProfiles` (`id`, `deletedAt`) and `watchOwners` (`unitId`, `owner`, `changedAt`, milliseconds since the Unix epoch). A profile deleted on either Mac leaves both lists and is never pulled back; the other Mac moves its local folder to the Bin. iCloud archive files are never deleted automatically. Each watch goes to the owner of its newest link or move, so it is in at most one profile. Version 1 files still load. An older app refuses a version 2 file ("saved by a newer version") without writing, so its sync fails until it is updated.
- **Terms:** subject to the user's Apple iCloud Drive account and storage limits. The app performs local file I/O; macOS handles cloud transfer.
- **Failure behaviour:** if iCloud Drive is unavailable or signed out, sync fails with `not_found` and leaves local files untouched. An archive file that fails its SHA-256 check is never copied; the sync carries on with the other files and profiles and logs one `icloud` warning with the count (`damagedFiles`). Cloud-only `.icloud` placeholder files are skipped cleanly.
