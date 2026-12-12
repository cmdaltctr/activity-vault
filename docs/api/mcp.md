# MCP tools (agent to app)

Every tool the `--mcp` server offers. Update this file in the same PR as the tool (`AGENTS.md` section 6).
Decision record: [ADR-008](../adr/008-stdio-mcp-mode.md). Spec: `agent-access`.

## Status

Nine MCP tools are implemented (`src-tauri/src/mcp/`, logic in `vault-core/src/queries/agent/`), including `get_app_logs` for privacy-safe diagnostics (ADR-015). Live Claude Code verification on the installed build passed on 2026-12-06 (task 10.5).

## Transport

- Start: `"<path to Activity Vault.app>/Contents/MacOS/activity-vault" --mcp`. The binary is the Cargo package name (no `mainBinaryName` in `tauri.conf.json`); task 10.5 confirms it on the installed build. Quote the path, because the app name has a space.
- Protocol: MCP over stdio, `rmcp` 3.12 on `tokio`. No window, no network port.
- stdout carries only the protocol. Logs go to stderr. Logs never hold positions, paths, names or serials.

### Client setup (Settings > Agent access)

The app shows both texts with its real path from `app_info` (`executablePath`). `src/features/settings/lib/mcp-setup.ts` builds them, and its tests run the quoted path through `/bin/sh`.

- Claude Code (once, in Terminal). The path is in single quotes; a `'` in the path becomes `'\''`. Everything after `--` goes to the app, so `--mcp` is not read by `claude`:

  ```sh
  claude mcp add --scope user --transport stdio activity-vault -- '/Applications/Activity Vault.app/Contents/MacOS/activity-vault' --mcp
  ```

- Claude Desktop: add this entry to `claude_desktop_config.json`, then restart Claude Desktop. JSON escaping covers the path:

  ```json
  {
    "mcpServers": {
      "activity-vault": {
        "command": "/Applications/Activity Vault.app/Contents/MacOS/activity-vault",
        "args": ["--mcp"]
      }
    }
  }
  ```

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
2. Opens the profile database with `SQLITE_OPEN_READ_WRITE` and **without** `SQLITE_OPEN_CREATE`. (A read-only open fails on a WAL database when the `-shm` file is missing.) Sets `SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE`, so closing the last connection never checkpoints or deletes `-wal` and `-shm` (after a rebuild swap they can belong to the app's new log).
3. Sets `PRAGMA query_only = ON` and `PRAGMA busy_timeout = 5000`.
4. Checks `PRAGMA user_version`. On mismatch: "Open Activity Vault and rebuild this profile's database". This runs before step 5, because the authorizer denies `PRAGMA`.
5. Installs the allowlist authorizer: `SELECT`, reads of the allowed tables and plain SQL functions. Denies `ATTACH`, `PRAGMA` and all writes. For the SQL tool, `streams` is allowed only at `stats_routes` (its blob holds positions). The series and activity tools read `streams` at `stats` too; Rust drops positions and route bounds before it replies.
6. Runs the query through `vault-core/src/queries/` (the same code as the app), then closes the connection.

The server never changes a database, an archive file or `profiles.json`.

## Tools

Every tool except `list_profiles` and `get_app_logs` takes `profile_id` (the `id` from `list_profiles`). Results are JSON text in one text content block. Errors come back as tool errors (`isError: true`) with a plain message.

| Tool                   | Input                                                                                                                                                  | Output                                                                                                                                                                                                                                                                                                                                                             | Access level needed                      |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------- |
| `list_profiles`        | none                                                                                                                                                   | `[{ id, name, access }]`, `access` is `stats` or `stats_routes`, in creation order                                                                                                                                                                                                                                                                                 | Lists only profiles not `off`            |
| `list_activities`      | `profile_id`; optional `sport`, `year`, `from`, `to` (`YYYY-MM-DD`, local, both included). Filters use AND                                             | `ActivityRow[]`, newest first: `id, startTimeUtc, utcOffsetS, sport, subSport, distance, movingTime, elapsedTime, avgHeartRate, ascent`                                                                                                                                                                                                                            | `stats`                                  |
| `get_activity`         | `profile_id`, `activity_id`                                                                                                                            | `ActivityDetail`: summary, `deviceProduct`, `hasPositions` (a flag only) and `laps`. No coordinates at any level                                                                                                                                                                                                                                                   | `stats`                                  |
| `get_activity_series`  | `profile_id`, `activity_id`                                                                                                                            | `Series` thinned to at most 1,000 points: `sampleCount, time, distance, altitude, heartRate, speed, cadence, temperature`. `lat`, `lon` and `bounds` only at `stats_routes` (left out of the JSON otherwise)                                                                                                                                                       | `stats` (positions need `stats_routes`)  |
| `get_totals`           | `profile_id` and one of: `year`; `year` and `month` (1 to 12); `from` and `to` (`YYYY-MM-DD`). Mixing is refused                                       | `SportTotals[]` by sport key: `sport, count, distance, movingTime, ascent`. The same numbers as the app's totals page                                                                                                                                                                                                                                              | `stats`                                  |
| `get_sleep_summary`    | `profile_id`, `range` (`day1`, `days7`, `weeks4`, `year1`, `all` or `custom`), `end_date` (`YYYY-MM-DD`), `start_date` for `custom`                    | `SleepSummary`: nights, average total, deep, light, REM and awake seconds, one point per day, week or month; `night` for `day1` (`sleepStartUtc`, `sleepEndUtc`, `confirmation`, `retro`; Garmin's export has no sleep scores); `availableYears` with data, newest first. The same numbers as the app's Sleep page. No positions                                   | `stats`                                  |
| `get_training_fitness` | `profile_id`, optional `sport`, `range`, `end_date`, `start_date` for `custom`                                                                         | `TrainingFitnessSummary`: sports with values, the newest VO2 Max, fitness age, training status and weekly load inside the range (null when the range has none) with its optimal tunnel (`weeklyLoad`, `tunnelMin`, `tunnelMax`), with their history; `availableYears` with data, newest first. The same numbers as the app's Training & Fitness page. No positions | `stats`                                  |
| `run_sql`              | `profile_id`, `sql` (exactly one SQLite `SELECT`)                                                                                                      | `{ columns, rows, truncated }`. At most 500 rows; `truncated` is true when rows were cut. Values are `null`, numbers or strings; a non-finite real is the string `inf`, `-inf` or `NaN`                                                                                                                                                                            | `stats` (`streams` needs `stats_routes`) |
| `get_app_logs`         | optional `level` (`info`, `warn`, `error`), `target` (`app`, `profile`, `import`, `rebuild`, `watch`, `icloud`, `mcp`), `limit` (default 200, max 500) | `{ entries }`: chronological privacy-safe diagnostic entries (omits local file paths, GPS, profile names and watch serials)                                                                                                                                                                                                                                        | Always available (no profile data)       |

### `run_sql` rules

- Readable tables: `activities`, `laps`, `activity_efforts`, `monitoring_days`, `monitoring_hr_samples`, `monitoring_step_buckets`, `devices`, and the Garmin Connect JSON tables (ADR-017) `sleep_nights`, `abnormal_hr_events`, `vo2_max_records`, `max_met_metrics`, `training_history`, `hydration_logs`, `gear`, `imported_workouts`, `imported_training_plans`, `weekly_training_reports` (none hold positions, so `stats` reads them); `streams` only at `stats_routes`. `files`, `sqlite_*` tables, `pragma_*` tables and other table-valued functions (such as `json_each`) are not readable. The tool description lists the columns, because agents cannot read the schema.
- Exactly one statement. A trailing `;` or comment is fine; a second statement is refused.
- A progress handler stops the query after 2 seconds.
- No string or blob the query builds or returns may be larger than 1 MB (`SQLITE_LIMIT_LENGTH` = 1,000,000 bytes), so a call such as `randomblob(999999999)` fails at once. This limit is set on the SQL tool only: the series tool reads `streams.data`, which can be larger.
- **Binary columns are refused.** The only blob is the compressed sample data in `streams.data`. Hex of it is large and useless, so a query that returns it fails and names the column.
- `count(*)` over a `WITH` table or subquery works. Its body is checked read by read, and a CTE named after a real table follows that table's rule (so a CTE named `files` is refused). `sqlite_*` and `pragma_*` tables are refused in any letter case.
- Writes, `PRAGMA`, `ATTACH`, `VACUUM`, transactions and `load_extension` are refused.

## Error messages

| Message                                                                              | When                                                          |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| `profile not available`                                                              | The profile is `off`, does not exist, or the ID is malformed  |
| `Positions are not shared for this profile.`                                         | `run_sql` reads `streams` at `stats`                          |
| `This tool is read-only and refused the statement. ...`                              | `run_sql` sends a write, `PRAGMA`, `ATTACH` or a denied table |
| `The query took too long and was stopped (the limit is 2 seconds). ...`              | `run_sql` runs longer than 2 seconds                          |
| `Send exactly one SQL statement.` / `The SQL is empty. ...`                          | `run_sql` with two statements, or none                        |
| `Column "<name>" holds binary data, which this tool cannot return. ...`              | `run_sql` returns a blob column                               |
| `A value in the query is larger than 1 MB, which this tool does not allow. ...`      | `run_sql` builds or returns a string or blob over 1 MB        |
| `... Open Activity Vault and rebuild this profile's database.`                       | Schema version mismatch, on every tool for that profile       |
| `This profile has no database yet. Open Activity Vault and import activities first.` | A shared profile with no database file                        |
| `Give a year, a year and a month, or a from and a to date. Do not mix them.`         | `get_totals` with a wrong set of period fields                |

Other messages (a bad date, an unknown activity, a SQL syntax error) are the vault-core error text.

## Logs

The server writes to stderr only: one line per failed tool call with the tool name (`activity-vault --mcp: <tool> failed`), and one line if it cannot start. Arguments, SQL and messages are not logged.

## Privacy

Whatever a tool returns goes to the agent's model provider. This is the only way data leaves the Mac, and it is opt-in per profile. See [integrations: MCP clients](./integrations.md#mcp-clients).
