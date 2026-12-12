## Why

The Training & Fitness tiles show a load badge with no explanation, and VO2 Max as a bare number. Garmin Connect rates VO2 Max (Superior to Poor) from its age and sex table and explains both metrics. The owner wants the same, with an "i" for the meaning.

## What Changes

- An "i" (Astryx `InfoTip`) next to the Weekly Load vs Tunnel badge explains weekly load, the optimal tunnel and Below, In and Above tunnel.
- The VO2 Max tile gets a rating badge (Superior, Excellent, Good, Fair, Poor) in Garmin Connect's colours, and an "i" with Garmin's table for the profile's sex and age band.
- Each profile stores an optional sex and birth year (`profiles.json`, format unchanged), set in Settings. New IPC command `set_fitness_details`.

## Capabilities

### Modified Capabilities (added requirements)

- `garmin-connect-json-import`: adds "VO2 Max rating and load tunnel explanations" and "Profile sex and birth year".

## Impact

- `crates/vault-core/src/profiles/`, `src-tauri/src/commands/profiles.rs`, `src/ipc/`, Settings, Training & Fitness tiles.
- ADR-020. `docs/api/ipc.md`.
