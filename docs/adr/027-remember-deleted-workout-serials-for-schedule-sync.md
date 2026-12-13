# ADR-027: Remember deleted workout serials so calendar sync removes their watch entries

- **Date:** 2026-12-13
- **Status:** Accepted
- **Deciders:** Project owner

## Context

Calendar sync ([ADR-018](./018-fit-type-7-schedule-writes-via-newfiles.md)) reads the watch's `GARMIN/SCHEDULE/SCHEDULE.FIT`, keeps entries from other sources and writes one new schedule file. An entry this profile wrote must be dropped when its date has passed, moved, or its workout was deleted. Otherwise it is written back on every sync.

Ownership was decided by FIT serial number: an existing entry was this profile's when its `serialNumber` belonged to a saved template. Deleting a template removed its serial from that set. Its old watch entries then looked like another source's entries and were kept for ever, and the sync dialog counted them as "existing watch entries preserved".

A `schedule` message names its workout by the workout file's `file_id`: `manufacturer`, `product`, `serialNumber` and `timeCreated` ([research](../research.md), section 10). Two ways to recognise this app's old entries were checked:

1. **Identity only, no stored state.** This app writes `manufacturer: garmin` and `product: 1` (`WORKOUT_MANUFACTURER`, `WORKOUT_PRODUCT` in `src/features/transfer/lib/workout.ts`). That pair is not unique to this app: product 1 is a real Garmin product ID that other tools may use, and what Garmin Connect writes in a watch schedule was never recorded (UNVERIFIED). More decisively, every profile and every Mac running this app writes the same pair. `training-calendar.json` is local to one Mac (ADR-018), so a profile on another Mac, or another profile sharing the watch, has its own templates and serials. With identity-only ownership, one Mac's sync would delete the other's scheduled workouts.
2. **Remember the serials of deleted templates.** The profile knows exactly which serials it issued. Keeping the deleted ones tells sync which old entries are its own, without touching entries from other profiles, Macs or tools.

## Decision

Option 2, combined with the identity check.

- `TrainingCalendar` gains `deletedSerialNumbers: number[]` (Rust `deleted_serial_numbers: Vec<u32>`, `#[serde(default, skip_serializing_if = "Vec::is_empty")]`). Older files load with an empty list, and an empty list is not written, so `training-calendar.json` stays format version 2. The TypeScript binding marks the field optional.
- `delete_workout_template_counting` (used by the `delete_workout_template` command and the MCP `delete_workout` tool) adds the template's serial inside the existing calendar lock and atomic write. Each serial is stored once. The list keeps the newest `MAX_DELETED_SERIAL_NUMBERS` (200) serials and drops the oldest. A watch keeps about 20 scheduled workouts (ADR-018), so 200 deletions between two syncs is far beyond normal use.
- `planScheduleSync` treats an existing watch entry as this profile's only when it carries `WORKOUT_MANUFACTURER` and `WORKOUT_PRODUCT` **and** its serial belongs to a saved template or to `deletedSerialNumbers`. Such entries are replaced by the profile's upcoming entries; all others are kept. The serial check protects other profiles and Macs; the identity check protects another tool that happens to use the same serial.
- The plan reports `preservedWatchEntries` and `removedWatchEntries`, and the sync dialog shows both counts.

## Consequences

### Positive

- Deleting a workout removes its dates from the watch on the next sync.
- Entries from Garmin Connect, other tools, other profiles and other Macs are still kept.
- A deleted template that was never synced changes nothing: no entry carries its serial.
- The sync dialog's counts match the schedule file that is written.

### Negative

- After more than 200 deletions without a sync, entries of the oldest deleted workouts are kept again as if they came from another source. The owner can still remove them on the watch.
- A profile on another Mac does not learn this Mac's deletions, because `training-calendar.json` is not synced across Macs (ADR-018). That Mac keeps such entries, as before.

### Neutral

- Workout files of deleted workouts stay in `GARMIN/WORKOUTS`, because the app never deletes watch files (ADR-011).

## Alternatives Considered

| Option                                          | Rejected because                                                                                                                        |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| **Own every entry with this app's identity**    | Every profile and Mac running this app writes the same identity, so a sync would delete other profiles' and Macs' workouts              |
| **Use a product ID unique to this app**         | Changes the identity of every workout already on watches, and a unique value still cannot tell this profile from another profile or Mac |
| **Keep deleted templates as hidden tombstones** | Stores whole workouts for no use; only the serial is needed                                                                             |
| **Unbounded list of deleted serials**           | The file would grow without limit                                                                                                       |
| **Do nothing**                                  | Deleted workouts stay on the watch calendar for ever and the dialog reports them as preserved                                           |

## References

- [Research and approved stack](../research.md), section 10 ("Training Calendar (FIT_TYPE_7)")
- [ADR-011](./011-watch-writes-only-through-newfiles.md)
- [ADR-018](./018-fit-type-7-schedule-writes-via-newfiles.md)
- [ADR-019](./019-workout-format-v2-free-step-list.md)
- [TDR-011](../tdr/011-fenix-training-calendar-fit-type-7.md)
- [`schedule.ts`](../../src/features/transfer/lib/schedule.ts), [`calendar/model.rs`](../../crates/vault-core/src/calendar/model.rs)
