# TDR-001: `cp -p` from the FAT watch volume prints harmless `chflags` warnings

- **Date:** 2026-12-05
- **Status:** Accepted
- **Deciders:** Project owner
- **Tags:** watch, macos, backup, import

## Context

The manual backups of the Fenix 3 HR and Fenix 5S (2026-12-05) used `cp -p` from `/Volumes/GARMIN`.
The watch volume is FAT. `cp -p` printed `chflags` warnings and exited with a non-zero status.
The copied files were complete: the Fenix 5S backup (419 files) matched the watch when checked.
One other effect was seen: just after mounting, the Fenix 5S rewrote `EDM/HASH.BIN` during the first copy. A second copy matched. Activity files did not change.

### Root cause

`-p` asks `cp` to keep file flags. FAT has no BSD file flags, so the `chflags` call fails for each file.
`cp` reports the failure and returns non-zero, but the file data is already copied.

## Decision

- Do not use the exit status of `cp -p` alone to judge a watch copy.
- Verify every manual copy by content: `cmp` per file, or `shasum -a 256` into `SHA256SUMS` and `shasum -c`.
- The app copies bytes itself (read, hash, write `.tmp`, fsync, re-hash, rename; design D2). It never preserves or sets file flags, and never calls `cp`.
- Watch files are opened for reading only.

## Consequences

### Positive

- Copies are judged by content, which is what matters.
- The app does not depend on file-system metadata from the watch.

### Negative

- Manual backups need one extra verify step.

### Neutral

- File dates and flags from the watch are not kept in the archive. The FIT file holds its own times.

## Alternatives Considered

| Option                            | Rejected because                                                                             |
| --------------------------------- | -------------------------------------------------------------------------------------------- |
| **Trust the `cp -p` exit status** | It fails on every FAT copy, so it says nothing useful.                                       |
| **Plain `cp` without `-p`**       | Avoids the warning, but still needs a content check, and loses file dates in manual backups. |
| **Preserve flags in the app**     | FAT has no flags to preserve. Not needed.                                                    |

## How to recognise and handle this again

1. Symptom: `cp -p` from `/Volumes/GARMIN` prints `chflags` errors and exits non-zero.
2. Diagnose: run `shasum -a 256` on the source and the copy, or `cmp <source> <copy>`. Equal hashes mean the copy is good.
3. If a system file such as `EDM/HASH.BIN` differs just after mounting, wait and copy it again. Activity files must always match.

## Revisit triggers

- A watch with a different volume format (for example exFAT) or an MTP-only watch.
- Change 2 (`add-watch-backup-and-transfer`) adds full watch backup in the app.

## References

- [Research](../research.md), section 2 (Fenix 5S real-data test)
- `AGENTS.md` section 11
- [Design D2](../../openspec/changes/add-mvp-activity-vault/design.md)
- [Integrations: watch USB layout](../api/integrations.md#garmin-watch-usb-mass-storage)
