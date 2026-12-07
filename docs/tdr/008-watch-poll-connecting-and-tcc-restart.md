# TDR-008: Watch poll Connecting state and macOS TCC restart fallback

- **Date:** 2026-12-06
- **Status:** Accepted
- **Deciders:** Project owner
- **Tags:** watch, macos, tcc, polling, ui

## Context

After relaunching a newly built Activity Vault `.app` with a Garmin watch connected, Settings > Watch backups briefly showed `"Not plugged in"` before flipping to `"Connected"`. After granting "Removable Volumes" permission in macOS System Settings, macOS usually grants access on the next 3-second poll without restarting, though an earlier denial can stay cached in the running process.

### Root cause

1. `useWatchPoll` initialised with `{ watches: [], problem: null }`, so Settings showed `"Not plugged in"` while the first USB FAT scan (`detect_watches`) hashed 72 to 197 `.FIT` files over USB.
2. Under ad-hoc code signing (`signingIdentity: "-"`), macOS resets "Removable Volumes" approval whenever the `.app` binary changes. If macOS already cached `PermissionDenied` for the running process, toggling permission on in System Settings may need an app restart before reads succeed.

## Decision

1. Expose `isChecking` from `useWatchPoll` (`INITIAL = { watches: [], problem: null, isChecking: true }`) and show `"Connecting..."` with a spinner badge in `WatchBackupCard` until the first poll answers.
2. Add a **Grant access** button (Tauri command `open_watch_access_settings`) that opens macOS System Settings at `Privacy & Security > Files & Folders`, shows `"Waiting for macOS access..."`, and after 15 seconds offers a one-click **Restart app** button (`restart_app`, calling `AppHandle::request_restart()` only when `UpdateGuard::is_idle()` is true).

## Consequences

### Positive

- Freshly opened profiles show `"Connecting..."` instead of falsely saying `"Not plugged in"`.
- Re-enabling watch access takes one click to System Settings and falls back to an explicit, safe app restart only if needed.

### Negative

- Opening `System Settings` relies on macOS URL scheme `x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders`.

### Neutral

- Normally no restart is required once access is granted; the 3-second poll clears the notice on its own.

## Alternatives Considered

| Option                              | Rejected because                                                              |
| ----------------------------------- | ----------------------------------------------------------------------------- |
| **Always force app restart on fix** | Unnecessary restarts disrupt open views when macOS grants access dynamically. |
| **Keep initial state unmounted**    | Confuses users into thinking a plugged-in watch was not detected.             |

## How to recognise and handle this again

1. Symptom: Watch shows `"Connecting..."` for more than a few seconds, or `"Removable Volumes"` banner stays up after toggling System Settings.
2. Check System Settings > Privacy & Security > Files & Folders > Activity Vault > Removable Volumes.
3. Click **Restart app** if System Settings is already enabled and the 15-second timer appears.

## Revisit triggers

- Signing Activity Vault with a persistent Apple Developer ID certificate, or a macOS update changing `Privacy_FilesAndFolders` deep links.

## References

- [ADR-007](../adr/007-ad-hoc-code-signing.md)
- `src/features/watch/hooks/use-watch-poll.ts`
- `src/features/watch/components/WatchAccessCard.tsx`
- `src-tauri/src/commands/watch.rs`, `src-tauri/src/commands/updates.rs`
