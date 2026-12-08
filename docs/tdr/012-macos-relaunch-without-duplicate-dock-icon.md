# TDR-012: macOS relaunch without a duplicate Dock icon

- **Date:** 2026-12-07
- **Status:** Superseded by [TDR-014](./014-macos-relaunch-wait-launchservices-and-retry.md)
- **Deciders:** Project owner
- **Tags:** tauri, macos, updater, dock, restart

## Context

After running **Update and restart** on macOS, the updated Activity Vault app opened as a second icon beside the pinned Activity Vault icon in the macOS Dock instead of reusing the pinned icon.

Inspecting `com.apple.dock` (`persistent-apps`) showed two tiles both pointing to `file:///Applications/Activity%20Vault.app/` with bundle ID `dev.activityvault.desktop`: the older pinned tile (`file-type: 41`) and a second tile (`file-type: 1`) created for the newly relaunched process.

### Root cause

Tauri 2.13's `AppHandle::request_restart()` calls `restart_macos_app` (`tauri-2.13.0/src/process.rs`), which runs `/usr/bin/open -n -g <bundle_root>` **before** the current process exits.

1. `-n` tells LaunchServices to open a new concurrent instance while the old process is still running and still owns the pinned Dock tile.
2. `tauri-plugin-updater` replaces `/Applications/Activity Vault.app` with a new directory inode, so macOS Dock binds the new concurrent instance to a separate Dock tile instead of reusing the pinned one.

## Decision

Add `src-tauri/src/restart.rs` and call `crate::restart::relaunch(&app)` from both `install_update` and `restart_app` in `src-tauri/src/commands/updates.rs`:

1. On macOS, when `current_exe()` sits inside `<bundle>.app/Contents/MacOS/<binary>`, spawn a detached `/bin/sh` helper in its own process group (`process_group(0)` with null stdio).
2. The helper receives the current PID and bundle path as positional arguments (`$1`, `$2`), polls `kill -0 "$pid"` for up to 10 seconds until the current process exits, and then runs `exec /usr/bin/open "$bundle"` (without `-n` or `-g`).
3. Immediately after spawning the helper, call `app.exit(0)` so the old process releases its Dock tile before the updated bundle opens.
4. Outside a `.app` bundle (such as `tauri dev`) or if spawning the helper fails, fall back to `app.request_restart()`.

## Consequences

### Positive

- Updating or restarting from `/Applications/Activity Vault.app` reuses the existing pinned Dock icon instead of spawning a second one.
- Uses safe Rust only (`CommandExt::process_group` requires no `unsafe`, respecting workspace `unsafe_code = "forbid"`).
- Needs no new crate dependency and brings the relaunched app cleanly to the foreground.

### Negative

- Adds a 100 ms poll step while waiting for the exiting process to disappear (typically 100 to 200 ms total).

### Neutral

- Any duplicate Dock icon already pinned from an earlier update must be removed once by right-clicking the inactive icon and choosing **Options > Remove from Dock**.

## Alternatives Considered

| Option                                | Rejected because                                                                                 |
| ------------------------------------- | ------------------------------------------------------------------------------------------------ |
| **Keep `AppHandle::request_restart`** | Always passes `-n -g` before process exit in Tauri 2.13, causing duplicate Dock icons on update. |
| **Use `tauri-plugin-process`**        | Calls the same `tauri::process::restart` implementation underneath and adds an extra plugin.     |
| **Restart via `NSWorkspace` FFI**     | Requires Objective-C FFI bindings or `unsafe` code, which workspace lints forbid.                |

## How to recognise and handle this again

1. Two Activity Vault icons appear side by side in the macOS Dock after an update or restart.
2. Inspect `defaults export com.apple.dock -` for duplicate `dev.activityvault.desktop` tiles and verify `src-tauri/src/restart.rs` is still called by `updates.rs`.
3. Remove any existing extra tile via right-click, **Options > Remove from Dock**.

## Revisit triggers

- Upgrading Tauri to a release where `AppHandle::request_restart()` waits for process exit before calling `open` without `-n`.

## References

- [ADR-010](../adr/010-ui-driven-import-and-rebuild-sessions.md), [TDR-008](./008-watch-poll-connecting-and-tcc-restart.md), `src-tauri/src/restart.rs`, `src-tauri/src/commands/updates.rs`
