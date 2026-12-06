# ADR-010: UI-driven import and rebuild sessions, and restart through Tauri core

- **Date:** 2026-12-06
- **Status:** Accepted
- **Deciders:** Project owner

## Context

Rust owns every file and the database. The UI owns FIT decoding, because Garmin's SDK is JavaScript (ADR-003). So an import or a rebuild needs both sides for each file: Rust reads the bytes, the UI decodes them, Rust saves the result.

Limits that shape the design:

- The UI never sends a file path (`AGENTS.md` section 4). The folder or zip is chosen in a Rust dialog.
- Bulk data must not go through events. Bytes go through `ipc::Response`; progress goes through a `Channel`.
- Closing or switching the profile must stop its import. A profile must not open while its database is rebuilt.
- "Update and restart" must wait for running imports and rebuilds, and refuse new ones (spec `app-updates`).
- ADR-009 named `tauri-plugin-process` for the restart after an update.

## Decision

**Sessions in app state, keyed by an ID.**

- `start_import` does the slow work first, without a lock: the dialog, the zip extraction, and hashing every file. Then it stores an `ImportSession` inside the open profile and returns a plan with a session ID and the list of new files.
- The UI loops over the plan: `read_import_file`, decode, then `save_import_file` or `skip_import_file`, each with the session ID and a file index. `end_import` ends the session.
- Rebuild works the same way (`begin_rebuild` ... `commit_rebuild` or `abort_rebuild`, design D13).
- The open profile, its import and the rebuild sit behind one mutex. Closing the profile drops its import, which deletes the zip extraction folder. Opening a profile that is being rebuilt is refused.
- Duplicate files are found during hashing. Their bytes never reach the UI.
- Each import and rebuild holds a `Work` token from the `UpdateGuard`. "Update and restart" queues the update, so new tokens are refused. It downloads while work runs, waits until the last token drops, then installs.

**Restart through Tauri core.** After the install, the app calls `AppHandle::request_restart()`. `tauri-plugin-process` is not added: its `restart` command only calls the same method, and the UI does not need a restart command. This replaces the `tauri-plugin-process` part of ADR-009. The rest of ADR-009 stands.

## Consequences

### Positive

- Rust never decodes FIT, and the UI never sees a path.
- One lock keeps the profile, its import and the rebuild consistent. There is no state where an import writes to a closed profile.
- Each file is its own transaction. A cancelled or failed import keeps what it saved; running it again adds only the rest.
- One fewer plugin and no webview permission for restart.

### Negative

- A UI that starts an import and never calls `end_import` keeps the session (and its `Work` token) until the profile closes. "Update and restart" waits until then.
- A file can change between the scan and the read. `read_import_file` hashes the bytes again and refuses a changed file, so the user must start again.

### Neutral

- Session state lives in memory only. A crash loses the session; leftover `import-*` folders are deleted at the next launch.

## Alternatives Considered

| Option                                                  | Rejected because                                                                               |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| **Rust loop that asks the UI to decode through events** | Events must not carry bulk data, and Rust would wait on the webview with no clear cancel path. |
| **UI sends paths back to Rust**                         | Breaks the "no path from the UI" rule.                                                         |
| **One import command that takes all parsed files**      | Holds every file in memory and loses the per-file transaction and progress.                    |
| **Separate locks for profile, import and rebuild**      | Needs a lock order across three locks and allows an import on a profile that was just closed.  |
| **`tauri-plugin-process` for restart**                  | Adds a plugin and a permission for one call that Tauri core already has.                       |
| **Do nothing**                                          | Import, rebuild and the update guard cannot work without a shared session model.               |

## References

- [Research and approved stack](../research.md)
- [Design D2, D5, D12 and D13](../../openspec/changes/add-mvp-activity-vault/design.md)
- [ADR-003: decode FIT files in the UI](./003-garmin-fitsdk-over-fitparser.md)
- [ADR-009: GitHub Releases updater](./009-github-releases-updater.md)
- [How import works](../import.md) and [IPC commands](../api/ipc.md)
