# ADR-005: MapLibre GL JS with OpenFreeMap tiles

- **Date:** 2026-12-05
- **Status:** Accepted
- **Deciders:** Project owner

## Context

The activity page shows the route on a map in light and dark mode.
The project rule is "free": no paid key, API or account (`AGENTS.md` section 2).
The map is one of only two allowed network calls, so the CSP must stay narrow.

## Decision

Use MapLibre GL JS 6.21 (BSD-3-Clause) with OpenFreeMap vector styles.

- Light mode: `https://tiles.openfreemap.org/styles/positron`. Dark mode: `https://tiles.openfreemap.org/styles/dark`. Both returned 200 on 2026-12-05.
- The route is a GeoJSON LineString with a casing, plus start, finish and cursor markers.
- If the style fails to load, switch to a blank style with only a background layer, so the route still draws.
- Keep the OpenStreetMap attribution visible.
- CSP: `connect-src` and `img-src` allow `https://tiles.openfreemap.org`. `worker-src` and `child-src` allow `blob:`. `img-src` also allows `blob:` and `data:`. The full planned string is in [`docs/api/integrations.md`](../api/integrations.md#openfreemap).
- Map colours come from Astryx tokens, read at runtime by `src/shared/lib/tokens.ts`.

## Consequences

### Positive

- No key, no sign-up, no cost.
- Vector tiles look sharp and follow light and dark mode.
- All style, font, sprite and tile URLs are on one host (checked 2026-12-05), so the CSP needs one origin.

### Negative

- OpenFreeMap gives no service guarantee. If it is down, the map is blank but the route still draws.
- The map needs the internet. Offline PMTiles are a later change.
- Opening an activity tells the tile server which area is viewed. No activity data is sent.

### Neutral

- The MapLibre mount element is one of the allowed plain elements (`AGENTS.md` section 10).

## Alternatives Considered

| Option                  | Rejected because                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| **Mapbox GL JS**        | Needs an account and an access token, and v2 and later use a non-open licence (see the licence comparison in References). |
| **Offline PMTiles now** | More work and storage. Deferred to a later change.                                                                        |

## References

- [Research and approved stack](../research.md), section 1 (Map and Map tiles rows) and section 9
- [Design D8](../../openspec/changes/add-mvp-activity-vault/design.md)
- [Integrations: OpenFreeMap](../api/integrations.md#openfreemap)
- OpenFreeMap: https://openfreemap.org
- MapLibre and Mapbox licences: https://giscarta.com/blog/mapbox-vs-maplibre
