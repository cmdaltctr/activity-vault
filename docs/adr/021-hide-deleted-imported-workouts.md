# ADR-021: Deleted imported workouts are hidden by key, not removed from the archive

- **Date:** 2026-12-12
- **Status:** Accepted
- **Deciders:** Project owner

## Context

A full Garmin Connect export can hold many saved workouts (`DI-Connect-Fitness/*_workout.json`, ADR-017). The **Workouts** page listed every one, so the owner needed a way to delete the ones they no longer use.

The rows in `imported_workouts` come from an archived JSON file. The archive is the source of truth and is never changed (AGENTS.md section 2). Every database can be rebuilt from it. If "delete" only removed rows from `activities.db`:

- a rebuild from the archive would write the rows again, and
- importing the same export again would also write them again (the file is a duplicate, but a newer export holds the same workouts).

Removing the workouts from the archived file would break the rule that originals are never changed.

## Decision

"Delete" records the workout keys in `profiles/<uuid>/hidden-imported-workouts.json` (`{ "version": 1, "workoutKeys": [...] }`), next to `training-calendar.json` and outside SQLite. `vault-core::hidden_workouts` owns the file:

- `hide_workouts` merges keys into the set and writes the file atomically (`.tmp`, `sync_all`, rename). Repeating a delete changes nothing. A corrupt file is reported (`json`) and never overwritten. A file from a newer app is refused (`invalid_input`).
- `queries::list_imported_workouts` takes the hidden set and leaves those keys out.

The Tauri command `hide_imported_workouts` and the list both run under the sessions lock, so two deletes never lose each other's keys. The rows stay in `imported_workouts`, and the archived file stays as it is.

The **Workouts** page shows the first five imported workouts, with a "Show" picker (5, 10, 20, 50 rows or All) and a "Show all" shortcut, a checkbox on each row, "Select all", "Delete selected" and a "Delete" button per row. Every delete asks for confirmation first.

## Consequences

### Positive

- Deleted workouts stay deleted after a rebuild or a second import, with no change to the archive.
- One small file, one rule. Nothing in the import or rebuild paths changes.

### Negative

- The rows stay in `imported_workouts`, so the MCP `run_sql` tool (at `stats` or higher) can still read them.
- There is no "restore" button yet. To bring a workout back, remove its key from the file by hand.
- Like `training-calendar.json`, the file is not part of iCloud sync (ADR-016), so each Mac keeps its own list.

### Neutral

- Workouts saved in the builder (`training-calendar.json`) are not affected. They have their own delete.

## Alternatives Considered

| Option                                           | Rejected because                                                                                      |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| **Delete rows from `imported_workouts` only**    | A rebuild or second import writes them again.                                                         |
| **Rewrite the archived `*_workout.json`**        | Breaks "never change the original"; changes the file's SHA-256 and the archive layout.                |
| **Hidden list in SQLite**                        | Lost on rebuild, because the database is rebuilt from the archive only.                               |
| **Make import and rebuild skip hidden keys too** | More plumbing through import and rebuild for little gain; the list filter covers what the owner sees. |
| **Do nothing**                                   | The list grows with every export and holds workouts the owner no longer uses.                         |

## References

- [Research and approved stack](../research.md)
- [ADR-017: Schema v3 and archived Garmin Connect JSON files](./017-schema-v3-garmin-connect-json-archive.md)
- [ADR-016: Default-enabled automatic iCloud sync](./016-default-enabled-auto-icloud-sync.md)
- [Spec: garmin-connect-json-import](../../openspec/specs/garmin-connect-json-import/spec.md)
