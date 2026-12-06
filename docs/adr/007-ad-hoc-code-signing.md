# ADR-007: Ad-hoc macOS code signing

- **Date:** 2026-12-05
- **Status:** Accepted
- **Deciders:** Project owner

## Context

The app runs on two Apple Silicon Macs in one household. It is not sold or shared widely.
Apple Silicon refuses to run code with no signature at all.
The project rule is "free": no paid account (`AGENTS.md` section 2).

## Decision

Sign the app with an ad-hoc code signature: `signingIdentity: "-"` in `tauri.conf.json`.

- No key and no secret. CI and `scripts/release-local.sh` both build this way.
- First install on each Mac: open the app, then System Settings > Privacy & Security > **Open Anyway**. Once per Mac.
- Updates use the Tauri updater (ADR-009). The updater signing key is a different thing. Never mix the two (`AGENTS.md` section 12).

## Consequences

### Positive

- Free, and no Apple account or certificate to manage.
- No signing secret in CI for the code signature.

### Negative

- Each Mac needs one "Open Anyway" step at first install.
- The signature changes with every build. macOS may ask again, or silently deny, "Removable Volumes" access after an update. The app handles `PermissionDenied` with a clear message (design D5).
- Future macOS versions may block ad-hoc apps. There was one unconfirmed report on macOS 26.5. Test on the second Mac early (task 3.5).
- Updates should not need a new "Open Anyway", because the updater does not set the quarantine flag. UNVERIFIED until the second release (task 12.5).

### Neutral

- The app is not notarised. That only matters if it is shared outside the household.

## Alternatives Considered

| Option                                  | Rejected because                                                                             |
| --------------------------------------- | -------------------------------------------------------------------------------------------- |
| **Apple Developer ID and notarisation** | Costs $99 a year. Not needed unless macOS starts blocking ad-hoc apps. This is the fallback. |
| **Build from source on each Mac**       | Works, but needs the toolchain on both Macs and gives no auto-update. Kept as a fallback.    |
| **No signature**                        | Apple Silicon does not run unsigned code.                                                    |

## References

- [Research and approved stack](../research.md), section 4
- [Design D5, D12 and Risks](../../openspec/changes/add-mvp-activity-vault/design.md)
- [ADR-009](./009-github-releases-updater.md)
- Tauri macOS signing: https://tauri.app/distribute/sign/macos/
- Apple, open an app from an unknown developer: https://support.apple.com/guide/mac-help/open-a-mac-app-from-an-unknown-developer-mh40616/mac
