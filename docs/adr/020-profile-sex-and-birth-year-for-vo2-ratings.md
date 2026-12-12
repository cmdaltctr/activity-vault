# ADR-020: Profile sex and birth year for VO2 Max ratings

- **Date:** 2026-12-11
- **Status:** Accepted
- **Deciders:** Project owner

## Context

The Training & Fitness page shows the latest VO2 Max as a number. Garmin Connect also shows a rating (Superior, Excellent, Good, Fair, Poor). The rating comes from Garmin's "VO2 Max. Standard Ratings" table, printed in its owner's manuals with data from The Cooper Institute. The table has one row per sex and ten-year age band (20–29 to 70–79).

Activity Vault stores neither sex nor age. The Garmin Connect export has a user profile file with both, but only after a full export import, and watch-only profiles never have it.

## Decision

1. **Each profile stores `sex` (`female` or `male`) and `birthYear`, both optional.** They live in `profiles.json` next to the name and time zone. The `profiles.json` format stays version 1: older files load with both unset. The owner sets them in Settings > User profile (the first Settings tab).
2. **The rating is worked out in the UI** (`src/features/training-fitness/lib/vo2-rating.ts`) from the published table. The age is the reading's year minus the birth year. Under 20 uses the 20–29 row and 80 and over the 70–79 row, the nearest rows Garmin publishes. A value exactly on a threshold takes the higher rating.
3. **No rating is shown until both are set.** The "i" next to VO2 Max then says where to set them.
4. **Privacy.** Both values stay on the Mac and in the profile's iCloud Drive backup ([ADR-016](./016-default-enabled-auto-icloud-sync.md)). MCP tools never return them.

## Consequences

### Positive

- The badge and the "i" table match Garmin Connect for any profile, including watch-only ones.

### Negative

- A birth year, not a full date, can make the age one year high before the birthday. Garmin's bands are ten years wide, so this only matters in the year someone turns 30, 40 and so on.
- Two personal values are added to `profiles.json`. They are optional and used for nothing else.

### Neutral

- The table is a constant in code. If Garmin changes it, the constant and its tests change with it.
