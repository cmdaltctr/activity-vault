# IPC commands (React UI to Rust)

Every Tauri command the UI can call. Update this file in the same PR as the command (`AGENTS.md` section 6).

## Status

Profile commands (task 4.5) and query commands (task 6.5) exist. Import, rebuild, watch and update commands arrive later in PR 2 (`feat/add-mvp-activity-vault`).
Do not list a command here until its code exists.

## Rules

- Only `src/ipc/` imports `@tauri-apps/*`. Features call the typed wrappers in `src/ipc/`.
- Types are generated from Rust with `ts-rs` into `src/ipc/bindings/` (`npm run gen:types`). `npm run check` fails if they are out of date.
- Tauri reads camelCase JS keys into snake_case Rust arguments: the UI sends `unitId`, Rust receives `unit_id`. The wrappers' Vitest tests check each name.
- Profile IDs cross the boundary as text. Rust parses them; a bad ID fails with `invalid_input` ("This profile ID is not valid."). Activity IDs are numbers.
- Custom app commands need no capability entry: `build.rs` sets no `AppManifest::commands` list, so Tauri allows every registered command (tauri.app/security/capabilities). `src-tauri/capabilities/default.json` keeps an empty permission list.
- The UI never sends a file path. Folder and zip choice happens in a Rust command that calls `tauri-plugin-dialog`.
- Bulk bytes (for example an archived `.FIT` file) come back through `tauri::ipc::Response`, not JSON and not events.
- Progress uses a `tauri::ipc::Channel` argument, not events.
- Commands are thin: parse input, call `vault-core`, map the error.
- Database and file work runs in `spawn_blocking`. No lock is held across `.await`.
- Once an update is queued, commands that start an import or rebuild refuse with "An update is being installed" (design D12). Its `kind` is set in task 11.1.

## Error shape

Every command that fails returns one object:

```ts
type ErrorPayload = {
  kind: string; // stable machine value, for example "not_found"
  message: string; // plain English, safe to show; never holds paths, positions, names or serials
};
```

- `vault-core` errors use `thiserror`; `Error::kind()` gives the code. `src-tauri/src/error.rs` (`CommandError`) serialises every failure as `ErrorPayload`.
- `invokeTyped` in `src/ipc/invoke.ts` turns each rejection into an `IpcError` (an `Error` with `kind`). The UI branches on `kind`, never on `message`.

| `kind`                 | When                                                                                                                                                                                                          |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `invalid_input`        | Input breaks a rule (name, colour, ID, date, `maxPoints`), or a query runs with no open profile ("Open a profile first.")                                                                                     |
| `not_found`            | The profile, watch owner or activity does not exist                                                                                                                                                           |
| `schema_mismatch`      | The profile database is from another app version. The UI offers "Rebuild database"                                                                                                                            |
| `watch_owned`          | The watch belongs to another profile. Call `owner_of` for the owner, then `move_watch` with `confirm: true` after the user agrees                                                                             |
| `io`, `sqlite`, `json` | A file, database or stored-data failure                                                                                                                                                                       |
| `internal`             | A failure inside the app: a background task that panicked, a poisoned lock, or a rejection that is not an `ErrorPayload` (for example, Tauri refused the arguments). The message is fixed and holds no detail |

`volume_access_denied`, `profile_not_available`, `positions_not_shared` and `home_not_set` exist in vault-core. No command here returns them yet.

## Commands

| Command                | Input                                              | Output                         | Errors (`kind`)                                                       | Called by (feature)         |
| ---------------------- | -------------------------------------------------- | ------------------------------ | --------------------------------------------------------------------- | --------------------------- |
| `list_profiles`        | none                                               | `Profile[]` (creation order)   | `io`, `json`                                                          | profiles (picker)           |
| `create_profile`       | `name: string`, `colour: string`                   | `Profile`                      | `invalid_input`, `io`, `json`                                         | profiles (create dialog)    |
| `rename_profile`       | `id: string`, `name: string`, `colour: string`     | `Profile`                      | `invalid_input`, `not_found`, `io`, `json`                            | profiles (rename dialog)    |
| `set_agent_access`     | `id: string`, `level: AgentAccess`                 | `Profile`                      | `invalid_input`, `not_found`, `io`, `json`                            | settings (agent access)     |
| `open_profile`         | `id: string`                                       | `Profile`                      | `invalid_input`, `not_found`, `schema_mismatch`, `sqlite`, `internal` | profiles (picker)           |
| `close_profile`        | none                                               | `null`                         | `internal`                                                            | app (switch profile)        |
| `delete_profile`       | `id: string`                                       | `null`                         | `invalid_input`, `not_found`, `io`, `json`, `internal`                | profiles (delete dialog)    |
| `link_watch`           | `id: string`, `unitId: number`, `model: string`    | `Profile`                      | `invalid_input`, `not_found`, `watch_owned`, `io`                     | import (watch import)       |
| `move_watch`           | `unitId: number`, `to: string`, `confirm: boolean` | `Profile`                      | `invalid_input`, `not_found`, `watch_owned`, `io`                     | import (watch-move warning) |
| `owner_of`             | `unitId: number`                                   | `string \| null` (profile ID)  | `io`, `json`                                                          | import, app (watch banner)  |
| `list_activities`      | `filter: ActivityFilter`                           | `ActivityRow[]` (newest first) | `invalid_input`, `sqlite`                                             | activities (list)           |
| `list_sports`          | none                                               | `string[]`                     | `invalid_input`, `sqlite`                                             | activities (filter)         |
| `list_years`           | none                                               | `number[]`                     | `invalid_input`, `sqlite`                                             | activities (filter), totals |
| `get_activity`         | `id: number`                                       | `ActivityDetail`               | `invalid_input`, `not_found`, `sqlite`                                | activity (summary, laps)    |
| `get_activity_series`  | `id: number`, `options: SeriesOptions`             | `Series` (JSON)                | `invalid_input`, `not_found`, `io`, `json`, `sqlite`                  | activity (map, charts)      |
| `get_totals`           | `period: TotalsPeriod`                             | `SportTotals[]`                | `invalid_input`, `sqlite`                                             | totals                      |
| `get_monthly_distance` | `year: number`                                     | `SportMonthlyDistance[]`       | `invalid_input`, `sqlite`                                             | totals (monthly chart)      |

Wrappers: `src/ipc/profiles.ts` and `src/ipc/queries.ts` (one function per command, camelCase name). Every query command fails with `invalid_input` ("Open a profile first.") when no profile is open.

Notes:

- **One open profile.** The app holds one database connection, for the open profile. `open_profile` closes any other open profile first, also when the new one fails to open (for example with `schema_mismatch`).
- **Delete.** `delete_profile` closes the connection first when the profile is open, then moves the folder to the Bin (design D6). If the move fails, `profiles.json` is unchanged, but the profile stays closed: the UI returns to the picker either way.
- **Series size.** `get_activity_series` returns JSON, not `ipc::Response`. A 10,000-sample activity with positions is about 1 MB of JSON (9 columns of 10,000 numbers). Task 8.6 measures the page load against the 1-second target; switch to `ipc::Response` only if that measurement fails. Pass `maxPoints` to send fewer points.
- **Watch owner.** `watch_owned` carries no name. The UI calls `owner_of` and looks the name up in `list_profiles`.

Add one row per command. In "Input" and "Output", name the generated binding type from `src/ipc/bindings/`.
Mark commands that use `ipc::Response` or a `Channel` in the "Output" column.
