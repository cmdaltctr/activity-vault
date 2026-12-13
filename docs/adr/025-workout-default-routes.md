# ADR-025: Workout default routes, schedule-time copy and one-batch "Send workout and route"

- **Date:** 2026-12-13
- **Status:** Accepted
- **Deciders:** Project owner

## Context

ADR-023 lets a calendar entry link one saved route (`CalendarEntry.routeId`). The link is made per entry, in the Calendar schedule dialog or drawer. Owners who walk or run the same loop for the same workout have to pick the route on every date. The Workouts page builder has no route at all. Sending a workout and its route to the watch takes two separate actions on two pages.

The route model and its privacy rules are set by ADR-023: names, notes and points need `stats_routes`, while route IDs are opaque UUIDs shown at `stats` (`list_routes`, calendar `routeId`). Watch writes go only through `write_to_newfiles` into flat `GARMIN/NEWFILES` (ADR-011), with one free-space check per batch (batch + 2 MB).

## Decision

**1. Workout templates carry an optional default route.** `SavedWorkoutTemplate.routeId` (`route_id: Option<String>`, `serde(default)`, skipped when `None`). Old `training-calendar.json` files load unchanged and are written without the key when no route is set. `SaveWorkoutTemplateInput` gets `routeId` and `clearRoute` with the same rule as `SetCalendarEntryInput`:

- neither: keep the current route on an update, none on create;
- `routeId`: set it; it must exist in the profile's `routes.json` (`not_found` otherwise);
- `clearRoute: true`: remove it;
- both: `invalid_input`, nothing written.

The check reads `routes.json` without `routes.lock`, inside the calendar lock, as ADR-023 does for entries. No lock is nested. Changing only the route bumps `updatedAt` but not the FIT `timeCreated`, because the route is not part of the workout FIT file.

**2. Copy at schedule time.** A new calendar entry (single or batch) scheduled with no route choice copies the template's default route, if that route still exists. An explicit `routeId` overrides it. `clearRoute: true` on a new entry (single or batch) links no route. Moving an entry never re-copies the default, so a link cleared on purpose stays clear. Editing the template's route later does not change existing entries. Existing entries are not back-filled.

**3. Route delete clears defaults.** Deleting a route clears it from every template and every entry of the profile. The returned count (`unlinkedEntryCount`, `delete_saved_route`) still counts entries only. A default left dangling by a crash is treated as no route: scheduling copies nothing and the UI shows no route.

**4. One action sends both.** New Tauri command `send_workout_with_course_to_watch(unitId, workout, course)` writes the workout FIT and the route's course FIT (`FIT_TYPE_6`, from `courseInputFromSavedRoute` and `encodeCourse`) as one `WriteKind::Workout` batch through `write_to_newfiles`. It has one update guard, one watch lease and one free-space check for both files, so both are written or neither is. The Workouts page send card and the Calendar drawer offer "Send workout and route" when the effective route (the builder's selected route, or the entry's own link) is a known saved route, with "Send workout only" as the second action. With no route the send is unchanged (`send_workout_to_watch`).

**5. Calendar "Sync to watch" does not add courses.** A course has no stable identity on the watch: `SCHEDULE.FIT` cannot reference it and its `file_id` serial is the send time. Each sync would add duplicate courses. The per-entry "Send workout and route" covers the need. This is a known limitation.

**6. MCP.** `save_workout` accepts `route_id` and `clear_route`. Linking is a workout write: it needs only `agentWriteWorkouts` plus the existence check, and never writes `routes.json`. An agent may link any saved route, including owner-imported `gpx` and `activity` routes, because linking does not change the route. `schedule_workout` now accepts `clear_route` with `dates`. Template `routeId` is shown at `stats` and `stats_routes`, the same as entry `routeId` and `list_routes` IDs. Names, notes and points still need `stats_routes`.

**7. UI.** The Workouts builder and the Calendar quick workout dialog get a "Route (optional)" picker (the Calendar `RouteSelector`) and a "New route…" action. "New route…" opens the Routes builder with the unsaved workout, with the route sport preset from the workout sport. After the route is saved the app returns to Workouts with the workout restored and the new route selected, not yet saved. "Back to workout" returns without a route. In the Calendar schedule dialog a new entry's picker starts at the template's default route.

## Consequences

### Positive

- One route choice per workout instead of one per date.
- Entries are explicit and predictable: what is stored is what is sent. Template edits never move existing entries.
- No change to read paths, MCP views or the `stats` privacy surface.
- Workout and course reach the watch in one action and one batch, with the same safety checks as every other watch write.

### Negative

- A template route change does not reach entries already scheduled. The owner changes those per entry.
- Calendar "Sync to watch" still sends no courses.
- The route hand-off from the builder carries an unsaved workout through view state. Closing the app on the Routes page loses that draft.

### Neutral

- `training-calendar.json` stays at format version 2. The new key is optional.
- The workout and course files keep their own names on the watch (`NEWFILES` renames both as before).

## Alternatives Considered

| Option                                                      | Rejected because                                                                                                                                                         |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Resolve at read time (`entry.routeId ?? template`)**      | Every reader (UI, sync, MCP) would need the rule. A template edit would silently change past and future entries. Clearing one entry would need a third "no route" state. |
| **Back-fill existing entries when a template gets a route** | Changes data the owner did not touch. Overrides earlier per-entry choices.                                                                                               |
| **Two separate watch writes for workout and course**        | Two free-space checks and two leases. One could succeed and the other fail, leaving half a send.                                                                         |
| **Add linked courses to Calendar "Sync to watch"**          | No stable course identity on the watch, so repeated syncs add duplicate courses.                                                                                         |
| **Need `agentWriteRoutes` to link a route**                 | Linking writes only `training-calendar.json` and does not change the route. Route writes stay for route content.                                                         |
| **Do nothing**                                              | The owner picks the same route on every date and sends workout and course from two pages.                                                                                |

## References

- [Research and approved stack](../research.md)
- [Design decision D11](../../openspec/changes/archive/2026-12-13-add-saved-routes-and-routing/design.md)
- [ADR-011: watch writes only into `GARMIN/NEWFILES`](./011-watch-writes-only-through-newfiles.md)
- [ADR-022: opt-in MCP workout writes](./022-opt-in-mcp-workout-writes-and-full-query-surface.md)
- [ADR-023: saved routes and the MCP route boundary](./023-saved-routes-valhalla-routing-and-mcp-boundary.md)
