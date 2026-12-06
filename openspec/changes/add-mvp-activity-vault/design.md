# Design

## Context

See `proposal.md` for the why. Research and the approved stack are in `docs/research.md`.

Facts from the real-data test on the Fenix 3 HR (2026-12-05):

- The watch mounts as USB mass storage at `/Volumes/GARMIN`. Activities are in `GARMIN/ACTIVITY/*.FIT`. Model and unit ID are in `GARMIN/GarminDevice.xml`.
- `@garmin/fitsdk` 21.223.0 read all 72 files with no error in 150 ms (Node).
- All 72 files have one session and an `activity.localTimestamp`. Their UTC offsets are 0, +1, +2 and +8 hours, so local time must come from each file, not from the Mac.
- Positions come back as semicircles. Largest file: 5,523 samples. 50 of 72 have one lap.

The project is empty apart from docs. There is no existing code to fit around.

## Goals / Non-Goals

**Goals:**

- One import path for watch, folder and zip, so there is one place to test.
- The archive of original files is safe even if the database is lost or the app has a bug.
- The database is disposable: it can always be rebuilt from the archive.
- Few dependencies, each with a clear job.

**Non-Goals:**

- No server, no HTTP API, no background process outside the app.
- No schema migrations. A schema change rebuilds the database from the archive.
- No support for MTP-only watches in this change.

## Decisions

### D1. Tauri v2 shell; Rust owns disk and database

All file and SQLite access runs in Rust. The React UI has no file-system permission. This keeps writes in one place and makes the archive hard to damage by mistake.
Alternatives: Electron (about 100 MB per app), SwiftUI (cannot use Astryx). ADR-001.

Cargo workspace with two crates (folder layout in `AGENTS.md` section 4):

- `crates/vault-core` holds archiving, hashing, duplicate rules, the schema, queries, profiles and watch reading.
  - It does not depend on `tauri` or `rmcp`. The compiler then stops UI or protocol code from leaking in, and `cargo test -p vault-core` runs without building the webview.
  - It does not decode FIT files (D2).
- `src-tauri` holds thin Tauri commands, the `--mcp` server (`rmcp` on a `tokio` runtime) and app state. Each command parses input, calls core and maps the error to `{ kind, message }`.
- **Data folder:** `vault-core/src/paths.rs` resolves `~/Library/Application Support/dev.activityvault.desktop/` from one bundle-ID constant. GUI mode and `--mcp` mode use the same function. `--mcp` mode has no Tauri `AppHandle`, so it cannot use `app_data_dir()`. A test checks that the constant matches `tauri.conf.json`.
- **Background work:** database and file work runs in `spawn_blocking`. The GUI holds one connection, for the open profile (`Mutex<Option<Connection>>`). Progress uses `tauri::ipc::Channel`.
- **Choosing files:** the user picks a folder or zip in a Rust command that calls `tauri-plugin-dialog`. The UI never sends a path.
- **Types:** TypeScript types for IPC data are generated from Rust with `ts-rs` into `src/ipc/bindings/`. They are committed, and `npm run check` fails on drift. `tauri-specta` is still a release candidate, so it is not used.

### D2. Import pipeline

```
Rust  choose + scan source -> candidate .fit paths (zip: safe extract to a temp folder)
Rust  read + SHA-256       -> skip if hash is already in `files` (any status) ("duplicate file")
UI    decode bytes          -> src/shared/lib/fit; not an activity -> record hash as not_activity
UI    normalise             -> ParsedActivity (SI units, degrees, Unix seconds, offset)
Rust  save_activity         -> check the source bytes still hash to the scanned hash (else refuse)
                            -> (serial, time_created) exists -> record hash as duplicate_activity
                            -> write archive/<sha[0..2]>/<sha>.fit.tmp, fsync, re-hash, rename
                            -> one transaction: activity, laps, streams, files row (imported)
```

- Parsing runs in the UI because Garmin's official SDK is JavaScript (ADR-003). Only parsed, normalised data goes back to Rust, never the bytes. The decoder and normaliser live in `src/shared/lib/fit/`, so import and rebuild (D13) share them.
- **Archive before insert.** The archive copy is written and verified before any parsed data is stored, as the spec requires. If the insert fails after the copy, the archived file stays. It is valid, and a re-import or rebuild picks it up. The archive path depends only on the hash, so a repeat copy is harmless and needs nothing from the parsed data. The hash check comes before the duplicate-activity check, so a file that changed after the scan is never recorded under a hash it does not match. If a file already at the archive path fails its own hash (disk damage), it is replaced with the verified copy. A copy that matches its hash is never rewritten.
- **Seen files.** Files skipped as `not_activity`, `duplicate_activity` or `damaged` are recorded in `files` with that status and no archive copy. Without this, the watch check would count them as new forever and never say "Up to date". Only `imported` files are archived.
- **Zip safety:**
  - Zips, including nested zips, are extracted to `~/Library/Caches/dev.activityvault.desktop/import-<uuid>/` and then treated as a folder.
  - Every entry goes through `ZipFile::enclosed_name()`. Entries that point outside the folder are skipped.
  - Limits: nesting depth 3 (the chosen zip is level 1, so a zip inside a zip inside it is level 3), 50,000 entries, 4 GB uncompressed in total. Past a limit, the import stops with a clear error.
  - The temp folder is deleted at the end. Leftover `import-*` folders are deleted at launch.
- Files on the watch are only opened for reading.

### D3. Storage layout and schema

```
~/Library/Application Support/dev.activityvault.desktop/
  profiles.json                          # written to .tmp, then renamed
  profiles/<uuid>/activities.db
  profiles/<uuid>/archive/<sha[0..2]>/<sha256>.fit
```

- Profile folders use a random UUID, not the name. A rename changes `profiles.json` only.
- **Tables:**
  - `devices`
  - `files`: `sha256` primary key, source name, size, `status` (`imported`, `not_activity`, `duplicate_activity`, `damaged`), `seen_at`
  - `activities`: `UNIQUE(device_serial, time_created)`, both `NOT NULL`
  - `laps`
  - `streams`
- **Missing values in the duplicate key.**
  - SQLite treats NULLs as distinct, so a missing serial would defeat the duplicate rule. A missing `device_serial` is stored as 0.
  - A missing `file_id.time_created` falls back to the session start time.
- **Positions live only in `streams`.** That includes the route bounds used to fit the map. `activities` and `laps` never hold coordinates or place names, so blocking `streams` hides all positions (D11).
- **`streams` format.** One row per activity holds column arrays (time, distance, lat, lon, altitude, heart rate, speed, cadence, temperature) as JSON, compressed with deflate.
  - An activity page needs all samples at once, so one row is faster than 5,000 rows.
  - It is also about 10 times smaller (estimate).
  - It is never queried by value. ADR-004.
- **Schema version.** `PRAGMA user_version` holds it.
  - On a mismatch, the GUI offers "Rebuild database" (D13).
  - `--mcp` returns an error that says to open the app and rebuild.
  - There are no migrations.
- SQLite via `rusqlite` with the features `bundled` and `hooks`. WAL is set by a pragma at open. ADR-002.

### D4. Local time

- Store `start_time_utc` as integer Unix seconds (from `session.startTime`) and `utc_offset_s`.
- The decoder returns `date_time` fields as JS `Date` objects. `activity.localTimestamp` is a `local_date_time`, which stays as raw seconds since the FIT epoch (1989-12-31 00:00:00 UTC, which is Unix 631065600).
- The normaliser converts both to Unix seconds before it subtracts. The offset is `localTimestamp - timestamp`, rounded to 15 minutes. The two values come from the same `activity` message, so they describe the same instant.
- If a file has no `localTimestamp`, use the profile's home time zone (an IANA name in `profiles.json`, D6) at `start_time_utc`, and flag the offset as estimated. The result never depends on the import date or the Mac's current zone, so a rebuild gives the same months.
- Monthly grouping uses `start_time_utc + utc_offset_s`.

### D5. Watch detection

- On profile open, and then every 3 seconds, the app lists `/Volumes` and checks for `GARMIN/ACTIVITY` and `GARMIN/GarminDevice.xml`. Polling a list of a few entries is cheap and does not depend on file-system events for mounts.
- The "new activities" count hashes the watch's activity files and counts those not in `files` with any status. That is about 2 MB on the Fenix 3 HR.
- `GarminDevice.xml` is read with `roxmltree` for `<Description>` (model) and `<Id>` (unit ID).
- If macOS denies access to `/Volumes/GARMIN` (`PermissionDenied`), the app says so. It tells the user to allow "Removable Volumes" for Activity Vault in System Settings > Privacy & Security. This can happen after an update, because the ad-hoc signature changes.

### D6. Profiles

- `profiles.json` lists `{id, name, colour, timeZone, agentAccess, watches: [{unitId, model}]}` (camelCase, like the IPC types). `timeZone` defaults to the Mac's zone when the profile is created.
- The watch-to-profile link lives in `profiles.json`, so the picker can suggest a profile without opening a database.
- Names are trimmed. They must be unique ignoring case, for both create and rename.
- **Delete:** close the profile's connection first if it is open, then move the profile folder to the Bin with the `trash` crate.

### D7. Front end

- React 19, Vite, TypeScript (strict). There is no router library. A few views (picker, list, activity, totals, settings) are driven by one piece of state. The header has the navigation and "Switch profile".
- Feature folders (`src/features/<feature>/`). Only `src/ipc/` imports `@tauri-apps/*`; ESLint enforces this.
- TanStack Query caches IPC reads. The profile ID is in every query key. Reads are invalidated after an import or rebuild.
- Astryx `core` and `theme-neutral` 0.7.19.
  - Each page starts from an Astryx template (`astryx build`, then `astryx template`).
  - Follow the CLI rules: components and tokens only, no raw `div`, hex or px.
  - The MapLibre and uPlot mount elements are the one exception (`AGENTS.md` section 10).
- Sport colours come from the Astryx categorical palette. One fixed map goes from sport to colour, with a neutral colour for unknown sports.

### D8. Map

- MapLibre GL JS 6 with OpenFreeMap styles: `https://tiles.openfreemap.org/styles/positron` for light mode and `.../styles/dark` for dark mode. Both URLs returned 200 on 2026-12-05.
- The route is a GeoJSON LineString with start, finish and cursor markers. It is drawn with a casing (a darker outline) so it stays visible on both styles. The cursor marker hides where a sample has no position.
- If the style fails to load, switch to a blank style that has only a background layer, so the route still draws.
- Keep the OSM attribution.
- **CSP:** `connect-src` allows Tauri IPC (`ipc:` and `http://ipc.localhost`). `connect-src` and `img-src` allow `https://tiles.openfreemap.org`. `worker-src` and `child-src` allow `blob:`. `img-src` also allows `blob:` and `data:`. Record the tested CSP in `docs/api/integrations.md`. ADR-005.

### D9. Charts

- uPlot, one instance per data type, with a shared `cursor.sync` key. The cursor index maps to a position for the map marker.
- **X axis:** distance by default. If the activity has no distance (indoor), the axis is elapsed time and the toggle is hidden.
- **Pace:** at speeds below 0.5 m/s, pace is a gap, not a huge number.
- Colours are read from Astryx CSS tokens at runtime (`src/shared/lib/tokens.ts`), so charts follow light and dark mode. ADR-006.

### D10. Tests and fixtures

- Real `.FIT` files are private and never committed. Test fixtures are synthetic files made with the `@garmin/fitsdk` Encoder by `scripts/make-fixtures.mjs`, with made-up positions. Malicious zips (path traversal, too deep, too many entries) are made by the same script.
- Rust: `cargo test` for:
  - archive and hashing
  - seen-file statuses and duplicate rules
  - zip safety
  - the schema
  - the staged rebuild, using synthetic `ParsedActivity` values
  - totals SQL
  - local-time grouping
- TypeScript: Vitest for the normaliser (semicircles, units, FIT-epoch times, offsets, missing fields) and the formatters.
- **Local-only check.** When `ACTIVITY_VAULT_REAL_DATA_DIR` is set, a Vitest test decodes the real backup and checks 72 activities. A Rust test then saves them twice and checks 0 new. The checks are skipped when the variable is not set.
- Test what matters (list in `AGENTS.md` section 8). Write risky logic test-first, then prove each test with a mutation check.
  - Rust: `cargo mutants -p vault-core --in-diff <diff file>`.
  - TypeScript: StrykerJS with the Vitest runner.
  - Report each mutant as killed, fixed or equivalent. No coverage targets for the UI.
- `npm run check` runs:
  - format checks: Prettier and `cargo fmt --check`
  - ESLint and `tsc`
  - `fallow audit` (dead code, unused dependencies, duplication, cycles, complexity in changed TS files)
  - the file-length script and the privacy script
  - the bindings drift check
  - Vitest
  - `cargo clippy -D warnings` and `cargo test`

  CI runs the same command. Lefthook runs it before every push, so CI failures are caught on the Mac first. A `pre-commit` hook formats and lints staged files, and a `commit-msg` hook runs commitlint, because semantic-release reads the commit types.

### D11. Shared query layer and MCP server

- All read queries (list, activity, series, totals, date ranges) live in `vault-core/src/queries/`. Tauri commands and the MCP server both call it, so the app and an agent always get the same numbers.
- `main()` checks for `--mcp` before Tauri starts. With the flag, it runs an `rmcp` 3.x server over stdio on a `tokio` runtime and never builds a window. One binary means one signature, and no sidecar to bundle.
- **Connections.** The MCP process opens a new connection for each tool call:
  - `SQLITE_OPEN_READ_WRITE` without `SQLITE_OPEN_CREATE`. A plain read-only open fails on a WAL database when the `-shm` file does not exist, for example after the app closed cleanly (sqlite.org/wal.html).
  - Then `PRAGMA query_only = ON` and `PRAGMA busy_timeout = 5000`.
  - Then a `PRAGMA user_version` check, before the authorizer goes in (the authorizer denies `PRAGMA`).
  - WAL mode lets it read while the app imports.
- **Access level.** It lives in `profiles.json` (`agentAccess: off | stats | stats_routes`). It is read on every tool call, so a change in the app applies at once.
- **Authorizer.** Every MCP connection installs an allowlist authorizer (rusqlite feature `hooks`):
  - It allows `SELECT`, reads of `activities`, `laps` and `devices`, and plain SQL functions. `files` is not allowed: source file names from a Garmin Connect export can hold account names, and agents gain nothing from them (AGENTS.md section 7).
  - For the SQL tool, it allows reads of `streams` only at `stats_routes`: the stored blob holds positions, and arbitrary SQL could return it.
  - The series and activity tools may read `streams` at `stats`. They run fixed queries, and Rust drops the positions and route bounds before it replies (spec "Stats only").
  - It denies everything else, including `ATTACH`, `PRAGMA` and writes.
  - A denied read of `streams` in the SQL tool returns "Positions are not shared for this profile."
- **The SQL tool:**
  - It prepares exactly one statement.
  - A progress handler stops it after 2 seconds.
  - It returns at most 500 rows.
- **Series.** "Stats only" drops the position columns. Series are thinned to at most 1,000 points (every n-th point plus the min and max of heart rate and altitude), so an agent's context stays small.
- If `user_version` does not match, tools return an error that says to open the app and rebuild.
- Alternative rejected: an HTTP MCP server inside the running app. It needs the window open, a port and authentication. ADR-008.

### D12. Distribution, releases and auto-update

The repo is public, so GitHub-hosted runners are free and no other storage is needed.

```
PR -> ci.yml (macos-latest): npm run check
release.yml  (workflow_dispatch until task 11.2, then push to main)
  job 1  semantic-release: commit-analyzer with releaseRules
         (feat = minor; fix/perf/refactor/revert = patch; others = none)
         pushes tag vX.Y.Z only: no commit, no GitHub release (no git/github plugins)
         outputs version and release notes
  job 2  (only if job 1 released) checkout ref vX.Y.Z
         scripts/bump-version.mjs X.Y.Z: package.json, Cargo.toml, Cargo.lock, tauri.conf.json
         (in the CI checkout only, not committed)
         tauri-action@v1 on macos-latest, --target aarch64-apple-darwin:
         ad-hoc code signature, updater signature on the .app.tar.gz,
         creates release vX.Y.Z with the notes and uploads .dmg, .app.tar.gz, .sig, latest.json
```

- Job 2 runs in the same workflow, gated on job 1's output. Tags pushed with `GITHUB_TOKEN` do not start other workflows, so a separate tag-triggered workflow would never run.
- **No commits from CI.** semantic-release only pushes a tag, so branch protection on `main` is not in the way. The version in the repo files stays `0.0.0`, and the released version lives in tags and releases.
- **One release creator.** Only tauri-action creates the release. It creates it with all assets in one job, so `latest.json` never points at a release with missing files.
- **Release gate.** `release.yml` is manual until the MVP works end to end. Merging an unfinished bootstrap PR then publishes nothing.
- **Updater.** The app uses `tauri-plugin-updater` through Rust commands and restarts with Tauri core `request_restart` (ADR-010).
  - Endpoint: `https://github.com/<owner>/<repo>/releases/latest/download/latest.json`, set when the repo exists (task 3.1).
  - The public key is in `tauri.conf.json`.
- **Signing.** There are two kinds; never mix them up:
  - The ad-hoc macOS code signature (`signingIdentity: "-"`) needs no key.
  - The Tauri updater key (`TAURI_SIGNING_PRIVATE_KEY` and its password) lives only in GitHub secrets and in one local file outside the repo, for manual releases. Never put it in a chat, log or commit. A leaked key must be rotated, and rotation needs a manual reinstall.
- **Update guard.** The UI checks for an update on launch, after the picker renders.
  - When the user chooses "Update and restart", a Rust guard is set. From then on, new imports, rebuilds and (in change 2) watch writes are refused with "An update is being installed".
  - Running work finishes first. Then the update installs and the app restarts.
- **Update failures:**
  - A failed download shows "Update failed" with a retry. A failed signature check shows "Update could not be verified" and installs nothing. Both leave the installed app unchanged.
  - If the app runs from the disk image or a read-only location (App Translocation), the notice asks the user to move it to Applications first.
- Updates are ad-hoc signed, like the first install. The updater does not set the quarantine flag, so no new "Open Anyway" step should be needed. This is UNVERIFIED: test it with the second release, task 12.5. macOS may ask again for removable-volume access after an update (D5).
- **Manual release.** When Actions cannot run, `scripts/release-local.sh <version>` builds on this Mac and uploads with `gh release create`. A project skill, `.agents/skills/release/SKILL.md`, documents both paths and the known failure symptoms.
- **Rollback.** Delete `latest.json` from the bad release so clients stop updating, then ship a forward fix. Rollback does not downgrade installed copies.
- ADR-007 covers ad-hoc signing and ADR-009 covers the GitHub Releases updater.

### D13. Rebuild from the archive (staged)

Rust cannot decode FIT files, so the UI drives a rebuild:

```
Rust  begin_rebuild          -> create activities.rebuild.db (new schema); list archived hashes
UI    for each hash          -> read_archived(hash) via ipc::Response, decode + normalise
Rust  insert_rebuilt(parsed) -> same duplicate rules as save_activity; no archive write
Rust  commit_rebuild         -> checkpoint and close the staging DB; close the live connection;
                                remove old -wal/-shm; rename staging over activities.db; reopen
Rust  abort_rebuild          -> delete the staging files; the old database is untouched
```

- Non-activity, duplicate and damaged statuses for files that were never archived are lost in a rebuild. Watch files with those statuses are then hashed again on the next plug-in and recorded again. Nothing is imported twice.
- The update guard (D12) also blocks a rebuild. A rebuild sets the same busy state as an import.

## Risks / Trade-offs

- [macOS blocks ad-hoc-signed apps on a future version] → Test on the second Mac in the first build. Fallback: build on that Mac from source, or buy a Developer ID.
- [macOS asks for "removable volumes" access again after each new build, or silently denies it, because ad-hoc signatures change] → Handle `PermissionDenied` with a clear message (D5). Mention it in the install note. Check it in task 12.5.
- [OpenFreeMap has no service guarantee] → The blank-style fallback keeps routes visible. PMTiles offline maps are a later change.
- [Parsing in the UI makes the import slower for very large Garmin Connect exports] → Parse files one at a time with progress, so the UI stays responsive. 72 files take about 150 ms, so thousands should take seconds.
- [The watch unit ID in `GarminDevice.xml` may differ from `file_id.serial_number`] → Checked on both watches (72 and 197 files): one serial number each, equal to `<Id>`.
- [Fenix 5S data differs from the Fenix 3 HR] → Checked 2026-12-05: same folder layout, serial equals `<Id>`, all 197 files decode. New cases now in the specs and fixtures: pool swims, 0 m yoga, an activity with no laps, sub-sport names.
- [Agent access sends data to a model provider] → Off by default per profile. No positions without a separate permission. A privacy note sits next to the setting. Connections are query-only and use an allowlist authorizer.
- [An MCP client starts the app binary from `/Applications`, and Gatekeeper or the ad-hoc signature blocks it] → Test `--mcp` from Claude Code on the installed `.dmg` build, not only in dev.
- [Updater signing key lost or leaked] → Keep an offline copy in the password manager. If it leaks, rotate it, publish a release with the new public key, and reinstall both Macs by hand once.
- [A public repo leaks personal data] → Synthetic fixtures only. `.gitignore` blocks `.fit`, `.db` and backups. `scripts/check-privacy.mjs` runs in `npm run check` and CI.
- [A malicious or huge zip] → `enclosed_name`, depth, count and size limits (D2).
- [Changing the bundle ID moves the data folder] → It is fixed now (`dev.activityvault.desktop`). A test ties `paths.rs` to `tauri.conf.json`.
- [Deflate-compressed JSON streams cannot be queried in SQL] → Not needed in this change. Totals use the `activities` table only. A rebuild allows a format change later.

## Migration Plan

New app, no existing data.

- **First install:** download the `.dmg` from GitHub Releases, drag the app to Applications, then click "Open Anyway" once.
- **Later versions:** "Update and restart" in the app.
- **Rollback:** see D12.
- Data in Application Support is never touched by an update.

## Open Questions

- Garmin Connect export layout in 2026 (nested zip names). Verify it with a real export when one is available. The importer already searches nested zips.
