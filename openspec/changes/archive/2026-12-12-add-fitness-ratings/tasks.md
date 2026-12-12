## 1. Profile fields (ADR-020)

- [x] 1.1 `Profile.sex` and `Profile.birthYear` (optional, serde default), `ProfileStore::set_fitness_details` with year bounds, tests first
- [x] 1.2 `set_fitness_details` command, typed wrapper, bindings, `docs/api/ipc.md`; MCP does not return the fields

## 2. Ratings

- [x] 2.1 `vo2-rating.ts`: Garmin table, band, rating, ranges, tests first (design D1, D2)
- [x] 2.2 Summary tiles carry the VO2 rating; tests for set and unset details
- [x] 2.3 Tile UI: rating badge, VO2 Max and load tunnel `InfoTip`s
- [x] 2.4 Settings > User profile (first tab): Sex and Birth year for the open profile
- [x] 2.5 VO2 Max rating card: gauge in the five rating colours with the value, rating and percentile range (owner request, Garmin Connect style)
- [x] 2.6 Tiles show only the chosen period, with "No reading in this period" (design D4), tests first
- [x] 2.7 Help opens in the shared `InfoPopover` with padding and theme colours (design D5)

## 3. Verify

- [x] 3.1 `npm run check`, `openspec validate add-fitness-ratings --strict`, mutation check on changed core logic (cargo mutants 10 caught, 0 missed; Stryker: remaining survivors are unreachable `?? ''` fallbacks, an unreachable throw and the loop bound in vo2GaugePosition, all equivalent)
- [x] 3.2 Owner checks the tiles and Settings by hand (owner checked on 2026-12-12)
