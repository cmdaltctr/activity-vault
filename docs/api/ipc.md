# IPC commands (React UI to Rust)

Every Tauri command the UI can call. Update this file in the same PR as the command (`AGENTS.md` section 6).

## Status

**No commands exist yet.** The first commands arrive in PR 2 (`feat/add-mvp-activity-vault`, task groups 4 to 11).
Do not list a command here until its code exists.

## Rules

- Only `src/ipc/` imports `@tauri-apps/*`. Features call the typed wrappers in `src/ipc/`.
- Types are generated from Rust with `ts-rs` into `src/ipc/bindings/` (`npm run gen:types`). `npm run check` fails if they are out of date.
- The UI never sends a file path. Folder and zip choice happens in a Rust command that calls `tauri-plugin-dialog`.
- Bulk bytes (for example an archived `.FIT` file) come back through `tauri::ipc::Response`, not JSON and not events.
- Progress uses a `tauri::ipc::Channel` argument, not events.
- Commands are thin: parse input, call `vault-core`, map the error.
- Database and file work runs in `spawn_blocking`. No lock is held across `.await`.
- Once an update is queued, commands that start an import or rebuild refuse with "An update is being installed" (design D12). Its `kind` is set in task 11.1.

## Error shape

Every command that fails returns one object:

```ts
type IpcError = {
  kind: string; // stable machine value, for example "not_found" (final list set in PR 2)
  message: string; // plain English, safe to show; never holds paths, positions, names or serials
};
```

- `vault-core` errors use `thiserror`. `src-tauri/src/error.rs` maps each to one `kind`.
- The UI branches on `kind`, never on `message`.

## Commands

| Command           | Input | Output | Errors (`kind`) | Called by (feature) |
| ----------------- | ----- | ------ | --------------- | ------------------- |
| _None yet (PR 2)_ |       |        |                 |                     |

Add one row per command. In "Input" and "Output", name the generated binding type from `src/ipc/bindings/`.
Mark commands that use `ipc::Response` or a `Channel` in the "Output" column.
