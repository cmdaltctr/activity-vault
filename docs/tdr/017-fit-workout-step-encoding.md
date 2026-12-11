# TDR-017: FIT workout step encoding for Garmin Connect style steps

- **Date:** 2026-12-11
- **Status:** Proposed
- **Deciders:** Project owner
- **Tags:** fit, watch, workout

## Context

ADR-019 adds step types, notes, calories and heart-rate durations, and cadence and heart-rate zone targets to workouts. The FIT fields exist in `@garmin/fitsdk` 21.223, but several rules for their values are not obvious from the field names, and older watches may not know newer enum values.

### Root cause

The FIT profile reuses `duration_value`, `target_value` and `custom_target_value_*` for many units, and reserves low integer ranges for relative values. Garmin documents the rules in the workout file type page and the workout encoding cookbook, not in the profile.

## Decision

Encode as follows (checked against Garmin's documentation on 2026-12-11):

- **Heart rate in bpm is offset by 100**, both for custom targets and for `hrLessThan` / `hrGreaterThan` durations: 120 bpm is written as 220. Values 0 to 100 mean percent of maximum heart rate and are never written.
- **Heart-rate zone target:** `target_type = heartRate`, `target_value = zone` (1 to 5), custom values left out. Zone 0 means "custom", so it is never used for a zone.
- **Cadence target:** `target_type = cadence`, `target_value = 0`, custom values in the sport's own unit (steps per minute for running, walking and hiking; revolutions per minute for cycling) with no offset and no scale.
- **Pace target:** `target_type = speed`, custom values in mm/s (m/s × 1000); the slower pace gives the low value.
- **Calories duration:** `duration_type = calories`, `duration_value` in kcal.
- **Step type:** `intensity` `recovery` (4) and `other` (6) are written as is.
- **Strings:** `wkt_step_name`, `notes` and `wkt_description` are cut to 254 UTF-8 bytes on a character boundary (a FIT string field holds 255 bytes including the terminator). Empty notes are left out.

UNVERIFIED until the live check (tasks 6.2): that the Fenix 3 HR and Fenix 5S accept `recovery` and `other` intensity, show step notes, and run cadence and zone targets. If a watch rejects them, record the finding here and map the value down (for example `recovery` to `rest`) only for that watch.

## Consequences

### Positive

- The encoder follows Garmin's documented rules, so modern watches read the values the way Garmin Connect writes them.

### Negative

- Older watches may ignore notes or show an unknown step type until the live check proves otherwise.

### Neutral

- Long notes are cut in the FIT file only; the saved template keeps the full text.

## Alternatives Considered

| Option                               | Rejected because                                                                  |
| ------------------------------------ | --------------------------------------------------------------------------------- |
| **Halve running cadence (strides)**  | Garmin's cookbook says cadence targets are steps per minute for running, unscaled |
| **Write zone targets as bpm ranges** | The app has no zone table, and the watch's own zones are what the owner trains to |
| **Map `recovery` to `rest` for all** | Loses the Garmin Connect step type on watches that support it                     |

## How to recognise and handle again

1. Symptom: a target shows 100 bpm too high or too low, or a zone target shows as a custom range on the watch.
2. Diagnose: decode the file with `Decoder` from `@garmin/fitsdk` and compare `customTargetValueLow`, `targetValue` and `durationValue` with the rules above.
3. Fix: change only `durationFields` or `targetFields` in `src/features/transfer/lib/workout.ts` and add a round-trip test.

## Revisit triggers

- The live watch check (task 6.2) finds a rejected or misread value.
- A new watch model or a `@garmin/fitsdk` major version.

## References

- [Research](../research.md), [ADR-019](../adr/019-workout-format-v2-free-step-list.md), [TDR-005](./005-fitsdk-encoder-and-decoder-quirks.md)
- `src/features/transfer/lib/workout.ts`
- [FIT workout file type](https://developer.garmin.com/fit/file-types/workout/), [Encoding workout files](https://developer.garmin.com/fit/cookbook/encoding-workout-files/)
