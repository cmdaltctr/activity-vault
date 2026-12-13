# agent-access Specification

## Purpose

Lets an AI agent (for example Claude Desktop or Claude Code) read a profile's activity data through MCP, so the owner can ask questions about it. Access is read-only, opt-in per profile, and never includes GPS positions unless the owner allows it.

## Requirements

### Requirement: Local MCP server mode

The app SHALL run as an MCP server over standard input and output when it is started with the `--mcp` argument. In this mode it SHALL NOT open a window or listen on any network port, and it SHALL work while the app window is closed.

#### Scenario: Agent starts the server

- **WHEN** an MCP client starts the app with `--mcp`
- **THEN** the client completes the MCP handshake and lists the app's tools, and no app window opens

### Requirement: Access level per profile

Each profile SHALL have an agent access level: "Off", "Stats only" or "Stats and routes". New profiles SHALL start at "Off". Only the profile owner can change it, in the profile settings.

#### Scenario: New profile

- **WHEN** a new profile is created
- **THEN** its agent access level is "Off"

#### Scenario: Profile set to Off

- **WHEN** an agent lists profiles and profile B is "Off"
- **THEN** profile B is not in the list, and any tool call that names profile B fails with "profile not available"

### Requirement: No GPS positions without permission

For a profile at "Stats only", no tool SHALL return latitude, longitude, route geometry, bounds or place names (including saved route names and notes) from the profile's activities, streams or saved routes. Profile GPS positions and route names/notes SHALL be returned only for a profile at "Stats and routes". Public OpenStreetMap place lookup (`search_places`, gated by `agentWriteRoutes`) SHALL query only the caller's public text and SHALL never read profile data.

#### Scenario: Stats only

- **WHEN** an agent asks for the series of an activity in a "Stats only" profile
- **THEN** the result has heart rate, altitude, speed and distance, and no position fields

#### Scenario: Stats and routes

- **WHEN** the same request is made after the owner sets "Stats and routes"
- **THEN** the result also includes positions

#### Scenario: Saved route coordinates hidden at Stats only

- **WHEN** an agent calls `get_route` on a "Stats only" profile, even when `agentWriteRoutes` is enabled
- **THEN** the tool refuses with "Positions are not shared for this profile."

### Requirement: Read-only access

The MCP server SHALL open each profile database in query-only mode with a new connection per tool call, refusing writes, `ATTACH` and `PRAGMA`. It SHALL never modify `activities.db`, `archive/`, `profiles.json` or any Garmin watch. MCP writes SHALL touch only `training-calendar.json` (when `agentWriteWorkouts` is enabled) and `routes.json` (when `agentWriteRoutes` is enabled, plus clearing dangling `routeId` fields on route deletion).

#### Scenario: Write attempt through SQL

- **WHEN** an agent sends `DELETE FROM activities` through the SQL tool, even on a profile with workout or route writes enabled
- **THEN** the call fails with a read-only error and the activity count is unchanged

#### Scenario: Attach attempt

- **WHEN** an agent sends `ATTACH DATABASE` through the SQL tool
- **THEN** the call is refused and no other file is opened

#### Scenario: App closed

- **WHEN** the app window is closed and an agent asks for a shared profile's activities, training calendar or saved routes
- **THEN** the tool returns them

#### Scenario: Database needs a rebuild

- **WHEN** a profile's database format does not match the app version
- **THEN** every database-backed tool for that profile fails with "Open Activity Vault and rebuild this profile's database"

### Requirement: Activity tools

The server SHALL offer tools to list profiles, list activities with sport and date filters, get one activity's summary and laps, get one activity's time series thinned to at most 1,000 points, and get totals per sport for a month, a year or a date range.

#### Scenario: Monthly question

- **WHEN** an agent calls the totals tool for November 2026 in a shared profile
- **THEN** it gets the same distance, time and count per sport that the app's totals page shows for that month

### Requirement: Read-only SQL tool

The server SHALL offer a tool that runs one read-only SQL statement against a profile, stops it after 2 seconds, and returns at most 500 rows. In a "Stats only" profile the query SHALL NOT be able to read position data.

#### Scenario: Row limit

- **WHEN** a query would return 5,000 rows
- **THEN** the tool returns the first 500 rows and says the result was cut

#### Scenario: Positions blocked

- **WHEN** an agent queries the stream data of a "Stats only" profile through SQL
- **THEN** the tool refuses with "Positions are not shared for this profile."

#### Scenario: Slow query

- **WHEN** a query runs for more than 2 seconds
- **THEN** the tool stops it and says the query took too long

### Requirement: Connection instructions

The profile settings SHALL show the exact command to connect Claude Code and the configuration entry for Claude Desktop, and a short note that shared data is sent to the agent's model provider.

#### Scenario: Copy setup

- **WHEN** the owner opens the agent access settings
- **THEN** the app shows a copyable `claude mcp add` command and a Claude Desktop configuration entry, both with the app's real path quoted so the space in "Activity Vault.app" works, and the privacy note

### Requirement: Opt-in workout and calendar write permission

Each profile SHALL store an independent boolean permission `agentWriteWorkouts` defaulting to `false` (older `profiles.json` files without it SHALL load as `false`). Only the owner may toggle it in **Settings > AI integration** while AI integration is enabled. `list_profiles` SHALL include `canWriteWorkouts` and SHALL NOT expose `sex` or `birthYear`. Setting `agentAccess` to `off` SHALL block all reads and writes.

#### Scenario: New or existing profile defaults to read-only

- **WHEN** a new profile is created or an older `profiles.json` without `agentWriteWorkouts` is loaded
- **THEN** `agentWriteWorkouts` is `false` and `list_profiles` reports `canWriteWorkouts: false` once AI integration is enabled

#### Scenario: Write tool refused when toggle is off

- **WHEN** a profile has `agentAccess` set to `stats` or `stats_routes` and `agentWriteWorkouts` is `false`, and an agent calls `save_workout`, `delete_workout`, `schedule_workout` or `unschedule_workout`
- **THEN** the tool fails with a plain message stating that workout and calendar writes are turned off for this profile, and `training-calendar.json` is unchanged

#### Scenario: AI integration turned off blocks writes

- **WHEN** a profile has `agentAccess` set to `off`
- **THEN** any workout or calendar write tool call for that profile fails with "profile not available"

#### Scenario: Owner toggles write permission in Settings

- **WHEN** the owner enables or disables "Allow AI tools to manage workouts and calendar" in **Settings > AI integration**
- **THEN** the setting saves to `profiles.json` and takes effect on the next MCP tool call without restarting the server

### Requirement: Health, personal records and monthly distance MCP tools

For any profile at `stats` or `stats_routes`, the MCP server SHALL offer read-only `get_heart_rate_summary`, `list_abnormal_hr_events`, `get_steps_summary`, `get_personal_records`, `get_hydration_summary` and `get_monthly_distance` tools returning the same zero-GPS figures as the app's own views without watch serial numbers.

#### Scenario: Health and personal records match the app

- **WHEN** an agent calls `get_heart_rate_summary`, `get_steps_summary`, `get_personal_records`, `get_hydration_summary` or `get_monthly_distance` on a `stats` profile
- **THEN** each tool returns the same figures as the corresponding app page, including dynamic `extraTabs` for personal records, with no coordinates or watch serial numbers

#### Scenario: Abnormal heart-rate alerts omit watch serials

- **WHEN** an agent calls `list_abnormal_hr_events` for a date range on a shared profile
- **THEN** it returns the events in that range with date, time, heart-rate value and threshold, and no watch serial number

### Requirement: Fitness library and training calendar read MCP tools

For any profile at `stats` or `stats_routes`, the MCP server SHALL offer `get_fitness_library` (returning gear, imported workouts excluding hidden workouts, imported training plans and weekly reports, with an optional `include` filter) and `get_training_calendar` (returning saved templates and scheduled entries from `training-calendar.json`, with optional `from`/`to` date filtering and optional `include_activities: true` without GPS).

#### Scenario: Fitness library filters sections and omits hidden workouts

- **WHEN** an agent calls `get_fitness_library` with `include: ["gear", "imported_workouts"]`
- **THEN** only `gear` and `importedWorkouts` are returned, and workouts hidden in `hidden-imported-workouts.json` are excluded

#### Scenario: Training calendar combines planned workouts and completed activities

- **WHEN** an agent calls `get_training_calendar` with `from`, `to` and `include_activities: true`
- **THEN** the response includes saved templates, scheduled entries inside `[from, to]`, and completed activities inside `[from, to]` with no GPS coordinates

#### Scenario: Training calendar works before any database exists

- **WHEN** a shared profile has no database yet and an agent calls `get_training_calendar` with `include_activities` omitted or `false`
- **THEN** the tool returns the profile's templates and entries without opening `activities.db`

### Requirement: Workout template write MCP tools

For profiles with `agentAccess` not `off` and `agentWriteWorkouts: true`, the MCP server SHALL offer `save_workout` (creates a v2 template when `id` is omitted or updates an existing template in place while keeping `serialNumber` and bumping `timeCreated`, enforcing all watch-safe name and FIT step limits) and `delete_workout` (deletes a template and all referencing calendar entries, returning `{ deletedTemplateId, removedEntryCount }`).

#### Scenario: Create and update a structured workout

- **WHEN** an agent calls `save_workout` with a valid name, sport and v2 blocks (including a repeat block), then calls `save_workout` again with the returned `id` and updated blocks
- **THEN** the first call creates the template in `training-calendar.json` with `serialNumber >= 1`, and the second updates it in place, keeps `serialNumber` and bumps `timeCreated`

#### Scenario: Invalid workout input rejected cleanly

- **WHEN** an agent calls `save_workout` with a name over 15 ASCII characters, out-of-range heart rate or more than 20 expanded FIT steps
- **THEN** the tool fails with a plain validation error and leaves `training-calendar.json` unchanged

#### Scenario: Delete workout cascades calendar entries

- **WHEN** an agent calls `delete_workout` for a template referenced by three calendar entries
- **THEN** the template and all three entries are removed and the tool returns `removedEntryCount: 3`

### Requirement: Calendar scheduling write MCP tools and audit logging

When `agentAccess` is not `off` and `agentWriteWorkouts` is `true`, the server SHALL offer `schedule_workout` (single date, atomic batch up to 60 dates, or move by `entry_id`, with optional `route_id` validated against `routes.json` and `clear_route` to unlink) and `unschedule_workout` (one or up to 60 `entry_ids` atomically). Every successful MCP write SHALL log a privacy-safe `mcp` audit entry omitting names, notes, dates, IDs, coordinates and paths.

#### Scenario: Batch schedule a training block atomically

- **WHEN** an agent calls `schedule_workout` with a valid `template_id` and four `YYYY-MM-DD` dates
- **THEN** all four calendar entries are persisted in one atomic save and returned, and if any date is invalid nothing is written

#### Scenario: Schedule a workout paired with a saved route

- **WHEN** an agent calls `schedule_workout` with a valid `template_id`, a date, and a valid `route_id` from `routes.json`
- **THEN** the created calendar entry stores `routeId`, and an unknown `route_id` is refused with `not_found` before writing anything

#### Scenario: Moving a scheduled entry keeps its linked route unless cleared

- **WHEN** an agent calls `schedule_workout` with `entry_id` and a new `date` without `route_id` or `clear_route: true`
- **THEN** the entry moves to the new date and retains its existing `routeId`, whereas passing `clear_route: true` clears `routeId` to `null`

#### Scenario: Mixing conflicting schedule arguments fails cleanly

- **WHEN** an agent calls `schedule_workout` with both `date` and `dates`, with both `entry_id` and `dates`, or with both `route_id` and `clear_route: true`
- **THEN** the tool fails with a plain validation error and leaves `training-calendar.json` unchanged

#### Scenario: Unschedule removes only calendar entries and logs safely

- **WHEN** an agent calls `unschedule_workout` with two valid `entry_ids`
- **THEN** both entries are removed, the saved workout template remains intact, and the app log records a privacy-safe `mcp` entry containing no names, notes, dates, IDs or file paths

### Requirement: Opt-in route planning and write permission

Each profile SHALL store an independent boolean permission `agentWriteRoutes` defaulting to `false` (older `profiles.json` files without it SHALL load as `false`, and iCloud push/pull SHALL reset it to `false`). Only the owner may toggle it in **Settings > AI integration** while AI integration is enabled. `list_profiles` SHALL include `canWriteRoutes`. Setting `agentAccess` to `off` SHALL block all route reads, searches and writes.

#### Scenario: New or legacy profile defaults route writes off

- **WHEN** a new profile is created or an older `profiles.json` without `agentWriteRoutes` is loaded
- **THEN** `agentWriteRoutes` is `false` and `list_profiles` reports `canWriteRoutes: false` once AI integration is enabled

#### Scenario: Owner toggles route write permission in Settings

- **WHEN** the owner enables or disables "Allow AI tools to plan and save routes" in **Settings > AI integration**
- **THEN** the setting saves to `profiles.json` and takes effect on the next MCP tool call without restarting the server

#### Scenario: Route write or routing tool refused when toggle is off

- **WHEN** a profile has `agentAccess` set to `stats` or `stats_routes` and `agentWriteRoutes` is `false`, and an agent calls `search_places`, `plan_route`, `save_route` or `delete_route`
- **THEN** the tool fails with a plain message stating that route planning and writes are turned off for this profile, makes no external HTTP request, and leaves `routes.json` unchanged

#### Scenario: AI integration turned off blocks route tools

- **WHEN** a profile has `agentAccess` set to `off`
- **THEN** any route read, search or write tool call for that profile fails with "profile not available"

### Requirement: Saved routes read MCP tools

For any profile at `stats` or `stats_routes`, the server SHALL offer `list_routes` returning saved route summaries (`id`, `sport`, `source`, `distanceM`, `ascentM`, `descentM`, `pointCount`, `updatedAt`, plus `name` and `notes` only at `stats_routes`) with zero coordinates or bounds. The server SHALL also offer `get_route` returning route metadata, bounds and points thinned to at most 1,000 points only at `stats_routes`.

#### Scenario: List routes at Stats only omits names, notes and coordinates

- **WHEN** an agent calls `list_routes` on a `stats` profile with two saved routes
- **THEN** both summaries are returned with `id`, `sport`, `source`, distance, ascent, descent, point count and timestamp, and no `name`, `notes`, latitude, longitude or bounding box fields

#### Scenario: Get route returns thinned geometry only at Stats and routes

- **WHEN** an agent calls `get_route` on a `stats_routes` profile for an existing route ID
- **THEN** the tool returns `name`, `notes`, bounding box and points thinned to at most 1,000 points

### Requirement: Public place search MCP tool

When `agentAccess` is not `off` and `agentWriteRoutes` is `true`, the server SHALL offer `search_places` taking `profile_id` and a public place `query`, querying Photon through the cross-process 1 req/s throttle and returning up to 6 public place matches (`name`, `region`, `country`, `lat`, `lon`, and real Photon `bounds` when present, `null` otherwise). It SHALL never read profile activities, routes or personal details.

#### Scenario: Search public park for route planning

- **WHEN** an agent calls `search_places` with `query: "Hyde Park London"` on a profile with `agentWriteRoutes: true`
- **THEN** the server sends only `q` and `limit=6` to Photon and returns matching public place records with real coordinates (and `bounds: null` when Photon returns no extent) without reading `activities.db` or `routes.json`

### Requirement: Route planning MCP tool

When `agentAccess` is not `off` and `agentWriteRoutes` is `true`, the server SHALL offer `plan_route` taking `profile_id`, `waypoints` (2 to 10 ordered `{ lat, lon }`), `sport`, `hill_preference` (`flat`, `balanced`, `hilly`), `save` (bool), and optional `id`, `name`, `notes`. It SHALL snap via FOSSGIS Valhalla, compute `estimatedTimeS` from distance and the sport's default speed, and omit `name`, `notes`, coordinates and bounds from responses on a `stats` profile.

#### Scenario: Plan and save a flat walking route at Stats only

- **WHEN** an agent calls `plan_route` on a `stats` profile with `agentWriteRoutes: true`, four park waypoints, `sport: "walking"`, `hill_preference: "flat"`, `save: true` and `name: "Park Loop 4k"`
- **THEN** the route is snapped through Valhalla, saved into `routes.json`, and the tool returns `id`, `sport`, `source`, `distanceM`, `ascentM`, `descentM`, `estimatedTimeS`, `pointCount` and `elevationAvailable` with no `name`, `notes`, coordinates or bounds

#### Scenario: Preview a planned route without saving

- **WHEN** an agent calls `plan_route` with `save: false`
- **THEN** Valhalla computes the snapped route and the tool returns distance, ascent, descent, `estimatedTimeS`, `pointCount` and `elevationAvailable` without writing to `routes.json`

### Requirement: Route save and delete MCP tools

When `agentAccess` is not `off` and `agentWriteRoutes` is `true`, the server SHALL offer `save_route` (creates a `manual` route from explicit `points`, or updates an existing `manual`/`routed` route's metadata or points, omitting `name`, `notes`, coordinates and bounds at `stats`) and `delete_route` (removes a `manual`/`routed` route and clears referencing `routeId` fields in `training-calendar.json`). Every mutating route call SHALL write a privacy-safe `mcp` audit log entry.

#### Scenario: Delete route unlinks calendar entries even with workout writes off

- **WHEN** a profile has `agentWriteRoutes: true` and `agentWriteWorkouts: false`, and an agent calls `delete_route` for a `routed` route linked to two scheduled calendar entries
- **THEN** the route is removed from `routes.json`, both calendar entries keep their workout dates with `routeId` cleared, the tool returns `{ deletedRouteId, unlinkedEntryCount: 2 }`, and the `mcp` audit log records only the operation and count

### Requirement: Protect owner-imported routes from MCP modification

MCP route write tools (`save_route`, `plan_route` with an existing `id`, and `delete_route`) SHALL NOT overwrite or delete routes whose `source` is `gpx` or `activity`. Only routes created locally as `manual` or `routed` may be updated or removed via MCP.

#### Scenario: Owner-imported GPX or activity route protected from MCP modification

- **WHEN** an agent calls `save_route`, `plan_route` with `id`, or `delete_route` targeting a route whose `source` is `gpx` or `activity`
- **THEN** the tool refuses with a plain message stating that owner-imported routes can only be changed in Activity Vault, leaving `routes.json` unchanged

### Requirement: Workout default routes through MCP

When `agentWriteWorkouts` is `true`, `save_workout` SHALL accept `route_id` (it SHALL exist in `routes.json`) and `clear_route` with the `schedule_workout` rule (ADR-025). Linking SHALL be a workout write: it SHALL NOT need `agentWriteRoutes` or write `routes.json`. `schedule_workout` SHALL copy the default into new entries without a route choice and accept `clear_route` with `dates`. Template `routeId` SHALL be shown at `stats` and `stats_routes`, like entry `routeId`.

#### Scenario: Agent sets a default route with workout writes only

- **WHEN** an agent with `agentWriteWorkouts: true` and `agentWriteRoutes: false` calls `save_workout` with a valid `route_id`
- **THEN** the template stores `routeId`, `routes.json` is unchanged, and a later `schedule_workout` without a route choice creates entries with that `routeId`

#### Scenario: Default route link refused without workout writes

- **WHEN** an agent calls `save_workout` with a `route_id` while `agentWriteWorkouts` is `false`
- **THEN** the tool fails with the workout-writes-off message and nothing is written

#### Scenario: Stats-only calendar shows only the opaque route ID

- **WHEN** an agent at `stats` reads `get_training_calendar` for a profile whose template has a default route
- **THEN** the response contains the template's `routeId` but not the route's name, notes or coordinates

#### Scenario: Agent links an owner-imported route

- **WHEN** an agent calls `save_workout` with the `route_id` of an owner-imported `gpx` route
- **THEN** the template stores the link and the `gpx` route itself is unchanged

#### Scenario: Batch schedule without the default route

- **WHEN** an agent calls `schedule_workout` with `dates` and `clear_route: true` for a template with a default route
- **THEN** every new entry has no `routeId`
