# Proposal

## Why

Activity Vault can send a past recorded activity to a Garmin watch as a course (`FIT_TYPE_6`), and AI agents can draft and schedule workouts through MCP, yet there is no way to store standalone routes, import GPX tracks, build a route on the map, or let an AI find and snap a nearby public route to real paths for a planned workout. Adding a saved routes library with opt-in OpenStreetMap routing lets the owner pair workout plans with real, watch-ready courses without exposing their home location or allowing automatic watch writes.

## What Changes

- Add a per-profile **Routes** library stored in `profiles/<uuid>/routes.json` (outside SQLite, surviving database rebuilds, with cross-process advisory locking shared with `training-calendar.json`) and a **Routes** sidebar destination with a MapLibre preview, route list, GPX import, save-from-activity action, and an interactive waypoint map builder.
- Add opt-in OpenStreetMap path-snapping via FOSSGIS Valhalla (`https://valhalla1.openstreetmap.de/route`, free, no API key or account) with cross-process file-backed rate limiting (≥ 1.1 s for Valhalla, ≥ 1 s for Photon), `pedestrian` (walking, running, hiking) and `bicycle` (cycling) costing, hill preference (`flat`, `balanced`, `hilly`), and interpolated leg elevation when available.
- Extend `encodeCourse` and watch course transfer so any saved route can be sent to a plugged-in Fenix watch through `GARMIN/NEWFILES` using thinned points and strictly rising synthetic pace timestamps.
- Extend scheduled `CalendarEntry` items in `training-calendar.json` with an optional `routeId` reference (with explicit `clearRoute` on updates so moving an entry never drops its linked route), showing the linked route in Calendar views and clearing dangling links when a route is deleted.
- Add an independent per-profile `agentWriteRoutes` permission in `profiles.json` (default `false`, reset to `false` on iCloud push/pull, toggled in **Settings > AI integration** as "Allow AI tools to plan and save routes") and expose `canWriteRoutes` in `list_profiles`.
- Add six MCP tools:
  - `list_routes` (any shared profile; at `stats`, returns only `id`, `sport`, `source`, metrics and `pointCount` with no `name`, `notes`, coordinates or bounds; at `stats_routes`, also includes `name` and `notes`),
  - `get_route` (requires `stats_routes`; route metadata, bounds and points thinned to at most 1,000 points),
  - `search_places` (requires `agentWriteRoutes`; public OpenStreetMap place lookup via the cross-process throttled Photon client, never reading profile data),
  - `plan_route` (requires `agentWriteRoutes`; snaps 2–10 waypoints (the FOSSGIS per-request location limit) via Valhalla, computes distance, ascent/descent and sport-paced `estimatedTimeS`, optionally saves or updates a route in `routes.json`, and omits `name`, `notes`, coordinates and bounds at `stats`),
  - `save_route` (requires `agentWriteRoutes`; creates or updates `manual`/`routed` routes without touching owner-imported `gpx`/`activity` routes, omitting `name`, `notes`, coordinates and bounds at `stats`),
  - `delete_route` (requires `agentWriteRoutes`; deletes `manual`/`routed` routes and clears referencing `routeId` fields in `training-calendar.json`, even when `agentWriteWorkouts` is `false`).
- Extend MCP `schedule_workout` with optional `route_id` and `clear_route` parameters (validated against `routes.json`, preserving linked routes when moving entries).
- Give saved workout templates an optional default route (`routeId`, with `clearRoute`; ADR-025). New calendar entries copy it when scheduled without a route choice. The Workouts builder and the Calendar quick workout dialog get a "Route (optional)" picker and a "New route…" hand-off to the Routes builder. A workout with a known route can be sent with "Send workout and route": the workout and course FIT files go to `GARMIN/NEWFILES` in one batch. MCP `save_workout` accepts `route_id` / `clear_route` with only `agentWriteWorkouts`.
- Keep `activities.db`, `archive/`, `profiles.json` and mounted Garmin watches strictly untouched by MCP; sending a route to a watch remains an explicit manual action in the desktop app.

### Out of Scope

- Direct watch writes from MCP or automatic course sync during calendar sync (courses are sent explicitly per route via `GARMIN/NEWFILES`).
- Turn-by-turn course-point (`MesgNum.COURSE_POINT`) cue generation, GPX export, archiving original GPX files, iCloud sync of `routes.json` (matching `training-calendar.json`), and offline local routing engines.

## Capabilities

### New Capabilities

- `saved-routes`: Profile-scoped saved route storage (`routes.json`), GPX import, save-from-activity, interactive waypoint map builder, opt-in FOSSGIS Valhalla snap-to-path routing with hill preference and elevation interpolation, cross-process throttling, and route map preview.

### Modified Capabilities

- `watch-transfer`: Support encoding and sending any saved route as a valid `FIT_TYPE_6` course via `GARMIN/NEWFILES` using thinned points and strictly rising synthetic pace timestamps.
- `training-calendar`: Support optionally linking and clearing a saved `routeId` on scheduled `CalendarEntry` items without losing links on move, displaying the linked route in calendar views, and unlinking dangling references when a route is deleted.
- `offline-maps`: Allow the existing Photon place-search client to serve authorised MCP `search_places` calls with caller-supplied public query text while enforcing cross-process throttling and keeping profile data strictly local.
- `agent-access`: Add the orthogonal `agentWriteRoutes` permission, `canWriteRoutes` in `list_profiles`, `list_routes`, `get_route`, `search_places`, `plan_route`, `save_route`, `delete_route`, optional `route_id`/`clear_route` on `schedule_workout`, airtight `Stats only` redaction (including route names and notes), protection of owner-imported GPX/activity routes, and privacy-safe `mcp` audit logging.

## Impact

- **Core (`crates/vault-core`):** Extract shared atomic locked JSON helper (`storage.rs`), add `routes` module (`model`, `store`, `gpx` using existing `roxmltree`, `math`, `valhalla` request builder + `polyline6` decoder + elevation interpolator), `paths.rs` (`routes_file`, `net_dir`), `maps/photon.rs` (`PlaceMatch` projection), `profiles` (`agent_write_routes` + iCloud sync reset), `calendar` (optional `route_id` + `clear_route`, unlink helper), `queries/agent` (route read/write/audit methods). Zero new Cargo crates.
- **Tauri & MCP (`src-tauri`):** Add file-backed cross-process throttle (`src-tauri/src/net_throttle.rs`), `src-tauri/src/routes/` (Valhalla HTTP client reusing `maps::build_http_client` and `USER_AGENT`), `src-tauri/src/state_routes.rs`, Tauri commands for route CRUD / GPX picker / save-from-activity / snap-to-path / `set_agent_write_routes`, and MCP route tools in `src-tauri/src/mcp/tools/routes.rs` and `params/routes.rs`.
- **Frontend (`src/`):** New `src/features/routes/` (`RoutesPage`, `RouteList`, `RoutePreviewMap`, `RouteBuilderPanel`, `use-routes.ts`), shared MapLibre offline setup helper, "Save as route" on `ActivityPage`, generalised `SendCourseDialog`, optional route linking in Calendar, `Routes` in `AppHeader` / `views.ts`, new toggle in `AgentAccessSection`, thinned strictly-rising synthetic timestamps in `src/features/transfer/lib/course.ts`, regenerated `ts-rs` bindings.
- **Docs & ADRs:** Update `docs/api/ipc.md`, `docs/api/mcp.md`, `docs/api/integrations.md`, `AGENTS.md` (§2 Principle 3, §4 folder layout, §7 privacy), and write ADR-023, ADR-024, ADR-025 and TDR-019.
