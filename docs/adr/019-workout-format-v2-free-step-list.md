# ADR-019: Workout format v2 with a free list of typed steps and repeats

- **Date:** 2026-12-11
- **Status:** Accepted
- **Deciders:** Project owner

## Context

The Workouts builder and saved templates (`training-calendar.json`, [ADR-018](./018-fit-type-7-schedule-writes-via-newfiles.md)) use format version 1: a step has a fixed label and one of four intensities, a repeat has exactly one work and one rest interval, durations are time, distance or open, and targets are a bpm range or a pace range. The UI only builds one warm-up, interval blocks and one cool-down.

Garmin Connect builds any ordered list of steps and repeats. A step has a type (Warm up, Run, Recover, Rest, Cool down, Other), notes, a duration (time, distance, lap button, calories, heart rate above or below) and an intensity target (none, pace, cadence, heart-rate zone, custom heart rate). Imported Garmin Connect workouts ([ADR-017](./017-schema-v3-garmin-connect-json-archive.md)) lose steps when forced into version 1.

`@garmin/fitsdk` 21.223 has every field this needs: `workout_step.intensity` (`recovery` = 4, `other` = 6), `notes` (field 8), durations `calories`, `hrLessThan`, `hrGreaterThan`, targets `cadence` and zone values, and `workout.wkt_description` (field 17).

Saved templates are already on the owner's two Macs, and calendar schedules on the watch pair to templates by FIT `serial_number` and `time_created`.

## Decision

1. **One step model, shared by TypeScript and Rust.** A workout is `blocks: WorkoutBlock[]`, where a block is a step `{ kind: 'step', stepType, notes, duration, target }` or a repeat `{ kind: 'repeat', repeatCount, steps }`. Repeats hold one or more steps and are never nested. The exact types and bounds are in `openspec/changes/add-garmin-style-workout-steps/design.md` D1. Rust exports them with `ts-rs`, so a saved template still passes straight into `encodeWorkout`.
2. **Format version 2.** `training-calendar.json` `version` becomes 2. Templates gain `notes` (workout notes, up to 512 characters). `vault-core` reads version 1 and converts it in memory: a step keeps its intensity as its step type with empty notes; a repeat becomes `[active work step, rest step]`. Serial numbers and `time_created` stay, so watch schedules stay paired. The file becomes version 2 at the next save, written atomically as before. Versions above 2 are refused and the file is left alone.
3. **FIT step limit stays at 20**, counting a repeat as its steps plus one.
4. **Heart Rate Zone targets store the zone number (1 to 5)**, not bpm values, so the watch applies its own zones as Garmin Connect does. Activity Vault keeps no profile-level zone table.
5. **Scope stops at the Garmin Connect screens the owner uses**: no power, speed or swim-stroke targets, secondary targets, nested repeats or repeat-until conditions other than a count.

FIT field details and watch quirks are in [TDR-017](../tdr/017-fit-workout-step-encoding.md).

## Consequences

### Positive

- The editor matches Garmin Connect, and imported Garmin Connect workouts keep every repeat child, lap button, calories and cadence step.
- Existing saved workouts and their watch schedules keep working with no action from the owner.

### Negative

- An app older than this change refuses a version 2 file. Both Macs update through the updater, and the refusal message says to update.
- A FIT string holds at most 255 bytes, so long notes are cut on the watch. The saved template keeps the full text.

### Neutral

- Repeat children now carry a FIT step name (the step type label). Version 1 sent none.

## Alternatives Considered

| Option                                              | Rejected because                                                                                             |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| **Keep version 1 and add optional fields**          | A repeat with one work and one rest step cannot hold Garmin Connect repeats of one, three or more steps      |
| **Store the Garmin Connect JSON step format as is** | It uses Garmin's dotted keys and units, needs the import's sanitising, and is not what `encodeWorkout` takes |
| **Rewrite version 1 files on load**                 | Loading would write to disk; converting in memory and writing on the next save keeps a load read-only        |
| **Store heart-rate zones as bpm**                   | The app has no profile zone table; the watch already holds the owner's zones                                 |

## References

- [Research and approved stack](../research.md)
- [OpenSpec design D1 to D3](../../openspec/changes/add-garmin-style-workout-steps/design.md)
- [ADR-011](./011-watch-writes-only-through-newfiles.md), [ADR-017](./017-schema-v3-garmin-connect-json-archive.md), [ADR-018](./018-fit-type-7-schedule-writes-via-newfiles.md), [TDR-017](../tdr/017-fit-workout-step-encoding.md)
- [FIT workout file type](https://developer.garmin.com/fit/file-types/workout/)
