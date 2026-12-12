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

The MCP server SHALL open each profile database in query-only mode with a new connection for each tool call, and SHALL NOT change any database, archive file or profile setting. It SHALL refuse SQL that attaches another database, runs a pragma, or writes.

#### Scenario: Write attempt through SQL

- **WHEN** an agent sends `DELETE FROM activities` through the SQL tool
- **THEN** the call fails with a read-only error and the activity count is unchanged

#### Scenario: Attach attempt

- **WHEN** an agent sends `ATTACH DATABASE` through the SQL tool
- **THEN** the call is refused and no other file is opened

#### Scenario: App closed

- **WHEN** the app window is closed and an agent asks for a shared profile's activities
- **THEN** the tool returns them

#### Scenario: Database needs a rebuild

- **WHEN** a profile's database format does not match the app version
- **THEN** every tool for that profile fails with "Open Activity Vault and rebuild this profile's database"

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
