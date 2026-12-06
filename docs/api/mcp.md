# MCP tools (agent to app)

Every tool the `--mcp` server offers. Update this file in the same PR as the tool (`AGENTS.md` section 6).
Decision record: [ADR-008](../adr/008-stdio-mcp-mode.md). Spec: `agent-access`.

## Status

**No tools are built yet.** Task 10.3 builds them. Task 10.5 completes this file and tests it with Claude Code.

## Transport

- Start: `"<path to Activity Vault.app>/Contents/MacOS/<binary>" --mcp`. The binary name is set by the build (task 2.1). Quote the path, because the app name has a space.
- Protocol: MCP over stdio, `rmcp` 3.12 on `tokio`. No window, no network port.
- stdout carries only the protocol. Logs go to stderr. Logs never hold positions, paths, names or serials.

## Access levels

Each profile has `agent_access` in `profiles.json`. It is read on **every** tool call, so a change in the app applies at once.

| Level           | Shown in the app as | What an agent can read                                                                                                               |
| --------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `off` (default) | Off                 | Nothing. The profile is not listed. Any call that names it fails with "profile not available".                                       |
| `stats`         | Stats only          | Summaries, laps, totals, series without positions. No latitude, longitude, route geometry or place names. SQL cannot read `streams`. |
| `stats_routes`  | Stats and routes    | All of the above, plus positions in series and `streams` in SQL.                                                                     |

## Connection rules

For **each** tool call, the server:

1. Reads the profile's access level and refuses if it is too low.
2. Opens the profile database with `SQLITE_OPEN_READ_WRITE` and **without** `SQLITE_OPEN_CREATE`. (A read-only open fails on a WAL database when the `-shm` file is missing.)
3. Sets `PRAGMA query_only = ON` and `PRAGMA busy_timeout = 5000`.
4. Checks `PRAGMA user_version`. On mismatch: "Open Activity Vault and rebuild this profile's database". This runs before step 5, because the authorizer denies `PRAGMA`.
5. Installs the allowlist authorizer: `SELECT`, reads of the allowed tables and plain SQL functions. Denies `ATTACH`, `PRAGMA` and all writes. For the SQL tool, `streams` is allowed only at `stats_routes` (its blob holds positions). The series and activity tools read `streams` at `stats` too; Rust drops positions and route bounds before it replies.
6. Runs the query through `vault-core/src/queries/` (the same code as the app), then closes the connection.

The server never changes a database, an archive file or `profiles.json`.

## Tools

| Tool                         | Input | Output | Access level needed |
| ---------------------------- | ----- | ------ | ------------------- |
| _None built yet (task 10.3)_ |       |        |                     |

## Planned (task 10.3), not built yet

Inputs and outputs below come from the spec and tasks. Task 10.3 sets the exact fields, then this list moves into the table above.

| Tool                  | Planned input                                | Planned output                                                                                             | Access level needed                       |
| --------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| `list_profiles`       | none                                         | Profiles with level `stats` or `stats_routes` (id, name, level)                                            | Any profile not `off` (others are hidden) |
| `list_activities`     | profile, optional sport, optional date range | Activity summaries                                                                                         | `stats`                                   |
| `get_activity`        | profile, activity id                         | One activity summary and its laps                                                                          | `stats`                                   |
| `get_activity_series` | profile, activity id                         | Time series, at most 1,000 points. Heart rate, altitude, speed, distance; positions only at `stats_routes` | `stats` (positions need `stats_routes`)   |
| `get_totals`          | profile, month, year or date range           | Distance, time and count per sport, equal to the app's totals page                                         | `stats`                                   |
| `run_sql`             | profile, one SQL statement                   | At most 500 rows, with a "cut" flag. Stops after 2 seconds                                                 | `stats` (`streams` needs `stats_routes`)  |

## Planned error messages (from the spec)

- "profile not available": profile is `off` or does not exist.
- "Positions are not shared for this profile.": SQL read of `streams` at `stats`.
- A read-only error: any write through `run_sql`.
- "the query took too long": more than 2 seconds (exact wording set in task 10.2).
- "Open Activity Vault and rebuild this profile's database": schema version mismatch.

## Privacy

Whatever a tool returns goes to the agent's model provider. This is the only way data leaves the Mac, and it is opt-in per profile. See [integrations: MCP clients](./integrations.md#mcp-clients).
