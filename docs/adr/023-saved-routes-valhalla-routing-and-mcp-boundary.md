# ADR-023: Saved routes, FOSSGIS Valhalla routing and the MCP route boundary

- **Date:** 2026-12-12
- **Status:** Accepted
- **Deciders:** Project owner

## Context

The app can send a past activity to a watch as a course, and agents can draft and schedule workouts (ADR-022). It cannot store standalone routes, import GPX, draw a route, or snap a planned route to real paths. Route data shows where people live and move (AGENTS.md §7), and the app must stay free, keyless and local first (§2).

We need to decide:

- where routes live;
- which routing service to use, if any;
- how agents can plan routes without seeing a "Stats only" profile's places.

## Decision

1. **Storage.** Routes live per profile in `profiles/<uuid>/routes.json`, outside SQLite, so they survive a database rebuild.
   - They use the same locked atomic JSON helper as `training-calendar.json` (`vault-core/src/storage.rs`): `flock` on `routes.lock`, a unique `.tmp` file, fsync, then rename.
   - Each route keeps at most 5,000 points.
   - The file is not synced to iCloud, matching the training calendar.
2. **Routing.** The app uses FOSSGIS Valhalla (`https://valhalla1.openstreetmap.de/route`): free, no key, `pedestrian` and `bicycle` costing, `use_hills`, `via` points and elevation in one request.
   - Routing is opt-in per action: the "Snap to paths" button, or MCP `plan_route`.
   - Only waypoints and routing options are sent, with 2 to 10 waypoints (the server limit, TDR-019).
   - GPX import, saving a route from an activity and straight-line building all work offline.
   - HTTP stays in `src-tauri`. `vault-core` builds the request and parses the response, but makes no network call.
3. **Fair use across processes.** The GUI and every `--mcp` process share one file-backed throttle (`<data>/net/*.throttle`, `flock`). Calls are at least 1.1 s apart for Valhalla and 1.0 s for Photon. The throttle replaces the old in-memory Photon throttle.
4. **MCP boundary.**
   - A new per-profile `agentWriteRoutes` permission, default `false` and reset on iCloud push and pull, gates `search_places`, `plan_route`, `save_route` and `delete_route`.
   - `list_routes` works at `stats` and `stats_routes`. At `stats` it omits names, notes, coordinates and bounds. `get_route` works only at `stats_routes`.
   - Agents may change only `manual` and `routed` routes. Owner-imported `gpx` and `activity` routes are read-only to MCP.
   - MCP never writes to a watch. Sending a course stays a manual action in the app (ADR-011).
5. **Calendar link.**
   - A calendar entry may hold `routeId`. Updates take `route_id` plus `clear_route`, so moving an entry never drops its route.
   - Deleting a route clears every link to it. This happens even when workout writes are off, because the unlink is part of the route delete.

## Consequences

### Positive

- Workouts can be paired with real, watch-ready courses.
- "Stats only" profiles stay blind to places, route names and notes.
- No new crates or npm packages.

### Negative

- Snapping depends on a volunteer server with no SLA. When it fails, the user sees a plain message and keeps their waypoints.
- Routes are not backed up through iCloud yet.

### Neutral

- A crash between the route write and the calendar unlink can leave a dangling `routeId`. The UI and MCP ignore unknown route IDs.

## Alternatives Considered

| Option                     | Rejected because                                                         |
| -------------------------- | ------------------------------------------------------------------------ |
| **FOSSGIS OSRM**           | No hill preference and no elevation                                      |
| **BRouter (`brouter.de`)** | One session at a time; profiles differ between hosts                     |
| **OpenRouteService**       | Needs an account and an API key (Principle 5)                            |
| **Routes in SQLite**       | Lost on a database rebuild; the archive holds no source for drawn routes |
| **Local routing graph**    | Large downloads and a new engine; too heavy for this change              |
| **Do nothing**             | Planned workouts would have no course to follow                          |

## References

- [Research and approved stack](../research.md)
- [Design](../../openspec/changes/archive/2026-12-13-add-saved-routes-and-routing/design.md) D1–D7
- [ADR-011](./011-watch-writes-only-through-newfiles.md), [ADR-013](./013-bounded-offline-map-packs.md), [ADR-022](./022-opt-in-mcp-workout-writes-and-full-query-surface.md), [TDR-019](../tdr/019-valhalla-routing-and-planned-course-watch-check.md)
- FOSSGIS Valhalla: <https://valhalla1.openstreetmap.de/>
