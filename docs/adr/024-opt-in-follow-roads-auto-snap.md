# ADR-024: Opt-in "Follow roads" automatic snapping in the route builder

- **Date:** 2026-12-12
- **Status:** Accepted
- **Deciders:** Project owner
- **Supersedes:** ADR-023, only the rule that the builder asks the router on an explicit "Snap to paths" click. The rest of ADR-023 stands.

## Context

ADR-023 sends the builder's waypoints to FOSSGIS Valhalla only when the owner clicks "Snap to paths". Any edit then drops the snapped line and the route falls back to straight lines until the next click. Building a long route that way means one click after every waypoint, and a straight line in between. Map tools such as Google Maps snap as you place each point.

The router is a free volunteer server with no SLA (ADR-023, TDR-019). Waypoints show where the owner moves (AGENTS.md section 7). Any automatic request must stay opt-in and cheap for the server. The Rust side already throttles calls to at least 1.1 s apart across processes, so the UI only has to avoid a burst of requests.

## Decision

Add a **"Follow roads"** switch to the route builder.

- It is **off by default** and lives in the builder's component state only. It is never saved, and it resets to off for each builder session (new route, editing a saved route, or reopening the builder).
- The switch text says the waypoints are sent to the free OpenStreetMap router (FOSSGIS Valhalla) while it is on.
- While it is on, a change to the waypoints, the sport or the hill preference starts an **800 ms wait**. Another change restarts the wait. When the wait ends and the draft has 2 to 10 waypoints, the builder runs the same `snap()` as the button (`snapRouteToPaths`, one request). With fewer than 2 waypoints, or more than 10, nothing is sent and the draft stays straight.
- Turning it on with a valid, unsnapped draft snaps once. A draft that is already snapped is not asked again.
- Turning it off, loading another draft or leaving the builder cancels a wait that has not fired, so no request is sent. A line already on the map stays as it is. A request already in flight is not recalled; its result still applies only if the draft has not changed since (`snapGen`).
- A failed snap shows the existing plain message, keeps every waypoint and is **not retried** automatically. The next change, or switching the switch off and on, tries again.
- While it is on, the "Snap to paths" and "Use straight lines" buttons are hidden, because the route snaps by itself. The buttons come back when it is off.
- The snapping logic stays in `use-route-builder.ts`. The wait and its cleanup live in a small hook, `use-auto-snap.ts`.
- No Rust or IPC change. The command, the throttle, the error messages and the data sent (waypoints, sport, hill preference) are those of ADR-023. MCP `plan_route` is unchanged.

## Consequences

### Positive

- The route follows the roads as the owner builds it, with one request per pause instead of one per click.
- No new crate, npm package, command or permission.
- Straight-line building and the manual button work as before when the switch is off.

### Negative

- With the switch on, waypoints leave the Mac without a click for each request. The owner opts in per builder session, and the switch text says so.
- More requests reach the volunteer server. The 800 ms wait and the 1.1 s throttle keep them low, but a long edit session still sends several.
- A request in flight when the switch goes off still reaches the server.

### Neutral

- The switch does not persist. Choosing it again for each session is the price of keeping the default private.
- Waypoints placed while the router fails stay straight until the next change.

## Alternatives Considered

| Option                                       | Rejected because                                                                                     |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| **Snap on every edit, without a wait**       | A burst of requests for a free volunteer server; most results would be stale at once                 |
| **Always on, no switch**                     | Sends waypoints without consent and breaks "nothing leaves the Mac" for straight-line building       |
| **Persist the switch per profile or device** | Quietly turns a one-off choice into standing network use; needs a setting, migration and iCloud rule |
| **Retry a failed snap automatically**        | Hammers a server that is down; the owner can change the draft or toggle the switch to retry          |
| **Do nothing**                               | One click per waypoint and a straight line in between                                                |

## References

- [Research and approved stack](../research.md)
- [Design](../../openspec/changes/archive/2026-12-13-add-saved-routes-and-routing/design.md) D8 and D10
- [ADR-023](./023-saved-routes-valhalla-routing-and-mcp-boundary.md), [TDR-019](../tdr/019-valhalla-routing-and-planned-course-watch-check.md)
- [Integrations: FOSSGIS Valhalla](../api/integrations.md#fossgis-valhalla)
