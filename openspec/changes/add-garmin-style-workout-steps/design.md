# Design

## Context

Workouts are built in TypeScript (`src/features/transfer/lib/workout.ts`) and encoded with `@garmin/fitsdk` 21.223. Saved templates live in `profiles/<uuid>/training-calendar.json` (ADR-018), written by `vault-core` (`src/calendar/`). The TypeScript `WorkoutBlock` and the Rust `SavedWorkoutBlock` must stay the same shape, because saved templates go straight into `encodeWorkout`. The Garmin Connect import (ADR-017) stores a reduced step tree (`GarminWorkoutStep`).

## Goals / Non-Goals

**Goals:** the Garmin Connect step editor (step type, notes, duration types, intensity targets, add step, add repeat, reorder, overview), a lossless upgrade of saved version 1 templates, and a faithful load of imported Garmin Connect workouts.

**Non-Goals:** power, speed, grade or swim-stroke targets; secondary targets; nested repeats; repeat-until conditions other than a count; strength exercises; changing the Garmin Connect import tables.

## Decisions

### D1. One shared step model (ADR-019)

TypeScript (`workout.ts`) and Rust (`calendar/model.rs`, exported with `ts-rs`) use this shape. JSON keys are camelCase; enum tags are snake_case under `kind`.

```ts
type WorkoutStepType = 'warmup' | 'active' | 'recovery' | 'rest' | 'cooldown' | 'other';

type WorkoutDuration =
  | { kind: 'time'; seconds: number } // 1..=86_400
  | { kind: 'distance'; metres: number } // 1..=1_000_000
  | { kind: 'open' } // Lap Button Press
  | { kind: 'calories'; kcal: number } // 1..=9_999
  | { kind: 'heart_rate_above'; bpm: number } // 40..=240
  | { kind: 'heart_rate_below'; bpm: number }; // 40..=240

type WorkoutTarget =
  | { kind: 'open' } // No Target
  | { kind: 'pace'; fastSecondsPerKm: number; slowSecondsPerKm: number } // 60 <= fast <= slow <= 3_600
  | { kind: 'cadence'; low: number; high: number } // 1 <= low <= high <= 300, spm or rpm
  | { kind: 'heart_rate_zone'; zone: number } // 1..=5
  | { kind: 'heart_rate'; lowBpm: number; highBpm: number }; // custom, 40 <= low <= high <= 240

interface WorkoutStep {
  stepType: WorkoutStepType;
  notes: string; // 0..=200 characters
  duration: WorkoutDuration;
  target: WorkoutTarget;
}

type WorkoutBlock =
  ({ kind: 'step' } & WorkoutStep) | { kind: 'repeat'; repeatCount: number; steps: WorkoutStep[] }; // 1..=99 times, 1+ steps

interface WorkoutInput {
  name: string; // 1..=15 printable ASCII
  sport: 'running' | 'cycling' | 'walking' | 'hiking' | 'swimming' | 'generic';
  notes: string; // 0..=512 characters
  blocks: WorkoutBlock[];
}
```

FIT step count: a step is 1, a repeat is its steps plus 1. A workout holds 1 to 20 FIT steps. Rust validates every bound above on save; the UI checks the same bounds before it enables Save or Send.

### D2. FIT mapping (TDR-017)

| Model                         | FIT `workout_step`                                                                                                                                                                 |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `stepType`                    | `intensity`: `warmup`, `active`, `recovery`, `rest`, `cooldown`, `other`. `wkt_step_name` is the step type label (`Warm up`, sport label, `Recover`, `Rest`, `Cool down`, `Other`) |
| `notes`                       | `notes`, cut to 254 UTF-8 bytes on a character boundary; left out when empty                                                                                                       |
| `time`                        | `duration_type = time`, `duration_value = seconds × 1000`                                                                                                                          |
| `distance`                    | `duration_type = distance`, `duration_value = metres × 100`                                                                                                                        |
| `open`                        | `duration_type = open`, `duration_value = 0`                                                                                                                                       |
| `calories`                    | `duration_type = calories`, `duration_value = kcal`                                                                                                                                |
| `heart_rate_above` / `_below` | `duration_type = hrGreaterThan` / `hrLessThan`, `duration_value = bpm + 100`                                                                                                       |
| target `open`                 | `target_type = open`, `target_value = 0`                                                                                                                                           |
| target `pace`                 | `target_type = speed`, `target_value = 0`, custom low and high = speed in mm/s (slow pace gives the low value)                                                                     |
| target `cadence`              | `target_type = cadence`, `target_value = 0`, custom low and high = the values as entered (no offset, no scale)                                                                     |
| target `heart_rate_zone`      | `target_type = heartRate`, `target_value = zone`, no custom values                                                                                                                 |
| target `heart_rate`           | `target_type = heartRate`, `target_value = 0`, custom low and high = bpm + 100                                                                                                     |
| repeat                        | child steps in order, then one step `duration_type = repeatUntilStepsCmplt`, `duration_value = index of the first child`, `target_value = repeatCount`                             |
| workout `notes`               | `workout.wkt_description`, cut to 254 UTF-8 bytes; left out when empty                                                                                                             |

### D3. Saved template format version 2 (ADR-019)

`FORMAT_VERSION` becomes 2. `SavedWorkoutTemplate` and `SaveWorkoutTemplateInput` gain `notes` (serde default empty). `store::load` reads version 1 and 2 and refuses anything newer. A version 1 file converts in memory:

- version 1 step `{ label, intensity, duration, target }` becomes `{ stepType: intensity, notes: '', duration, target }`;
- version 1 repeat `{ repeatCount, work, rest }` becomes `{ repeatCount, steps: [active work step, rest step] }`.

The file is rewritten as version 2 only on the next save. Serial numbers and `time_created` do not change, so calendar schedules on the watch stay paired. The only FIT change is that repeat children now carry a step name.

### D4. Editor state

`workout-form.ts` holds editor-only state: each step and repeat gets a numeric `id` for React keys and editing. Pure functions add, update, duplicate, move up or down (within the same list: top level or one repeat), and delete items, and convert to and from `WorkoutBlock[]`. A new workout starts like Garmin Connect: Warm up (lap button), one active step (1 km for distance sports, 10 minutes otherwise), Cool down (lap button). Add Step adds an active step; Add Repeat adds `2 ×` (active 400 m or 2 minutes, Recover 2 minutes). Both are refused when the FIT step count would pass 20.

### D5. Summary and overview

`workout-summary.ts` (pure) gives labels and estimates:

- step type labels (active label by sport);
- estimated seconds: `time` gives seconds; `distance` with a pace target gives metres × mid-pace; otherwise none;
- estimated metres: `distance` gives metres; `time` with a pace target gives seconds ÷ mid-pace; otherwise none;
- totals multiply repeat children by the repeat count and add only known values; the UI says "estimate" and leaves out unknowns;
- overview bars: width from estimated seconds (an unknown step uses 5 minutes), height by step type (active and other tall, warm-up and cool-down medium, recover and rest short), colour by step type from Astryx tokens.

Pace shows `m:ss /km`, cadence shows `spm` for running, walking and hiking and `rpm` otherwise, heart-rate zone shows `Zone N (name)` with the note that the watch's own zones apply.

### D6. Garmin Connect import

`convertGarminWorkout(row)` returns `{ input: WorkoutInput; warnings: string[] }`. Mapping: step types `warmup`, `interval`/`active`/other → `active`, `recovery`, `rest`, `cooldown`, `other`; end conditions `time`, `distance`, `lap.button`, `calories`; targets `pace.zone` (m/s range → pace), `cadence`, `heart.rate.zone` with bpm values → custom heart rate (the import keeps bpm values, not the zone number); repeats keep every child. Warnings name only what cannot be kept: nested repeats (flattened), `heart.rate` end conditions (the import did not store above or below, so lap button is used), power or other targets, a name or sport that had to change, and more than 20 FIT steps.

## Risks / Trade-offs

- Older watches may not know `recovery` or `other` intensity, or the cadence target → TDR-017 records it as UNVERIFIED with a live check on the Fenix 3 HR and Fenix 5S (task 6.2).
- A version 2 file cannot be opened by an older app → both Macs update through the updater; the error message already says to update.
- FIT strings are capped at 255 bytes, so long notes are cut on the watch → the full notes stay in the saved template.
