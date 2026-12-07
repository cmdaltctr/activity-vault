# ADR-006: uPlot for activity charts

- **Date:** 2026-12-05
- **Status:** Accepted
- **Deciders:** Project owner

## Context

The activity page shows heart rate, elevation and speed charts with one linked cursor.
The cursor also moves a marker on the map. Files hold up to about 5,500 samples (real data), and fixtures go to 10,000.
Charts must follow light and dark mode and use Astryx colours.

## Decision

Use uPlot 1.6.32 (MIT).

- One uPlot instance per data type, joined by a shared `cursor.sync` key.
- The cursor index maps to a position for the map marker.
- X axis: distance by default. If an activity has no distance (indoor), use elapsed time and hide the toggle.
- Pace: speeds below 0.5 m/s show as a gap, not a huge number.
- Colours come from Astryx CSS tokens, read at runtime by `src/shared/lib/tokens.ts`.

## Consequences

### Positive

- About 48 KB and fast at 10,000+ points.
- Synced cursors are built in.

### Negative

- Low-level API: axes, tooltips and theming need our own code.
- uPlot does not read CSS variables, so token colours must be read and passed in, and re-read on theme change.

### Neutral

- The uPlot mount element is one of the allowed plain elements (`AGENTS.md` section 10).

## Alternatives Considered

| Option                                    | Rejected because                                                                                                                       |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **Heavier SVG or canvas chart libraries** | Larger bundles and slower at 10,000+ points. A synced cursor needs extra code. UNVERIFIED: no library was benchmarked in this project. |

## References

- [Research and approved stack](../research.md), section 1 (Charts row) and section 9
- [Design D9](../../openspec/changes/add-mvp-activity-vault/design.md)
- uPlot performance: https://deepwiki.com/leeoniya/uPlot/8-performance
