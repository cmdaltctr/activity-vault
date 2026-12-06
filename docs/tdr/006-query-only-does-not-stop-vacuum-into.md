# TDR-006: `query_only` does not stop `VACUUM INTO`

- **Date:** 2026-12-06
- **Status:** Accepted
- **Deciders:** Project owner
- **Tags:** sqlite, mcp, privacy

## Context

MCP connections are opened read-write without create, then set `PRAGMA query_only = ON` (design D11, ADR-008). The SQL tool lets an agent run one statement of its own. Task 10.2 tested which statements `query_only` alone stops.

### Root cause

These are SQLite 3 behaviours (rusqlite 0.43, `bundled`), checked in `crates/vault-core/src/db/authorizer_tests.rs`:

1. `VACUUM INTO '<file>'` on a `query_only` connection returns a read-only error, but the copy file is still written. An agent could copy the whole database, positions included, to any path the app can write.
2. `PRAGMA query_only = OFF` is accepted on a `query_only` connection. Any later statement on that connection could then write.
3. A write is stopped by the authorizer when the statement is prepared, so the error text is "not authorized", not "readonly".

## Decision

- Every agent connection installs the allowlist authorizer (`db::open_agent`) after the `user_version` check. It refuses `VACUUM` (both forms), `PRAGMA`, `ATTACH` and every write, so `query_only` is never the only guard.
- Tests check that `VACUUM INTO` creates no file and that `PRAGMA query_only = OFF` is refused.
- The SQL tool reports a refused write as "This tool is read-only and refused the statement".

## Consequences

### Positive

- Three layers stop writes: `query_only`, the authorizer, and no write tools.

### Negative

- The authorizer is security-critical code. Each change needs its tests and a mutation check.

### Neutral

- The GUI connection has no authorizer. It never runs SQL from outside the app.

## Alternatives Considered

| Option                                       | Rejected because                                                         |
| -------------------------------------------- | ------------------------------------------------------------------------ |
| **Rely on `query_only` alone**               | `VACUUM INTO` still writes a copy, and `query_only` can be switched off. |
| **Read-only open (`SQLITE_OPEN_READ_ONLY`)** | Fails on a WAL database when the `-shm` file is missing (ADR-008).       |

## How to recognise and handle this again

1. Symptom: a file appears after an agent query, or a write succeeds after a `PRAGMA`.
2. Check that the connection came from `db::open_agent`, and that the authorizer test suite passes.

## Revisit triggers

- A new SQLite statement type, or an upgrade of the bundled SQLite.

## References

- [ADR-008](../adr/008-stdio-mcp-mode.md), design D11, `docs/api/mcp.md`, `crates/vault-core/src/db/authorizer.rs`
