# Tasks

Follow `AGENTS.md`: write each test first and see it fail for the right reason, keep source files under 500 lines (tests under 700), use Astryx components and tokens only, British English, synthetic fixtures only. Run mutation checks on changed core logic (`cargo mutants` for `vault-core`, StrykerJS for TypeScript).

## 1. Records and shared contract

- [x] 1.1 Write ADR-019 (workout format v2: free step list, FIT mapping) and TDR-017 (FIT workout encoding: cadence units, heart-rate offset, zone targets, string limits, older watches); add both to the README indexes
- [x] 1.2 Put the design D1 types in `src/features/transfer/lib/workout.ts` so every group builds against one contract

## 2. Rust: saved template format v2 (`vault-core`)

- [x] 2.1 Test-first: `calendar/model.rs` types from design D1 (`SavedWorkoutStep`, `SavedWorkoutStepType`, new duration and target variants, `notes` on template and input), FIT step count (repeat = steps + 1) and validation of every D1 bound, each with an error case
- [x] 2.2 Test-first: `calendar/store.rs` loads format version 1 and converts it as design D3 says (same serial number and `time_created`), loads version 2, refuses a newer version without touching the file; saving writes version 2
- [x] 2.3 Update `crates/vault-core/tests/calendar_store.rs` and `src-tauri` calendar tests; run `npm run gen:types`; update `docs/api/ipc.md`; run `cargo mutants` on the diff (vault-core 707 passed; cargo mutants 39: 35 killed, 4 unviable, 0 survived)

## 3. TypeScript: FIT encoder and Garmin Connect import

- [x] 3.1 Test-first: `encodeWorkout` writes the design D2 mapping (step types, all duration and target kinds, repeats of any size, step and workout notes cut to 254 UTF-8 bytes) and round-trips through the FIT decoder; out-of-range values throw
- [x] 3.2 Test-first: `convertGarminWorkout` returns `{ input, warnings }` as design D6 says, keeping repeat children, lap button, calories and cadence, and warning only about what it cannot keep
- [x] 3.3 Update the workout FIT section of `docs/api/integrations.md`; run StrykerJS on `workout.ts` and `garmin-workout.ts` (63 tests pass; Stryker: 427 killed by Stryker, 69 constant mutants killed by hand, 5 fixed with new tests, 3 equivalent `MesgNum ?? n`)

## 4. TypeScript: editor state and summary

- [x] 4.1 Test-first: `workout-form.ts` editor state (ids, defaults, add step, add repeat, add step to repeat, update, duplicate, move up and down, delete, 20-step refusal, to and from `WorkoutBlock[]`)
- [x] 4.2 Test-first: `workout-summary.ts` (step type labels by sport, estimated time and distance, totals with repeats, overview bar data, target and duration text)
- [x] 4.3 Run StrykerJS on `workout-form.ts` and `workout-summary.ts` (728 killed, 4 timed out, 6 equivalent: unreachable guards and course-helper boundaries)

## 5. UI: Garmin Connect style editor

- [x] 5.1 Build the step editor (Step Info: type and notes; Duration: type and value; Intensity Target: type and value; Done) from Astryx components
- [x] 5.2 Build the overview bars, step cards (duration, estimated time, target, menu: edit, duplicate, move up, move down, delete) and repeat cards (count, child steps, add step)
- [x] 5.3 Rebuild `WorkoutsPage` around the editor with Add Step, Add Repeat and workout notes; keep Imported workouts, Save and schedule, and Send to watch working
- [x] 5.4 Use the same editor in the Calendar quick workout dialog; update calendar test fixtures
- [x] 5.5 Run `npx astryx doctor --built src` and check the editor by hand against the spec scenarios (astryx doctor: 28 pass, 0 fail, no findings in workout files; owner checked the editor by hand in the running app; the animated Collapsible was reverted in favour of the plain chevron)

## 6. Verify

- [x] 6.1 `npm run check` passes; `openspec validate add-garmin-style-workout-steps --strict` passes (pre-push `npm run check` before the PR)
- [x] 6.2 Live check on the Fenix 3 HR and Fenix 5S (owner plugs in the watch): a workout with Recover, Other, a heart-rate duration, a cadence target and a zone target imports and runs; record the result in TDR-017 (owner checked on 2026-12-12; result in TDR-017)
