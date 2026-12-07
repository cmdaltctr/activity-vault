# Tasks

Starts after `add-mvp-activity-vault` is merged. Follow `AGENTS.md`. Every watch-write path is test-first with a mutation check.

## 1. Records and docs

- [x] 1.1 Write ADR-011 (ADR-010 was already taken) "Watch writes go only through NEWFILES" (scope, refused types, same-model rule); verify it links the research sources
- [x] 1.2 Add a "Writing to the watch" section to `docs/research.md` with the sources from the research, and update `docs/api/integrations.md` (watch NEWFILES rules); verify every claim is marked verified or unverified
- [x] 1.3 Update the AGENTS.md principle 4 wording and the "write atomically" exception if needed; verify they match design D2

## 2. Safe write function (vault-core)

- [x] 2.1 Test-first: `write_to_newfiles` (design D2): refuses traversal, sub-folders and symlinks; creates NEWFILES if missing; checks free space for the whole batch plus 2 MB; `create_new` + `sync_all`; unique names for courses, workouts and activities; refusal for a pending system restore file; refusal while an update is queued; verify `cargo test`, then the mutation check
- [x] 2.2 Test that no code path in `vault-core` deletes or renames on a mounted volume (a test with a fake volume and a file watcher, or a code search in CI); verify it fails when a delete is added

## 3. Snapshots

- [x] 3.1 Test-first: take a snapshot (wait 10 s after mount, copy the full tree, re-hash sources and re-copy a changed file once, manifest, `snapshot.json`, rename into place only when complete); verify `cargo test` on a fake volume, then mutation check
- [x] 3.2 Test-first: verify a snapshot (missing and changed files reported, "Damaged" state); verify `cargo test`
- [x] 3.3 Automatic snapshot on mount per unit ID, once a day, off by default, sharing one watch job queue with imports; verify `cargo test` for the once-a-day rule and that a snapshot and an import never run at the same time
- [x] 3.4 Commands, `src/ipc/` wrappers, `docs/api/ipc.md`, and a Backups section in the watch settings (list, take, verify, auto toggle); verify by hand with the Fenix 3 HR (live Fenix 3 HR snapshot of 199 files / 5,035,895 bytes verified in app storage and safety backup, fw 560)

## 4. Restore

- [x] 4.1 Test-first: restore planning (same model only, verified snapshot only, allowed groups only with case-insensitive folder names including `LOCATION/` and `LOCATIONS/`, flat NEWFILES target); verify `cargo test`, then mutation check
- [x] 4.2 Restore dialog (group checkboxes with sports unticked and warned, replace-settings confirmation, eject instructions); verify by hand (verified via unit tests and Orca browser light/dark inspection; hardware confirm in 4.4)
- [x] 4.3 Experimental activity restore (skip files whose SHA-256 is already in `GARMIN/ACTIVITY`, watch-safe names); verify `cargo test` for the skip rule
- [x] 4.4 Real test on the Fenix 3 HR: change one setting on the watch, restore settings from a snapshot, eject, and confirm the setting is back; record the result in a TDR (confirmed on Fenix 3 HR: Backlight Timeout changed 8s to 4s, restored via `GARMIN/NEWFILES`, ejected, confirmed reverted to 8s in TDR-007)

## 5. Courses and workouts

- [x] 5.1 Test-first: course encoder (thinning to 1,000 points keeping first and last; name rules; round-trip decode: name, sport, lap distance, thinned point count, rising distance); verify Vitest, then StrykerJS on the encoder
- [x] 5.2 Test-first: workout encoder (warm-up, repeat block, cool-down; 20-step limit; name rules; round trip gives the same steps and repeat count); verify Vitest, then StrykerJS
- [x] 5.3 "Send to watch as course" on the activity page and a small workout builder, both disabled with "Plug in your watch" when no owned watch is mounted; verify by hand on the Fenix 3 HR that the course and workout appear on the watch (confirmed on Fenix 3 HR: `COURSES/GC6G1806.FIT` and `WORKOUTS/GC6G1807.FIT` appeared on the watch screen after ejecting)
- [x] 5.4 Update `docs/api/ipc.md`; verify it lists every new command

## 6. Integration

- [x] 6.1 Fenix 5S (layout checked 2026-12-05): snapshot and verify on the second Mac, restore one setting, send one course; record any differences in a TDR (verified live on Fenix 5S fw 2500 on 2026-12-06: 425-file / 10.2 MB snapshot verified, settings restore reverted, course transferred via `GARMIN/NEWFILES`; recorded in TDR-009)
- [x] 6.2 Run `npm run check` and `openspec validate add-watch-backup-and-transfer --strict`; verify both pass

## 7. Snapshot export and iCloud Drive sync

- [x] 7.1 Write ADR-012 ("Opt-in iCloud Drive sync for immutable archives and watch backups"), update `AGENTS.md` Principle 3 and `docs/api/integrations.md`, and add TDR-008 for watch poll connecting/restart handling
- [x] 7.2 Test-first: `export_snapshot_zip` in `vault-core` plus `export_watch_snapshot` save dialog command, `src/ipc/watch-ops.ts`, `docs/api/ipc.md`, and Download button in `WatchBackupsSection`; verify `cargo test` and Vitest
- [x] 7.3 Test-first: `VaultPaths::icloud_drive_dir`/`icloud_vault_dir`, `vault-core::icloud` two-way merge and SHA-256 verification (never copying `activities.db`), plus `icloud_sync_status`, `sync_icloud_backup` (applying custom folder icon and `UpdateGuard`), and `open_icloud_backup_folder` commands; verify `cargo test` and mutation check
- [x] 7.4 Add `src/ipc/icloud.ts`, Settings > iCloud Drive backup UI (`IcloudSyncSection.tsx`), Vitest tests, and re-run `npm run check`, `npx astryx doctor`, and `openspec validate add-watch-backup-and-transfer --strict`

## Workflow follow-up

- PR to `main`, CI, review, then archive the change.
