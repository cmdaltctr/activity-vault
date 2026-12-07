# TDR-011: Training Calendar (`FIT_TYPE_7`), Fenix 3 HR verification, and UI quirks

- **Date:** 2026-12-07
- **Status:** Accepted
- **Deciders:** Project owner
- **Tags:** watch, fit, calendar, records, ui

## Context

Implementing the local Training Calendar (`add-training-calendar`, [ADR-018](../adr/018-fit-type-7-schedule-writes-via-newfiles.md)) and live testing against a connected Garmin Fenix 3 HR surfaced three technical findings: one `@garmin/fitsdk` `MesgNum.SCHEDULE` encoder quirk, the live Fenix 3 HR sync and eject verification (with Fenix 5S live verification waived by the project owner), and a TanStack Query tab-flicker bug in the wrapping Personal Records tab bar.

### Root cause and evidence

1. **`@garmin/fitsdk` `SCHEDULE.completed` rejects JS booleans:** In `@garmin/fitsdk` `21.223.0`, `MesgNum.SCHEDULE` expects `completed` as a `uint8` (`0` or `1`), not a JavaScript boolean (`true`/`false`). Passing booleans causes encoding failures or dropped field values during decode round-trips.
2. **Fenix 3 HR `FIT_TYPE_7` capability and live sync / eject:**
   - The Fenix 3 HR `GarminDevice.xml` advertises `FIT_TYPE_7` with `OutputFromUnit` at `GARMIN/SCHEDULE/*.FIT` and `InputToUnit` at `GARMIN/NEWFILES/*.FIT`.
   - `sync_training_calendar_to_watch` reads any existing `GARMIN/SCHEDULE/SCHEDULE.FIT` read-only, merges non-conflicting external entries in TypeScript, and writes paired `FIT_TYPE_5` workout files plus one `FIT_TYPE_7` schedule file via `write_to_newfiles` (`WriteKind::Schedule`) under `UpdateGuard` and `WatchQueue`.
   - Safe macOS volume unmount runs `/usr/sbin/diskutil eject <mount_point>` through `eject_watch` after acquiring a non-blocking `WatchQueue::try_acquire` lock so an active backup or sync is never interrupted.
   - Live Fenix 5S hardware verification was waived by the project owner on 2026-12-07 because it uses the same USB Mass Storage `GARMIN/NEWFILES` flow and is gated at runtime by `watch_schedule_support`.
3. **Personal Records wrapping tab flicker:** Replacing the horizontal `TabList` with wrapping buttons made every tab's `<Badge>` count depend on `query.data`. When switching to an uncached sport tab, `usePersonalRecords` briefly returned `undefined`, dropping every badge count to `0` for one frame and causing the entire tab bar to shrink, reflow, and bounce back once the IPC call resolved.

## Decision

1. Always encode `MesgNum.SCHEDULE.completed` as numeric `0` or `1` in `src/features/transfer/lib/schedule.ts`, and preserve `localDateToFitTimestamp` pure UTC calendar arithmetic (`Date.UTC(y, m - 1, d, 0, 0, 0) / 1000 - 631065600`).
2. Keep `watch_schedule_support` gating calendar sync on `GarminDevice.xml` `FIT_TYPE_7` `InputToUnit` (`GARMIN/NEWFILES`), keep the conservative 20 distinct-workout warning in the sync preview, and keep `eject_watch` guarded by `WatchQueue::try_acquire`.
3. Keep profile-scoped `placeholderData` in `src/features/records/hooks/use-personal-records.ts` (`previousQuery?.queryKey[1] === profileId ? previousData : undefined`) so switching sport tabs or periods keeps badge counts and rows steady without leaking data across profiles.

## Consequences

### Positive

- Schedule `.FIT` files round-trip cleanly through `@garmin/fitsdk` `21.223.0` and write safely through `GARMIN/NEWFILES` alongside paired workouts.
- Users can safely eject a connected watch directly from the sidebar footer without leaving Activity Vault, while active watch jobs stay protected.
- Personal Records tabs wrap cleanly to multiple lines with zero layout flicker on tab switches.

### Negative

- Fenix 5S `FIT_TYPE_7` firmware behaviour and exact multi-workout capacity ceilings remain inferred from the shared Garmin mass-storage spec rather than independently observed on a Fenix 5S unit.

### Neutral

- The `UpdateGuard` and `WatchQueue` serialisation already in place from [ADR-011](../adr/011-watch-writes-only-through-newfiles.md) covers both calendar sync and safe eject with no new dependencies.

## Alternatives Considered

| Option                                                | Rejected because                                                                |
| ----------------------------------------------------- | ------------------------------------------------------------------------------- |
| Pass JS booleans to `MesgNum.SCHEDULE.completed`      | `@garmin/fitsdk` `21.223.0` expects `uint8` (`0`/`1`)                           |
| Eject watch without checking `WatchQueue`             | Could unmount the FAT volume mid-backup or mid-transfer and leave partial files |
| Show `<Spinner>` and hide tab badges on sport changes | Causes a visible layout jump across all wrapping sport tabs on every click      |

## How to recognise and handle this again

1. Schedule round-trip test drops or fails on `completed`: check that `encodeSchedule` writes `0` or `1`, not a boolean.
2. Watch refuses calendar sync: inspect `GARMIN/GarminDevice.xml` for `<DataType><Name>FIT_TYPE_7</Name>` with `<InputToUnit>` pointing to `GARMIN/NEWFILES`.
3. Tab badges vanish briefly on tab switch: confirm the TanStack Query hook uses profile-scoped `placeholderData`.

## Revisit triggers

- If a Fenix 5S or newer Garmin watch is later tested and reports different `FIT_TYPE_7` `scheduledTime` or workout-cap behaviour.
- If `@garmin/fitsdk` changes `MesgNum.SCHEDULE` field encoding types in a future upgrade.

## References

- [Research](../research.md), [ADR-018](../adr/018-fit-type-7-schedule-writes-via-newfiles.md), [TDR-005](./005-fitsdk-encoder-and-decoder-quirks.md), [`schedule.ts`](../../src/features/transfer/lib/schedule.ts), [`schedule.rs`](../../crates/vault-core/src/watch/schedule.rs), [`state_watch.rs`](../../src-tauri/src/state_watch.rs), [`use-personal-records.ts`](../../src/features/records/hooks/use-personal-records.ts)
