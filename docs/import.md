# How import works

This page explains import twice: first as the user sees it, then step by step through the IPC commands.
The command list is in [`api/ipc.md`](./api/ipc.md). The session model is explained in [ADR-010](./adr/010-ui-driven-import-and-rebuild-sessions.md).

## For the user

1. Open a profile.
2. Choose where the activities come from:
   - **A watch.** Plug in a Fenix in Mass Storage mode. A banner shows the model and the number of new activity files. Select "Import".
   - **A folder** or **a zip file**, for example a Garmin Connect export. Select "Import" and choose it in the macOS dialog. From a Garmin Connect export the app also imports sleep, abnormal heart-rate alerts, VO2 Max, training status and load, hydration, gear, workouts, training plans and weekly reports from 10 known JSON file types. Account and profile files are skipped and never copied (ADR-017).
3. The app reads every file once to find files it already has. The progress bar shows "files done of total".
4. The app imports each new file. Each file is copied to the profile's archive and checked before its data is saved.
5. At the end the app shows how many files were imported, duplicates, not an activity, and failed.

Things to know:

- An import never changes the watch, the folder or the zip.
- Import the same files again and nothing is added. The app remembers every file it has seen, also the ones it skipped.
- Close the profile, or cancel, and the import stops. Files already imported stay imported. Run the import again to finish it.
- One import runs at a time. While "Update and restart" is waiting, a new import is refused.
- If macOS refuses to let the app read the watch, the banner says to allow "Removable Volumes" for Activity Vault in System Settings > Privacy & Security. This can happen after an update, because the ad-hoc signature changes.

## Step by step through the commands

Rust owns the files and the database. The UI decodes FIT bytes (ADR-003), so the UI drives the loop. The UI never sends a path.

### 1. Start: `start_import(source, onProgress)`

- `source` is `{ kind: "folder" }`, `{ kind: "zip" }` or `{ kind: "watch", unitId }`.
- For a folder or a zip, Rust shows the macOS dialog. If the user cancels, the command returns `null` and nothing starts.
- For a zip, Rust extracts it into `import-<id>` in the app's cache folder. It skips entries that point outside that folder, and stops at the size, entry and nesting limits (spec "Zip safety").
- For a watch, Rust finds the mounted volume with that unit ID and links the watch to the open profile. A watch that belongs to another profile is refused (`watch_owned`).
- Rust reads and hashes every FIT file. `onProgress` (a `Channel<ImportProgress>`) gets `{ done, total }` after each file.
- Rust compares the hashes with every hash the profile has seen, and with earlier files in the same import.
- It returns an `ImportPlan`:
  - `sessionId`: pass it to every later call;
  - `total`: all FIT files found. `0` means "No activity files were found";
  - `newFiles`: `{ index, name, size }` for each file to import. `name` is the file name only;
  - `duplicateFiles`: files skipped as already seen. Their bytes are never sent;
  - `skippedEntries`: unsafe zip entries that were not extracted.
  - `unreadableFiles`: names of files that could not be read (a file with no read permission, or a damaged `.fit` or `.zip` entry in a zip: encrypted, a broken header or bad data). Other zip entries are never opened, so a bad one is ignored. The UI counts each one as failed. They get no `files` row, so the next import tries them again. Only a source folder that cannot be listed (for example an unplugged watch) stops the whole start.

### 2. For each new file

1. `read_import_file(sessionId, index)` returns the original bytes as an `ArrayBuffer` (`ipc::Response`). Rust hashes the bytes again. If the file changed since the scan, it refuses with `invalid_input`.
2. The UI decodes and normalises the bytes (`src/shared/lib/fit/`).
3. Then one of:
   - `save_import_file(sessionId, index, activities)`: `activities` holds one parsed activity per session of the file (one for most files, five for a triathlon; ADR-028). Rust checks the list, copies the original file to the archive, checks the copy, and saves every activity in one transaction. It returns `imported`, `duplicate_file` or `duplicate_activity`.
   - `skip_import_file(sessionId, index, status)` with `status` `damaged` or `not_activity`: Rust records the hash and the status, so the file is not offered again. Nothing is archived.
4. A failed save leaves the file waiting. The UI counts it as failed and goes on with the next file. So does a fault in the decoder or normaliser (not a damaged file): the hash is not recorded and the next import tries the file again.

A file can be saved or skipped once. A second call for the same index is refused.

Garmin Connect JSON files (`kind: "json"` in `newFiles`) take one step instead: `import_json_file(sessionId, index)`. Rust reads, checks, parses, archives and saves the file in one call and returns `saved`, `not_activity` or `damaged`. A file that is not valid JSON is recorded as `damaged` and not archived. The UI never sees JSON bytes.

### 3. End: `end_import(sessionId)`

- Ends the session and deletes the zip extraction folder. Call it when the loop finishes and when the user cancels.
- It is safe to call twice.
- Closing or switching the profile also ends the session.
- At launch, Rust deletes any `import-*` folder left in the cache folder by a crash.

### Errors the UI shows

| Kind                   | When                                                                                                 |
| ---------------------- | ---------------------------------------------------------------------------------------------------- |
| `invalid_input`        | No profile open, another import running, unknown session, changed file, zip limit hit or damaged zip |
| `update_pending`       | "Update and restart" is waiting                                                                      |
| `watch_owned`          | The watch belongs to another profile                                                                 |
| `volume_access_denied` | macOS refused to let the app read the watch                                                          |
| `io`, `sqlite`         | The disk or the database failed. The file stays waiting                                              |

## Watch banner: `detect_watches()`

The UI calls it on profile open and every 3 seconds. It returns one `WatchStatus` per mounted watch: `unitId`, `model`, `ownerId`, `newFiles` and `newMonitoringFiles`.

- `newFiles` counts files in the activity and monitoring folders that the open profile has not seen with any status. `0` means "Up to date".
- `newMonitoringFiles` is the part of `newFiles` in the monitoring folder (daily steps and heart rate, which the watch writes by itself). The banner calls these "daily tracking files", never activities.
- To keep the poll cheap, Rust keeps each file's hash in memory, keyed by path, size and modified time. A file is read again only when one of these changes.
- The poll never writes to the watch or to the database.

## Rebuild from the archive

A rebuild makes a new database from the archived original files (design D13). It uses the same loop:

1. `begin_rebuild(id)` creates a staging database and returns `{ sessionId, total }`. If the profile is open, it is closed until the rebuild ends.
2. For each index from `0` to `total - 1`: `read_rebuild_file`, decode, then `insert_rebuilt_file` or `skip_rebuilt_file`. For a `json` index in `fileKinds`, the UI calls `insert_rebuilt_json` instead; an `archive_damaged` reply is skipped as `damaged` in the same way.
   - If `read_rebuild_file` fails with `archive_damaged`, the archived file no longer matches its checksum. The UI skips it as `damaged` and goes on. The archived file is not changed.
   - Any other failure (a read error, or a fault in the decoder) stops the rebuild with `abort_rebuild`.
3. `commit_rebuild(sessionId)` swaps the new database in, opens the profile and returns the counts. It refuses when a file was not handled, and keeps the old database.
   - If the swap fails, the old database stays and the profile opens again if it was open before. If it cannot open again, the error kind is `profile_closed`.
4. `abort_rebuild(sessionId)` deletes the staging database. The old database is untouched and the profile opens again if it was open before.

A rebuild is refused while the profile has an import running, and while an update is waiting.
