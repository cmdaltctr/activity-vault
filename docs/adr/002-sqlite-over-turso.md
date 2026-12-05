# ADR-002: SQLite through rusqlite, not Turso

- **Date:** 2026-12-05
- **Status:** Accepted
- **Deciders:** Project owner

## Context

Each profile needs a local database for parsed activities, laps, streams and the list of seen files.
The database is disposable: it can always be rebuilt from the archive of original files (ADR-004).
The app and the MCP mode (ADR-008) must read the same file at the same time.
`vault-core` must not depend on pre-release crates (`AGENTS.md` section 5).

## Decision

Use SQLite through `rusqlite` 0.43 with the features `bundled` and `hooks`.

- `bundled` compiles a known SQLite version into the app, so behaviour does not depend on the macOS copy.
- `hooks` gives the authorizer and the progress handler that MCP mode needs (ADR-008).
- WAL mode is set with `PRAGMA journal_mode = WAL` when the connection opens. It is not a Cargo feature.
- `PRAGMA user_version` holds the schema version. There are no migrations: a version mismatch means "rebuild from the archive" (design D3, D13).
- The GUI holds one connection for the open profile (`Mutex<Option<Connection>>`). Database work runs in `spawn_blocking`.

## Consequences

### Positive

- Stable, well-known, one file per profile, no server.
- WAL lets MCP reads run while the app imports.
- The authorizer and progress handler give a strong read-only boundary for agents.

### Negative

- Synchronous API, so every call must go through `spawn_blocking`.
- No built-in sync between Macs. Sync is out of scope.

### Neutral

- A schema change needs a rebuild, not a migration. Rebuild is staged, so a failed rebuild keeps the old database.

## Alternatives Considered

| Option           | Rejected because                                                                                                                                    |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Turso (Rust)** | Pre-1.0 at research time. `vault-core` must not depend on pre-release crates. Its sync features are not needed (sync between Macs is out of scope). |

## References

- [Research and approved stack](../research.md), section 1 (Database row)
- [Design D3, D11 and D13](../../openspec/changes/add-mvp-activity-vault/design.md)
- [ADR-004](./004-per-profile-database-and-hash-archive.md), [ADR-008](./008-stdio-mcp-mode.md)
- SQLite WAL: https://sqlite.org/wal.html
- rusqlite: https://docs.rs/rusqlite
