# TDR-005: `@garmin/fitsdk` encoder and decoder quirks

- **Date:** 2026-12-05
- **Status:** Accepted
- **Deciders:** Project owner
- **Tags:** fit, fixtures, tests

## Context

Task 2.6 writes synthetic fixtures with the `@garmin/fitsdk` 21.223.0 Encoder and reads them back with its Decoder. The normaliser (task 5.3) and its tests depend on how the SDK handles times, missing fields and broken files.

### Root cause

These are SDK behaviours, checked on the fixtures in `fixtures/fit/`:

1. `activity.localTimestamp` is a `local_date_time`. The Encoder accepts only a number (seconds since the FIT epoch, Unix 631065600). A `Date` throws `Could not convert "…" to "localDateTime"`. The Decoder returns it as a number. `date_time` fields come back as `Date` objects.
2. A field set to `null` or `undefined` is left out of the message definition. The Decoder then returns the field as absent, not 0.
3. Values come back rounded to the field's scale and offset: altitude in 0.2 m steps with a 500 m offset, distance in 0.01 m, speed in 0.001 m/s.
4. The Decoder adds `enhancedSpeed` and `enhancedAltitude`, derived from `speed` and `altitude`.
5. A truncated file still returns partial data: `read()` gave 219 records and a lap, plus 1 error ("end of stream").

## Decision

- Fixtures pass `localTimestamp` as FIT-epoch seconds. The normaliser converts both kinds of time to Unix seconds before it subtracts (design D4).
- Missing fields are absent, so the normaliser treats an absent field as null (design D3 rules: a missing serial becomes 0, a distance of 0 becomes null).
- Tests compare decoded numbers with the rounded values, or with a tolerance of one scale step.
- The importer marks a file `damaged` when `errors.length > 0` or `checkIntegrity()` is false. A file with some messages is not proof that it is whole.

## Consequences

### Positive

- The normaliser tests use the same edge cases the real watches produce.

### Negative

- Tests must know each field's scale.

### Neutral

- Prefer the `enhanced*` fields when present; they hold the same values for these watches.

## Alternatives Considered

| Option                                       | Rejected because                                |
| -------------------------------------------- | ----------------------------------------------- |
| **Treat a partial read as a good activity**  | Stores incomplete data and hides a broken file. |
| **Write fixtures with a second FIT library** | Adds a dependency; the official SDK can encode. |

## How to recognise and handle this again

1. Symptom: the Encoder throws on `localTimestamp`, or a test expects 123.45 m altitude and gets 123.4.
2. Check the field type and scale in the SDK `Profile`.

## Revisit triggers

- A new `@garmin/fitsdk` major version.

## References

- [Research](../research.md) sections 2 and 3, [ADR-003](../adr/003-garmin-fitsdk-over-fitparser.md), `scripts/make-fixtures.mjs`, `scripts/fixtures/fit.mjs`
