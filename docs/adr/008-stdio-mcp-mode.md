# ADR-008: Read-only MCP server in a stdio `--mcp` mode

- **Date:** 2026-12-05
- **Status:** Accepted
- **Deciders:** Project owner

## Context

The owner wants to ask an AI agent (Claude Code or Claude Desktop) about a profile's activities.
Activity data is private, and positions show where people live. Whatever an agent reads goes to its model provider.
Agents must never change data, and must work while the app window is closed.

## Decision

The app binary runs an MCP server over stdio when started with `--mcp`.

- `main()` checks `--mcp` before Tauri starts, then runs `rmcp` 3.12 on `tokio`. No window, no port. Logs go to stderr only, because stdout carries the protocol.
- Tools call the same `vault-core/src/queries/` as the GUI, so numbers match.
- **Access level per profile** in `profiles.json`: `off` (default), `stats` (no positions), `stats_routes`. It is read on every tool call.
- **A new connection for each tool call:**
  1. Open with `SQLITE_OPEN_READ_WRITE` and without `SQLITE_OPEN_CREATE`.
  2. Set `PRAGMA query_only = ON` and `PRAGMA busy_timeout = 5000`.
  3. Check `PRAGMA user_version` (before the authorizer, which denies `PRAGMA`).
  4. Install the allowlist authorizer (rusqlite `hooks`).
- **Why not a read-only open:** a reader of a WAL database must use the `-shm` file. When the app closed cleanly, `-shm` is gone, and a read-only connection cannot create it, so the open fails. A read-write open can create `-shm`; `query_only` and the authorizer then stop all writes.
- **Authorizer:** allows `SELECT`, reads of the allowed tables and plain SQL functions. For the SQL tool, allows `streams` only at `stats_routes`, else "Positions are not shared for this profile.". The series and activity tools may read `streams` at `stats`, because Rust drops positions before it replies. Denies everything else, including `ATTACH`, `PRAGMA` and writes.
- **SQL tool:** one statement, stopped by a progress handler after 2 seconds, at most 500 rows.
- **Series tool:** drops positions at `stats`, thins to at most 1,000 points.
- A `user_version` mismatch returns "Open Activity Vault and rebuild this profile's database".

## Consequences

### Positive

- Works with the app closed. One binary, one signature, no sidecar.
- Three layers stop writes: `query_only`, the authorizer, and no write tools.
- Positions are blocked at the table level, because they live only in `streams` (ADR-004).

### Negative

- Data an agent reads leaves the Mac. Mitigated by `off` as default, a privacy note in settings and a separate level for routes.
- The read-write open flag looks surprising. This ADR and code comments explain it.
- An MCP client starting the app from `/Applications` may hit Gatekeeper. Test on the installed build.

### Neutral

- The table allowlist is `activities`, `laps` and `devices`, plus `streams` at `stats_routes`. `files` is left out: source file names from a Garmin Connect export can hold account names (design D11, `AGENTS.md` section 7).

## Alternatives Considered

| Option                                     | Rejected because                                    |
| ------------------------------------------ | --------------------------------------------------- |
| **HTTP MCP server inside the running app** | Needs the window open, a port and authentication.   |
| **Plain `SQLITE_OPEN_READ_ONLY`**          | Fails on a WAL database when `-shm` does not exist. |

## References

- [Research and approved stack](../research.md), sections 1 and 3
- [Design D11](../../openspec/changes/add-mvp-activity-vault/design.md), spec `agent-access`
- [MCP API](../api/mcp.md), [ADR-002](./002-sqlite-over-turso.md), [ADR-004](./004-per-profile-database-and-hash-archive.md)
- SQLite WAL and read-only opens: https://sqlite.org/wal.html
- rusqlite `hooks`: https://docs.rs/rusqlite
