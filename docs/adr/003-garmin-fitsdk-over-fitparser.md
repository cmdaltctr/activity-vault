# ADR-003: Decode FIT files with `@garmin/fitsdk`, not `fitparser`

- **Date:** 2026-12-05
- **Status:** Accepted
- **Deciders:** Project owner

## Context

Every activity arrives as a `.FIT` file from a watch, a folder or a Garmin Connect export.
The decoder must read all messages correctly, including component expansion (for example `speed` to `enhanced_speed`), merged chest-strap heart rate and developer fields.
Pool swims, yoga with 0 m and activities without laps (Fenix 5S test) must decode cleanly.

## Decision

Decode FIT files with Garmin's official JavaScript SDK, `@garmin/fitsdk` 21.223, in the UI.

- The decoder and normaliser live in `src/shared/lib/fit/`. Import and rebuild both use them.
- The normaliser converts semicircles to degrees, FIT-epoch and `Date` values to Unix seconds, and units to SI.
- Rust never decodes FIT bytes. Only normalised data (`ParsedActivity`) goes back to Rust.
- Test fixtures are synthetic files written with the same SDK's Encoder (`scripts/make-fixtures.mjs`).

## Consequences

### Positive

- Garmin's own SDK tracks the FIT profile, with a release about every two weeks.
- Real-data tests passed: 72 Fenix 3 HR files in 150 ms and 197 Fenix 5S files in 355 ms, with no errors.
- The same SDK writes fixtures and, in change 2, course and workout files.

### Negative

- Import and rebuild must pass through the UI (design D2, D13). A rebuild cannot run in MCP mode.
- More IPC traffic: bytes go to the UI through `ipc::Response`, parsed data comes back.
- The SDK uses Garmin's FIT Protocol License, not an OSI licence (see `docs/api/integrations.md`).

### Neutral

- The Encoder ignores sub-field names. Write raw values and check with a decode round trip.

## Alternatives Considered

| Option                          | Rejected because                                                                                        |
| ------------------------------- | ------------------------------------------------------------------------------------------------------- |
| **Rust `fitparser` 0.12 (MIT)** | Would keep the whole import in Rust, but it is a community library and less complete than Garmin's SDK. |

## References

- [Research and approved stack](../research.md), sections 2 and 5 (D1)
- [Design D2 and D4](../../openspec/changes/add-mvp-activity-vault/design.md)
- [Integrations: FIT SDK](../api/integrations.md#fit-sdk)
- Garmin FIT JS SDK: https://github.com/garmin/fit-javascript-sdk
