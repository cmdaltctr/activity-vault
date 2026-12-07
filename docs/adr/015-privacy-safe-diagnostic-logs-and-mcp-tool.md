# ADR-015: Privacy-safe diagnostic logs in Settings and MCP

- **Date:** 2026-12-07
- **Status:** Accepted
- **Deciders:** Project owner

## Context

When a profile database hits a schema mismatch, a watch import fails, or a backup/rebuild stops with an error, both the user and an MCP-connected diagnostic agent need recent operational history without digging into macOS Console logs. At the same time, Activity Vault enforces strict local privacy (`AGENTS.md` sections 5 and 7): logs must never record GPS positions, filesystem paths, profile names, or watch serial numbers.

## Decision

1. Write structured JSONL diagnostic records (`timestampUtc`, `level`, `target`, `message`, optional compact `fields` JSON) to `<data>/activity-vault.log` via `vault_core::logging` (`VaultPaths::log_file()`).
2. Cap log growth automatically: when `activity-vault.log` reaches 512 KB, trim to the newest 400 lines before appending. Never fail or panic an app operation if logging cannot write.
3. Expose `get_app_logs` and `clear_app_logs` Tauri commands to a dedicated **Logs** tab in Settings (level filters `All | Warning | Error`, `Import & watch only` toggle, live 2-second polling with `Pause`/`Resume`, `Refresh`, `Copy visible records`, `Copy log path`, and `Clear`).
4. Expose read-only `get_app_logs` through the `--mcp` server (`AgentVault::app_logs`), deliberately omitting `logPath` from the MCP payload so local `/Users/<name>/...` home paths are never sent to an AI client.

## Consequences

### Positive

- Users and MCP agents can diagnose app startup, profile open/schema mismatch, rebuild, watch snapshot, and MCP errors directly.
- Bounded file size prevents unbounded disk growth.
- Keeping `logPath` out of `AgentLogsResponse` preserves home-path privacy for MCP clients.

### Negative

- Trimming at 512 KB discards older entries; this is acceptable because the log is for recent troubleshooting, not historical auditing.

## Alternatives Considered

| Option                              | Rejected because                                                      |
| ----------------------------------- | --------------------------------------------------------------------- |
| Rely on stderr / macOS Console only | Hard for users to inspect in-app and unreachable from MCP diagnostics |
| Store logs inside SQLite            | Mixes transient diagnostic noise into archive-rebuildable databases   |
| Expose full log file path over MCP  | Leaks the owner's macOS username in the home directory path           |

## References

- [ADR-008](./008-stdio-mcp-mode.md)
- [IPC API](../api/ipc.md)
- [MCP API](../api/mcp.md)
- [`logging.rs`](../../crates/vault-core/src/logging.rs)
- [`LogsSection.tsx`](../../src/features/settings/components/LogsSection.tsx)
