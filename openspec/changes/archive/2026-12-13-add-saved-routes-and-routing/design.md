# Design

## Context

See `proposal.md` for motivation and scope, and `specs/` for the behavioural contract.

Activity Vault already has:

- verified `FIT_TYPE_6` course encoding (`src/features/transfer/lib/course.ts`) and flat `GARMIN/NEWFILES` transfer verified on Fenix 3 HR ([TDR-007](../../../docs/tdr/007-fenix-3-hr-newfiles-and-backup-verification.md)) and Fenix 5S ([TDR-009](../../../docs/tdr/009-fenix-5s-verification.md));
- profile-scoped JSON storage outside SQLite with cross-process `rustix::fs::flock` locking and unique atomic temp files (`crates/vault-core/src/calendar/store.rs`, [ADR-022](../../../docs/adr/022-opt-in-mcp-workout-writes-and-full-query-surface.md));
- `roxmltree` `0.21` in `vault-core` and a shared `reqwest` `0.13` + `rustls` client (`USER_AGENT`, `build_http_client`) plus Photon geocoder (`src-tauri/src/maps/`, [ADR-013](../../../docs/adr/013-bounded-offline-map-packs.md));
- MapLibre GL 6 with bundled `blob:` worker and offline-first `av-map://` tiles (`src/features/activity/components/RouteMap.tsx`);
- 21 MCP tools in `src-tauri/src/mcp/` over `vault_core::queries::agent::AgentVault`, with `agentAccess` (`off`, `stats`, `stats_routes`) and orthogonal `agentWriteWorkouts`.

Constraints from `AGENTS.md`:

- Free, no paid API keys, accounts or cloud backends (Principle 5).
- `vault-core` has zero network, `tauri` or `rmcp` dependencies; all HTTP calls live in `src-tauri`.
- Workspace `unsafe_code = "forbid"`, no `unwrap`/`expect` outside tests, no source file over 500 lines (tests 700), no `@tauri-apps/*` outside `src/ipc/`, Astryx components and tokens only (MapLibre mount element excepted).
- Watches are written only via explicit desktop UI clicks through `write_to_newfiles` (Principle 4, [ADR-011](../../../docs/adr/011-watch-writes-only-through-newfiles.md)).

## Goals / Non-Goals

**Goals:**

- Provide a durable per-profile saved routes store (`routes.json`) safe across concurrent GUI + `--mcp` writers and database rebuilds, sharing one atomic locked-JSON helper with `training-calendar.json`.
- Support local-only route creation (GPX import, save from recorded activity, straight-line waypoints) with zero network traffic, alongside opt-in OpenStreetMap path-snapping via FOSSGIS Valhalla.
- Enforce cross-process rate limits (≥ 1 s Photon, ≥ 1.1 s Valhalla) across the GUI and any concurrent `--mcp` processes.
- Let AI agents search public parks/trailheads (`search_places`), plan and save real footpath/cycleway routes (`plan_route`, `save_route`), and pair them with scheduled workouts (`schedule_workout`) while keeping `Stats only` profiles completely blind to the user's home location, recorded GPS tracks, and saved route names/notes/coordinates.
- Reuse existing `FIT_TYPE_6` course transfer and MapLibre + offline `av-map://` rendering with zero new Cargo or npm dependencies.

**Non-Goals:**

- No direct watch writes from MCP or automatic course transfer during calendar sync.
- No turn-by-turn `MesgNum.COURSE_POINT` cue synthesis in v1 (Fenix 3 HR / 5S follow the breadcrumb track directly).
- No archiving of raw imported GPX files or iCloud Drive sync of `routes.json` (matching `training-calendar.json`).
- No offline local routing graph downloads.

## Decisions

### D1: Routing provider — FOSSGIS Valhalla (`https://valhalla1.openstreetmap.de/route`)

Evaluated four OSM routing options against Activity Vault's free/no-key constraint and workout-matching requirements (research verified 2026-12-12):

| Criterion                                               | Weight   | FOSSGIS Valhalla             | FOSSGIS OSRM           | BRouter (`brouter.de`)         | OpenRouteService            |
| ------------------------------------------------------- | -------- | ---------------------------- | ---------------------- | ------------------------------ | --------------------------- |
| Performance & stability                                 | 20%      | 4                            | 4                      | 2 (single-session kill)        | 4                           |
| Maintainability                                         | 20%      | 4 (clean JSON + `polyline6`) | 4 (simple GET)         | 3 (profile drift across hosts) | 3 (key management)          |
| Learning curve                                          | 15%      | 4                            | 5                      | 3                              | 4                           |
| Community & ecosystem                                   | 15%      | 5 (FOSSGIS e.V.)             | 5 (FOSSGIS e.V.)       | 4                              | 4                           |
| Project fit (free, no key, foot/bike, hills, elevation) | 30%      | 5                            | 2 (no hills/elevation) | 4 (bike-first)                 | 1 (needs account + API key) |
| **Weighted Total**                                      | **100%** | **4.5**                      | **3.7**                | **3.2**                        | **2.9**                     |

**Decision:** Use FOSSGIS Valhalla (`https://valhalla1.openstreetmap.de/route`) as the single opt-in routing backend.

- **Why:** Free, no API key or account; native `costing: "pedestrian"` (walking, running, hiking) and `costing: "bicycle"` (cycling); supports `use_hills` (`0.0` = flat, `0.5` = balanced, `1.0` = hilly) directly matching flat knee-friendly walks vs hill sessions; supports `type: "via"` on intermediate waypoints (permits U-turns on out-and-back routes without creating extra legs, and works cleanly for loops); supports `elevation_interval` inside `/route` (elevation tiles restored on `valhalla1.openstreetmap.de` on 2026-07-19, `valhalla/valhalla#6167`) and degrades cleanly when elevation is absent.
- **Request shape (verified via live probe in Task 1.5 before writing the parser):**
  - `locations`: 2 to 10 ordered waypoints (FOSSGIS returns error 150 "Exceeded max locations: 10" above 10; verified in Task 1.5) (reject identical consecutive points before calling HTTP). First and last are `type: "break"`; intermediate points are `type: "via"`.
  - `costing`: `"pedestrian"` for `walking` / `running` / `hiking` (with `costing_options.pedestrian = { use_hills, walkway_factor: 0.9 }`, plus `max_hiking_difficulty: 3` when `sport == "hiking"` so SAC T1–T3 trails are included) or `"bicycle"` for `cycling` (with `costing_options.bicycle = { use_hills }`).
  - `elevation_interval`: `30.0` (metres), `units: "kilometers"`, `directions_type: "none"` (live probe in Task 1.5 confirms `directions_type: "none"` still returns `legs[].shape` and `legs[].elevation`, and records FOSSGIS distance/location limits in TDR-019).
- **Leg decoding and elevation interpolation (`crates/vault-core/src/routes/valhalla.rs`):**
  - Decode each `trip.legs[k].shape` (`polyline6`) in pure safe Rust (~30 lines, zero new crates).
  - With `elevation_interval = interval_m`, `trip.legs[k].elevation` is sampled every `interval_m` metres along leg `k` (sample `i` sits at distance `i * interval_m`), **not** 1-to-1 with decoded vertices. For each leg `k`, compute cumulative haversine distance along its decoded vertices and linearly interpolate elevation from the bracketing samples `[floor(d / interval_m), ceil(d / interval_m)]` (clamping at the leg's last sample). Concatenate legs in order without duplicating shared boundary vertices.
  - Treat `null`, Valhalla's `-32768` no-data sentinel, non-finite values, or values outside `[-500, 9000]` as `None`. If fewer than 2 vertices obtain valid altitude, set `altitude_m: None`, `ascent_m: None`, `descent_m: None`, `elevation_available: false`.
- **Fair-use compliance & safe errors:**
  - Reuse the existing shared `USER_AGENT` from `src-tauri/src/maps/mod.rs` (no duplicate constant) and send the voluntary good-citizen header `X-Client-Id: activity-vault.desktop` requested by Valhalla maintainers in `valhalla/valhalla#3373`.
  - Show `Data © OpenStreetMap contributors (ODbL), routing by Valhalla (FOSSGIS)` in the Routes builder.
  - Map all HTTP failures (`400`, `422`, `429`, `5xx`, timeout, offline) to **fixed plain-English messages** — never echo upstream response bodies (which can contain coordinates) into error messages or `activity-vault.log`.
- **Alternatives rejected:**
  - _FOSSGIS OSRM (`routing.openstreetmap.de/routed-foot`)_: no elevation and no hill-avoidance costing; silently falling back when the owner requested `flat` would mislead them. Documented as a future fallback option in ADR-023.
  - _BRouter (`brouter.de`)_: official docs warn concurrency is strictly limited (_"one session kills the other"_), and hiking/walking profiles differ across hosts.
  - _OpenRouteService_: requires account registration and an API key (violates Principle 5).

### D2: Shared atomic JSON helper & per-profile route storage (`profiles/<uuid>/routes.json`)

- **Shared storage helper (`crates/vault-core/src/storage.rs`):** Extract `with_file_lock(path, lock_name, f)` and `write_json_atomic(path, tmp_prefix, value)` from `crates/vault-core/src/calendar/store.rs` (currently 494 lines) so both `calendar/store.rs` and `routes/store.rs` share one `rustix::fs::flock` + unique sibling `.tmp` + `sync_all()` + atomic rename + parent dir `sync_all()` implementation with zero code duplication.
- **Data model (`crates/vault-core/src/routes/model.rs`, exported via `ts-rs`):**
  - `RoutesFile { version: u32, routes: Vec<SavedRoute> }` (`FORMAT_VERSION = 1`). Missing file loads as empty v1; corrupt JSON or `version > 1` is refused without overwriting.
  - Supported outdoor route sports (`VALID_ROUTE_SPORTS`): `walking`, `running`, `hiking`, `cycling`, `generic` (`swimming` is excluded as non-course). Saving a recorded activity maps its sport key through the sport family (`running`/`trail_running` → `running`; `cycling`/`mountain_biking`/`road_biking`/`gravel_cycling` → `cycling`; `walking` → `walking`; `hiking` → `hiking`; others → `generic`).
  - `SavedRoute`: `id` (UUID v4), `name` (1–15 printable ASCII chars, trimmed), `sport`, `notes` (0–512 chars), `source` (`gpx`, `activity`, `manual`, `routed`), `distance_m`, `ascent_m: Option<f64>`, `descent_m: Option<f64>` (3 m hysteresis dead-band), `bounds: RouteBounds`, `waypoints: Vec<RouteWaypoint>` (control points for map builder re-editing; empty for GPX/activity imports), `points: Vec<RoutePoint>` (`lat`, `lon`, `distance_m`, `altitude_m`, rounded to 6 decimal degrees / 0.1 m and thinned to ≤ 5,000 points preserving endpoints), `updated_at` (Unix s UTC).
  - `SavedRouteSummary` (GUI list): metadata + `name`, `notes`, `point_count` (no coordinates/bounds).
  - `AgentRouteSummary` (MCP): omits `name` and `notes` when `agentAccess == Stats` so place names stored in route titles/notes cannot leak on `Stats only` profiles; includes `name` and `notes` only at `StatsRoutes`.
- **No-deadlock, no-race calendar consistency:**
  - Never hold `routes.lock` and `training-calendar.lock` at the same time.
  - When scheduling or updating a `CalendarEntry` with `route_id: Some(id)`, perform a lockless atomic-file read of `routes.json` **inside** `calendar::with_lock` to verify `id` exists. Because `delete_route` atomically replaces `routes.json` under `routes.lock`, releases `routes.lock`, and _then_ acquires `training-calendar.lock` to unlink `route_id`, a concurrent schedule either sees the route before delete (and delete's subsequent unlink clears it) or runs after delete's atomic rename and fails with `not_found`.
  - An abrupt process crash between the two atomic writes in `delete_route` could still leave a dangling `routeId`; Calendar views and MCP tolerate unknown `routeId` cleanly.
- **Deleted-profile safety:** MCP route write checks (`require_route_write`) verify that the profile directory exists (matching `require_write` in `crates/vault-core/src/queries/agent/mod.rs`) before `with_file_lock` runs, so MCP can never recreate a deleted profile folder.

### D3: GPX import in `vault-core` using existing `roxmltree`

- Native file picker (`PickKind::Gpx`, filtering `.gpx` files) runs in Rust via `tauri-plugin-dialog` so the frontend never handles raw file paths (`AGENTS.md` §4).
- `crates/vault-core/src/routes/gpx.rs` enforces `MAX_GPX_BYTES = 10 * 1024 * 1024` (10 MB) and parses via `roxmltree::Document::parse` (rejecting DTDs by default).
- Reads `<trk>/<trkseg>/<trkpt lat lon>` with optional `<ele>`, concatenating segments in order; falls back to `<rte>/<rtept>` when no `<trkpt>` exists.
- Extracts `<trk><name>` or `<metadata><name>` (or file stem) and sanitises to 1–15 printable ASCII chars (fallback `"Imported Route"`).
- Rejects `< 2` valid finite points or out-of-range coordinates (`lat ∉ [-90, 90]`, `lon ∉ [-180, 180]`); out-of-range `<ele>` (`∉ [-500, 9000]`) becomes `None`.

### D4: Thinned strictly-rising synthetic timestamps for saved-route courses

- Shared default sport speed table (in both `crates/vault-core/src/routes/math.rs` for MCP `estimatedTimeS` and `src/features/transfer/lib/course.ts` for course timestamps):
  - `walking`: `1.35 m/s`, `hiking`: `1.10 m/s`, `running`: `2.80 m/s`, `cycling`: `5.55 m/s`, `generic`: `1.50 m/s`.
- `courseInputFromSavedRoute(route, name, nowUnixS)` in `src/features/transfer/lib/course.ts`:
  1. Thins `route.points` **first** to `<= MAX_COURSE_POINTS` (1,000) preserving index `0` and the final point.
  2. Assigns strictly rising integer seconds: `t[0] = 0`, `t[i] = Math.max(t[i - 1] + 1, Math.round(pt.distanceM / speedMps))`, avoiding repeated timestamps on dense or fast cycling tracks.
  3. Passes the thinned points to existing `encodeCourse` (`FIT_TYPE_6`), then writes via `sendCourseToWatch` (`GARMIN/NEWFILES`, `WriteKind::Course`, `UpdateGuard`, `WatchQueue`).

### D5: Unified Calendar `routeId` update contract (`route_id` + `clear_route`)

- Add `#[serde(default, skip_serializing_if = "Option::is_none")] pub route_id: Option<String>` to `CalendarEntry` (`training-calendar.json` stays `FORMAT_VERSION = 2`).
- Add `#[serde(default, skip_serializing_if = "Option::is_none")] pub route_id: Option<String>` and `#[serde(default)] pub clear_route: bool` to `SetCalendarEntryInput` and MCP `ScheduleWorkoutInput`:
  - `route_id: None, clear_route: false`: on create, `routeId = None`; on update/move (`id` / `entry_id` supplied), **preserve** the existing `routeId`.
  - `route_id: Some(id), clear_route: false`: validate `id` exists in `routes.json` (inside `calendar::with_lock`) and set `routeId = Some(id)`.
  - `route_id: None, clear_route: true`: clear `routeId` to `None`.
  - `route_id: Some(_), clear_route: true`: refuse with `Error::InvalidInput`.
- This single rule requires zero custom serde deserialisers or extra crates, guarantees moving an entry by date never silently drops its route link, and behaves identically in the GUI and MCP.
- Add `calendar::unlink_route(path, route_id) -> Result<usize>` returning how many entries were unlinked.

### D6: Orthogonal `agentWriteRoutes` permission, `Stats only` privacy & owner-route protection

- Add `#[serde(default)] pub agent_write_routes: bool` (`agentWriteRoutes`, default `false`) to `Profile` in `crates/vault-core/src/profiles/model.rs` (no `profiles.json` version bump) and reset `copy.agent_write_routes = false` on both push and pull in `crates/vault-core/src/icloud/sync.rs`.
- Expose `canWriteRoutes: bool` in `SharedProfile` (`list_profiles`), add `set_agent_write_routes(id, enabled)` IPC command, and add a dedicated `Switch` in **Settings > AI integration** (`AgentAccessSection.tsx`) explaining that online routing sends only the requested waypoints to FOSSGIS Valhalla and does not share recorded activities or home location.
- **Protection of owner-imported routes:** MCP `save_route`, `plan_route(id)` and `delete_route` may only update or delete routes whose `source` is `manual` or `routed`; targeting a route with `source: "gpx"` or `source: "activity"` fails with a plain message stating that owner-imported routes can only be changed in Activity Vault.
- **`PlaceMatch` projection for `search_places`:** Add `PlaceMatch { name, region, country, lat, lon, bounds: Option<RouteBounds> }` in `crates/vault-core/src/maps/photon.rs` reading the actual Photon GeoJSON `[lon, lat]` point and returning `bounds: Some(...)` **only** when Photon provides a real `extent` (`None` otherwise — never the 15 km offline-map fallback box).
- **Coordinate and place-name redaction matrix across MCP tools:**

| MCP Tool        | Required permission                       | Reads profile GPS? | Network call?                    | At `stats` returns                                                                                                                 | At `stats_routes` returns                   |
| --------------- | ----------------------------------------- | ------------------ | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `list_routes`   | `stats` or `stats_routes`                 | No                 | No                               | `id`, `sport`, `source`, distance/ascent/descent, `pointCount`, `updatedAt` (no `name`/`notes`/coords)                             | Same + `name`, `notes` (still no coords)    |
| `get_route`     | `stats_routes` only                       | Yes                | No                               | Refused (`Positions are not shared...`)                                                                                            | Full metadata + `bounds` + points (≤ 1,000) |
| `search_places` | `agentAccess != off` + `agentWriteRoutes` | No                 | Photon (cross-process ≥ 1 s)     | Public OSM `PlaceMatch[]` for caller query                                                                                         | Same                                        |
| `plan_route`    | `agentAccess != off` + `agentWriteRoutes` | No                 | Valhalla (cross-process ≥ 1.1 s) | `id?`, `sport`, `source`, distance/ascent/descent, `estimatedTimeS`, `pointCount`, `elevationAvailable` (no `name`/`notes`/coords) | Same + `name`, `notes`, `bounds`            |
| `save_route`    | `agentAccess != off` + `agentWriteRoutes` | No                 | No                               | `AgentRouteSummary` (no `name`/`notes`/coords)                                                                                     | `AgentRouteSummary` + `name`, `notes`       |
| `delete_route`  | `agentAccess != off` + `agentWriteRoutes` | No                 | No                               | `{ deletedRouteId, unlinkedEntryCount }`                                                                                           | Same                                        |

- Add `Error::RouteWritesNotAllowed` (`route_writes_not_allowed`). Every mutating route call logs a privacy-safe `info` entry under target `mcp` with operation and count only (zero names, notes, coordinates, IDs or paths).

### D7: Cross-process file-backed throttle & modular `src-tauri` state

- Add `VaultPaths::net_dir()` (`<data>/net/`) and `src-tauri/src/net_throttle.rs` implementing a file-backed cross-process throttle (`FileThrottle`) using `rustix::fs::flock` on `<data>/net/photon.throttle` (1.0 s min gap) and `<data>/net/valhalla.throttle` (1.1 s min gap), storing the next-allowed Unix millisecond timestamp in the file, releasing the lock before `tokio::time::sleep` (never holding a lock across `.await`, `unsafe_code = "forbid"`).
- Replace in-memory `PhotonThrottle` with `FileThrottle` so the GUI and all `--mcp` processes share one fair-use budget per upstream service.
- Add `src-tauri/src/routes/` (`mod.rs` with `RoutingEndpoints`, `valhalla.rs` with `route_waypoints`) and `src-tauri/src/state_routes.rs` (matching `state_calendar.rs`) so `src-tauri/src/state.rs` (458 lines) stays well under the 500-line cap.
- Share `reqwest::Client` (`maps::build_http_client`), `MapEndpoints`, `RoutingEndpoints`, and `FileThrottle` in both `AppState` (GUI) and `VaultServer` (`--mcp`), bringing MCP tools from 21 to 27.

### D8: UI Architecture (Astryx + MapLibre reuse)

- Add `{ name: 'routes'; routeId?: string }` to `src/app/views.ts` and a `Routes` item in `AppHeader.tsx` with a new icon in `src/shared/lib/icons.tsx`.
- Extract shared MapLibre style/offline protocol setup from `src/features/activity/components/RouteMap.tsx` into a shared helper so `ActivityPage` and `RoutesPage` reuse the bundled `blob:` worker, `av-map://` protocol, light/dark styles, and OSM attribution.
- `RoutesPage` (Astryx components + tokens only, split into `RoutesPage.tsx`, `RouteList.tsx`, `RoutePreviewMap.tsx`, `RouteBuilderPanel.tsx`, `use-routes.ts`):
  - Left pane: saved routes list with sport Badge, distance, ascent, source pill, "Import GPX", and "New route".
  - Main pane: MapLibre preview (waypoint markers styled with colours from `src/shared/lib/tokens.ts`), metrics bar (distance, ascent, descent, point count, estimated time), and actions ("Send to watch", "Edit", "Delete").
  - Builder mode: optional place pan/zoom search (reusing `searchMapPlaces`), click-map to add numbered waypoints, Astryx up/down/remove buttons to reorder waypoints (no drag-and-drop dependency), sport & hill preference selectors, explicit **"Snap to paths"** button or the opt-in **"Follow roads"** switch (D10; with FOSSGIS Valhalla + OSM attribution/privacy notice) vs local straight-line save, watch-safe name + notes, and **Save route**.
- Generalise `SendCourseDialog` to send either an activity or a `SavedRoute`, and add **"Save as route"** on `ActivityPage` when `detail.hasPositions` is true.
- Layout: under the full-width saved-routes list the page is a split view. The map pane stays sticky at the top of the scroll area (`av-sticky-route`, height `70vh`) while the details or builder panel scrolls beside it. The panel width is user-adjustable with Astryx `useResizable` and `ResizeHandle` (default 380 px, minimum 300 px, maximum 60% of the split, saved as `av.routesPanelWidth`, keyboard-operable). Below a 1100 px viewport the panes stack with no handle. MapLibre follows the pane size through its own container `ResizeObserver`.
- Calendar scheduling dialogs/cards allow selecting or clearing a linked route, preserve `routeId` on date moves, show a route chip when linked, and jump to `{ name: 'routes', routeId }` on click.

### D10: Opt-in "Follow roads" automatic snapping (ADR-024)

- Add an Astryx `Switch` "Follow roads" to the builder, next to the Snap to paths button. Off by default, held in builder state only, reset to off for each builder session; the text says the waypoints go to the free OpenStreetMap router (FOSSGIS Valhalla) while it is on.
- While on, a change to the waypoints, sport or hill preference restarts an 800 ms wait (`use-auto-snap.ts`). When it ends and the draft has 2 to 10 waypoints, the builder runs the existing `snap()`: same `snap_route_to_paths` command, same throttle, same plain errors, and the same `snapGen` check that discards stale results. A failure is not retried until the draft changes.
- Turning the switch off, loading another draft or leaving the builder clears a wait that has not fired. No Rust, IPC or MCP change. While on, the Snap to paths and Use straight lines buttons are hidden.
- This supersedes only ADR-023's "explicit click" rule for the builder; MCP `plan_route` is unchanged.

### D11: Workout default routes and "Send workout and route" (ADR-025)

- Add `#[serde(default, skip_serializing_if = "Option::is_none")] pub route_id: Option<String>` to `SavedWorkoutTemplate`, and `route_id` + `clear_route` to `SaveWorkoutTemplateInput` and MCP `SaveWorkoutInput`, with the D5 rule: neither keeps the route on update (none on create), `route_id` sets it after a lockless `routes.json` check inside `calendar::with_lock`, `clear_route` removes it, both are refused. A route-only change bumps `updatedAt`, not the FIT `timeCreated`.
- **Copy at schedule time, not resolve at read time.** A new entry (single or batch) with no route choice copies the template's default when that route still exists; `route_id` overrides it; `clear_route` (now allowed with `dates`) links none. Moves never re-copy. Existing entries are not back-filled and do not follow later template edits. Readers stay unchanged.
- Route delete clears the ID from templates and entries; the returned count stays entries only. A dangling default is no route.
- New Tauri command `send_workout_with_course_to_watch` writes the workout FIT and the saved route's course FIT (`courseInputFromSavedRoute` + `encodeCourse`, `FIT_TYPE_6`) as one `WriteKind::Workout` batch through `write_to_newfiles`: one update guard, one lease, one batch + 2 MB free-space check. The Workouts send card and the Calendar drawer offer "Send workout and route" when the effective route is a known saved route, with "Send workout only" beside it. Calendar "Sync to watch" adds no courses, because a course has no stable identity on the watch and repeated syncs would duplicate it.
- UI: "Route (optional)" picker (`RouteSelector`) and "New route…" in the Workouts builder and the Calendar quick workout dialog. "New route…" opens the Routes builder with the unsaved workout (`{ name: 'routes', forWorkout }`); saving the route returns to Workouts with the workout restored and the new route selected but not yet saved. The schedule dialog starts a new entry's picker at the template's default.
- MCP: linking is a workout write (`agentWriteWorkouts` only, never writes `routes.json`); template `routeId` is shown at `stats` and `stats_routes`, like entry `routeId`.

### D9: Decision records & live verification

- Write **ADR-025** (`docs/adr/025-workout-default-routes.md`) for workout default routes and the one-batch send (D11).
- Write **ADR-024** (`docs/adr/024-opt-in-follow-roads-auto-snap.md`) for the opt-in Follow roads switch (D10).
- Write **ADR-023** (`docs/adr/023-saved-routes-valhalla-routing-and-mcp-boundary.md`) in the implementation PR covering `routes.json`, FOSSGIS Valhalla (with weighted matrix), cross-process file throttling, owner-route protection, and `agentWriteRoutes` / `Stats only` privacy.
- Write **TDR-019** (`docs/tdr/019-valhalla-routing-and-planned-course-watch-check.md`) recording the Task 1.5 live Valhalla probe (response shape, `elevation_interval`, `directions_type: "none"`, `via` waypoints, FOSSGIS service limits) and the Task 6.3 live Fenix 3 HR / 5S planned-course check (including concurrent workout + course behaviour).

## Risks / Trade-offs

- **FOSSGIS Valhalla availability & service limits** → Volunteer server with no SLA (outage seen 2026-09-02; elevation off briefly in July 2026; strict location/distance limits). Mitigation: Task 1.5 live-probes exact limits and response shape before building the parser; elevation degrades cleanly to `None`; all HTTP/4xx/5xx errors map to fixed plain messages without losing placed waypoints; GPX import, activity save and straight-line routes work 100% offline.
- **Large `routes.json` if many long routes are saved** → Mitigation: cap stored routes at 5,000 points and round stored coordinates to 6 decimal places (~0.11 m) and distances/altitudes to 0.1 m; future `version: 2` can split geometries into `profiles/<uuid>/routes/<id>.json` if ever needed.
- **Two-file unlink crash window (`routes.json` vs `training-calendar.json`)** → Mitigation: never hold nested locks; validate `route_id` inside `calendar::with_lock` via atomic read; tolerate any rare crash-orphaned `routeId` gracefully in UI and MCP.
- **Change breadth** → Kept as one cohesive OpenSpec change with 6 self-contained, testable waves so implementation can land and verify cleanly layer by layer without leaving half-wired specs.

## Migration Plan

- Purely additive storage:
  - `profiles.json`: `agentWriteRoutes` uses `#[serde(default)]` (existing profiles load with `false`; no version bump).
  - `training-calendar.json`: `CalendarEntry.routeId` uses `#[serde(default, skip_serializing_if = "Option::is_none")]` (existing calendars load cleanly; no version bump).
  - `routes.json`: new per-profile file created lazily on first route save; missing file loads as empty v1.
- No database schema migration (`activities.db` stays unchanged).
- **Rollback note:** Downgrading to an older Activity Vault build leaves `routes.json` untouched on disk and reads `profiles.json` and `training-calendar.json` cleanly, **except** that any older build that later writes `training-calendar.json` or `profiles.json` will drop the unknown `routeId` and `agentWriteRoutes` fields on save.
