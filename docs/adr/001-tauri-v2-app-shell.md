# ADR-001: Tauri v2 as the app shell

- **Date:** 2026-12-05
- **Status:** Accepted
- **Deciders:** Project owner

## Context

Activity Vault is a personal macOS app for two Apple Silicon Macs.
It must keep original `.FIT` files safe, use the Astryx design system (React 19 only), and stay small and simple.
Disk and database writes must happen in one controlled place, so a UI bug cannot damage the archive.

## Decision

Use Tauri 2.13 with React 19, TypeScript and Vite in the webview.

- Rust owns all disk and SQLite access. The UI has no `fs`, `shell` or `http` plugin.
- Plugins: `dialog` (folder and zip picker, called from Rust), `updater` and `process`.
- A Cargo workspace with two crates: `crates/vault-core` (no `tauri`, no `rmcp`) and `src-tauri` (thin commands, `--mcp` mode, app state).
- The UI never sends a file path. Bytes reach the UI through `ipc::Response`. Progress uses `ipc::Channel`.
- IPC types are generated from Rust with `ts-rs` into `src/ipc/bindings/`.

## Consequences

### Positive

- Small app (about 10 MB) that uses the system webview.
- Astryx, MapLibre and uPlot work unchanged in the webview.
- `cargo test -p vault-core` runs without a webview, and the compiler stops UI code leaking into core.
- One binary also serves MCP mode (ADR-008).

### Negative

- Two languages (Rust and TypeScript) to maintain.
- FIT decoding runs in the UI (ADR-003), so import and rebuild cross the IPC boundary.

### Neutral

- `tauri-specta` is not used because it is still a release candidate. `ts-rs` covers the need.

## Alternatives Considered

| Option       | Rejected because                                      |
| ------------ | ----------------------------------------------------- |
| **Electron** | About 100 MB per app.                                 |
| **SwiftUI**  | Cannot use Astryx, which is the chosen design system. |

## References

- [Research and approved stack](../research.md), sections 1 and 3
- [Design D1](../../openspec/changes/add-mvp-activity-vault/design.md)
- `AGENTS.md` sections 3 and 4
- Tauri macOS distribution: https://tauri.app/distribute/sign/macos/
