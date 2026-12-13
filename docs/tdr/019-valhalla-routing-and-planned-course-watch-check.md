# TDR-019: FOSSGIS Valhalla routing limits and planned-course watch check

- **Date:** 2026-12-12
- **Status:** Accepted (2026-12-13)
- **Deciders:** Project owner
- **Tags:** routing, network, fit, watch

## Context

ADR-023 picks the free FOSSGIS Valhalla server (`https://valhalla1.openstreetmap.de/route`) to snap planned routes to real paths. The design was written from documentation. Before writing the parser we sent a few live requests over a public park (Hyde Park, London), with no user data, to check the response shape and the server limits (task 1.5).

Planned routes have no recorded times, so the course encoder must invent timestamps. A Garmin course needs rising timestamps, so that rule also needs a real-watch check (task 6.3).

### Root cause

The design assumed up to 20 waypoints per request. The live server refuses more than 10.

Probe results (Valhalla `3.9.3`, 2026-12-12):

| Request                                                           | Result                                                                       |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 4 locations, `pedestrian`, `use_hills: 0.0`, 2 `via`, interval 30 | 200, one leg, `shape` (polyline6) and `elevation` (68 samples for 2,008 m)   |
| 2 locations, `bicycle`, `use_hills: 1.0`                          | 200, one leg, 90 samples for 2,642 m                                         |
| 3 `break` locations                                               | 200, two legs, each with its own `elevation` array                           |
| 11, 20 or 21 locations (`pedestrian` or `bicycle`)                | 400, error 150 `Exceeded max locations: 10`                                  |
| `pedestrian`, about 530 km                                        | 400, error 154 `Path distance exceeds the max distance limit: 100000 meters` |
| `bicycle`, about 166 km                                           | 200                                                                          |
| Point in open sea                                                 | 400, error 171 `No suitable edges near location`                             |
| Fewer than 2 locations                                            | 400, error 120 `Insufficient number of locations provided`                   |
| Two identical locations                                           | 200 with a zero-length leg (the app refuses this before sending)             |

- `directions_type: "none"` still returns `trip.legs[].shape`, `trip.legs[].elevation`, `trip.legs[].elevation_interval` and `trip.legs[].summary` (`length` in km, `time` in s, `min_lat`, `min_lon`, `max_lat`, `max_lon`).
- `via` locations do not split legs. Each pair of `break` locations makes one leg.
- Elevation sample `i` sits at `i × interval` metres along its leg. The last sample is pinned to the leg end: a 536 m leg at 30 m gives 19 samples (0, 30 … 510, 536).
- Error bodies echo request details and can hold coordinates.

## Decision

- Planned routes take **2 to 10 waypoints** (UI builder and MCP `plan_route`). The app refuses 11 or more before any request is sent.
- The parser decodes each leg's polyline6 and puts sample `i` at `min(i × interval, leg length)`. It interpolates altitudes onto the decoded vertices by cumulative haversine distance. `null`, `-32768`, non-finite values and values outside `[-500, 9000]` m become missing.
- Every non-200 status, timeout or parse failure maps to a fixed plain-English message. The upstream body is never returned or logged.
- Saved-route courses get synthetic timestamps. The encoder thins to at most 1,000 points first, then sets `t[0] = 0` and `t[i] = max(t[i-1] + 1, round(distance_i / sport speed))`.

**Real-watch check (task 6.3), 2026-12-13, Activity Vault v0.11.0:**

| Check                                                        | Result                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MCP on a `Stats only` profile (synthetic data, scratch home) | Pass. `list_routes` and `plan_route` return no names, notes or coordinates. `get_route` is refused. Scheduled entries show only the route ID. The audit log holds counts only. At `Stats and routes`, names and points appear (positive control).                     |
| MCP on the owner's profile                                   | Pass. `search_places` + `plan_route` built a 5-waypoint walking loop (3.78 km, 173 points) and `save_workout` linked it to a workout.                                                                                                                                 |
| "Send workout and route" to a Fenix 3 HR                     | Pass. The course appears under Navigation, Courses, shows the loop and starts with Do Course. The workout appears under Training, My Workouts.                                                                                                                        |
| Course and workout together                                  | Pass when the course is started first, then the workout. Both run. Once the timer starts, the map centres on the wearer, so a course far away is off screen until you zoom out. Starting the workout first and then the course was not retested after this was found. |

Not checked: the course file was not read back from `NEWFILES` (the watch was ejected first), and no dense cycling course was sent. The watch accepting and drawing the walking course shows the synthetic timestamps work there. A dense cycling course stays a revisit trigger.

The app tells the owner to start the course first, then the workout (next to "Send workout and route").

## Consequences

### Positive

- The parser and validation match the live server, so users get a clear message instead of a vague 400.
- No coordinates leak through error text.

### Negative

- Loops with more than 10 turning points must be split into several saved routes, or drawn as a straight-line manual route.

### Neutral

- Long pedestrian routes over 100 km fail with a plain message. Cycling allows longer routes.

## Alternatives Considered

| Option                                         | Rejected because                                                                     |
| ---------------------------------------------- | ------------------------------------------------------------------------------------ |
| **Split more than 10 waypoints over requests** | Doubles the request count against a volunteer server and complicates elevation joins |
| **Keep 20 and let the server fail**            | The user would see an error only after placing all points                            |

## How to recognise and handle again

1. Symptom: "Snap to paths" fails for every route of a certain size or length.
2. Diagnose: send the same request by hand (`curl -X POST .../route`) and read `error_code`. Code 150 means a location limit and 154 a distance limit.
3. Recovery: update `MAX_ROUTE_WAYPOINTS` in `crates/vault-core/src/routes/valhalla.rs` and this record.

## Revisit triggers

- FOSSGIS changes its limits or the response shape (check `/status` `version`).
- A watch rejects or misreads a synthetic-timestamp course.
- A dense cycling course (near the 1,000-point cap) is sent for the first time.

## References

- [ADR-023](../adr/023-saved-routes-valhalla-routing-and-mcp-boundary.md), [TDR-007](007-fenix-3-hr-newfiles-and-backup-verification.md), [TDR-009](009-fenix-5s-verification.md)
- `crates/vault-core/src/routes/valhalla.rs`, `src-tauri/src/routes/valhalla.rs`, `src/features/transfer/lib/course.ts`
- Valhalla route API: <https://valhalla.github.io/valhalla/api/turn-by-turn/api-reference/>
