# Proposal

## Why

The Workouts builder has a fixed shape: one warm-up, interval blocks of exactly one work step and one rest step, and one cool-down. Durations are time or distance only, and targets are a bpm range or a pace range on work steps only. Garmin Connect lets the owner build any list of typed steps and repeats, end a step by lap button, calories or heart rate, and set a pace, cadence, heart-rate zone or custom heart-rate target on any step. Workouts imported from Garmin Connect (ADR-017) lose parts today because the builder cannot hold them. The owner wants the Garmin Connect editor in Activity Vault, offline.

## What Changes

- **Free step list:** a workout is an ordered list of steps and repeats. A repeat holds one or more steps and runs 1 to 99 times. Steps can be added, edited, duplicated, moved up or down, and deleted, inside or outside a repeat. The 20 FIT step limit stays (a repeat counts as its steps plus one).
- **Step type:** Warm up, the sport's active step (Run, Bike, Walk, Hike, Swim, Active), Recover, Rest, Cool down and Other, mapped to the FIT `intensity` values.
- **Duration types:** Time, Distance (km or m), Lap Button Press, Calories, and Heart Rate (above or below a bpm value).
- **Intensity targets:** No Target, Pace (min/km range), Cadence (spm or rpm range), Heart Rate Zone (zones 1 to 5, read from the watch's own zones), and Custom Heart Rate (bpm range).
- **Notes:** step notes (up to 200 characters) and workout notes (up to 512 characters), written to the FIT `notes` and `wkt_description` fields.
- **Overview:** a coloured bar per step (Garmin Connect style) and step cards showing duration, estimated time and the intensity target. Totals show the estimated time and distance where they can be worked out.
- **Saved templates format v2:** `training-calendar.json` moves to format version 2. Version 1 files load and convert in memory with the same FIT output; the next save writes version 2.
- **Garmin Connect workouts load into the editor** step for step, with lap button, calories, cadence and every repeat child kept. Only data the import never stored is reported in a warning.
- The quick workout dialog on Calendar uses the same step editor.

Not built: power and speed targets, secondary targets, nested repeats, strength or swim drill steps, repeat-until conditions other than a count, and sending anything to Garmin Connect.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `watch-transfer`: "Send a workout" changes from the fixed warm-up, intervals and cool-down shape to a free list of typed steps and repeats with the Garmin Connect duration and target types.
- `training-calendar`: "Save and reuse workouts per profile" adds the format version 2 upgrade of saved workouts.

## Impact

- New ADR-019 (workout format v2: free step list and FIT mapping) and TDR-017 (FIT workout encoding: cadence units, heart-rate offset, zone targets, string limits, older watches).
- `crates/vault-core/src/calendar/` model, validation and version 1 to 2 migration; regenerated `ts-rs` bindings; `docs/api/ipc.md`.
- `src/features/transfer/lib/workout.ts` encoder, `garmin-workout.ts` import conversion; `docs/api/integrations.md` workout FIT section.
- New step editor UI in `src/features/transfer/components/` and `src/features/transfer/lib/`; `src/features/calendar/components/QuickWorkoutDialog.tsx`.
- No database schema change, no new dependency, no new IPC command.
