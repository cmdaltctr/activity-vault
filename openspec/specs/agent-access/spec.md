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

For a profile at "Stats only", no tool SHALL return latitude, longitude, route geometry or place names. Positions SHALL be returned only for a profile at "Stats and routes".

#### Scenario: Stats only

- **WHEN** an agent asks for the series of an activity in a "Stats only" profile
- **THEN** the result has heart rate, altitude, speed and distance, and no position fields

#### Scenario: Stats and routes

- **WHEN** the same request is made after the owner sets "Stats and routes"
- **THEN** the result also includes positions

### Requirement: Read-only access

The MCP server SHALL open each profile database in query-only mode with a new connection for each tool call, and SHALL NOT change any database, archive file, profile setting or Garmin watch. It SHALL refuse SQL that attaches another database, runs a pragma, or writes. Writes SHALL be limited strictly to `training-calendar.json` through the dedicated workout and calendar write tools, and only when workout writes are enabled for that profile.

#### Scenario: Write attempt through SQL

- **WHEN** an agent sends `DELETE FROM activities` through the SQL tool, even on a profile with workout writes enabled
- **THEN** the call fails with a read-only error and the activity count is unchanged

#### Scenario: Attach attempt

- **WHEN** an agent sends `ATTACH DATABASE` through the SQL tool
- **THEN** the call is refused and no other file is opened

#### Scenario: App closed

- **WHEN** the app window is closed and an agent asks for a shared profile's activities or training calendar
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

For profiles with `agentAccess` not `off` and `agentWriteWorkouts: true`, the MCP server SHALL offer `schedule_workout` (schedules a template on one `date`, atomically batch-schedules up to 60 `dates`, or moves an existing `entry_id`) and `unschedule_workout` (atomically removes one `entry_id` or up to 60 `entry_ids`). Every successful MCP write SHALL log a privacy-safe audit entry under target `mcp` with no names, notes, dates, IDs or paths.

#### Scenario: Batch schedule a training block atomically

- **WHEN** an agent calls `schedule_workout` with a valid `template_id` and four `YYYY-MM-DD` dates
- **THEN** all four calendar entries are persisted in one atomic save and returned, and if any date is invalid nothing is written

#### Scenario: Mixing conflicting schedule arguments fails cleanly

- **WHEN** an agent calls `schedule_workout` with both `date` and `dates`, or with both `entry_id` and `dates`
- **THEN** the tool fails with a plain validation error and leaves `training-calendar.json` unchanged

#### Scenario: Unschedule removes only calendar entries and logs safely

- **WHEN** an agent calls `unschedule_workout` with two valid `entry_ids`
- **THEN** both entries are removed, the saved workout template remains intact, and the app log records a privacy-safe `mcp` entry containing no names, notes, dates, IDs or file paths
