# TDR-014: Wait for LaunchServices teardown and retry macOS relaunch after update

- **Date:** 2026-12-08
- **Status:** Accepted
- **Deciders:** Project owner
- **Supersedes:** TDR-012
- **Tags:** tauri, macos, updater, dock, restart, launchservices

## Context

Updating from `0.2.1` to `0.3.0` on macOS installed `0.3.0` cleanly into `/Applications/Activity Vault.app` and avoided a duplicate Dock icon (TDR-012), but the app closed and did not reopen automatically. The user had to reopen Activity Vault manually from the Dock.

### Root cause

1. **LaunchServices teardown race:** TDR-012's helper polled only `kill -0 "$pid"` and immediately ran `exec /usr/bin/open "$bundle"` (without `-n`) once the Unix PID vanished. Reproducing the sequence with a `WKWebView` bundle confirmed that `lsappinfo` still lists the exiting app's ASN right after `kill -0` returns non-zero. Calling `/usr/bin/open "$bundle"` during that window can hit the dying LaunchServices registration or a stale APFS `RENAME_SWAP` bundle cache entry, return without launching the new version, and exit with `stderr` discarded.
2. **Post-install executable lookup:** `relaunch(&app)` called `std::env::current_exe()` after `update.install(bytes)` had already swapped the `.app` bundle on disk, instead of reusing the executable path already read before the swap.

## Decision

Update `src-tauri/src/restart.rs` and `src-tauri/src/commands/updates.rs`:

1. Pass `Some(&exe)` (captured before `update.install(bytes)`) into `crate::restart::relaunch_from_exe(&app, Some(&exe))`.
2. Pass `app.config().identifier` (`dev.activityvault.desktop`) as `$3` alongside `$pid` and `$bundle` to the detached `/bin/sh` helper.
3. In the helper script:
   - Wait until `kill -0 "$pid"` returns non-zero (up to 10 s).
   - Wait until `/usr/bin/lsappinfo find "pid=$pid"` returns empty (up to 3 s) so LaunchServices has finished deregistering the exiting app.
   - Refresh the swapped bundle's LaunchServices record with `lsregister -f "$bundle"` (~13 ms) and pause `0.3 s`.
   - Call `/usr/bin/open "$bundle"` (still without `-n` or `-g`, preserving the single pinned Dock icon), poll `/usr/bin/lsappinfo find "bundleid=$bundle_id"` for up to 1.5 s (which ignores headless `--mcp` processes), and retry up to 4 times with `lsregister -f` between attempts if the new GUI instance has not registered yet.

## Consequences

### Positive

- Survives both LaunchServices ASN teardown latency and stale APFS `RENAME_SWAP` bundle registrations without creating a duplicate Dock icon.
- Calling `/usr/bin/open "$bundle"` without `-n` is idempotent, so a retry focuses an already-launching instance instead of opening a second copy.
- Headless `activity-vault --mcp` processes never register an ASN under `bundleid`, so they do not false-positive the launch verification check.

### Negative

- Adds roughly 300 to 400 ms before the relaunched window appears.
- Relies on macOS system tools (`/usr/bin/lsappinfo`, `lsregister`); both are checked with `[ -x ... ]` so the helper degrades gracefully if Apple moves them in a future macOS release.

### Neutral

- Because an update runs the **currently installed** version's relaunch helper, this fix takes effect on the update _after_ installing the release that carries it (for example updating from `0.3.1` to `0.3.2` and onwards).

## Alternatives Considered

| Option                                      | Rejected because                                                                                     |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| **Add `-n` back to `/usr/bin/open`**        | Reintroduces the duplicate pinned macOS Dock icon documented in TDR-012.                             |
| **Fixed `sleep 2` with single `open`**      | Still has no retry or LaunchServices refresh if teardown or bundle swap takes longer on a busy Mac.  |
| **Check `pgrep` for relaunch verification** | Matches running `activity-vault --mcp` helper processes, causing false positives that skip retrying. |

## How to recognise and handle this again

1. **Symptom:** After **Update and restart**, the app closes, `/Applications/Activity Vault.app` has the new version, and the app does not reopen.
2. **Diagnose:** Check `~/Library/Application Support/dev.activityvault.desktop/activity-vault.log` timestamps and run `/usr/bin/lsappinfo find bundleid=dev.activityvault.desktop` plus `lsregister -f "/Applications/Activity Vault.app"` manually.
3. **Fix:** Verify `src-tauri/src/restart.rs` still waits for `lsappinfo find pid=$pid`, refreshes with `lsregister -f`, and retries `/usr/bin/open "$bundle"` until `bundleid` registers.

## Revisit triggers

- Upgrading Tauri to a release where `AppHandle::request_restart()` waits for process and LaunchServices exit before relaunching without `-n`.
- A future macOS release removing `/usr/bin/lsappinfo` or `lsregister`.

## References

- [TDR-012](./012-macos-relaunch-without-duplicate-dock-icon.md) (superseded)
- [ADR-010](../adr/010-ui-driven-import-and-rebuild-sessions.md)
- [`restart.rs`](../../src-tauri/src/restart.rs)
- [`updates.rs`](../../src-tauri/src/commands/updates.rs)
