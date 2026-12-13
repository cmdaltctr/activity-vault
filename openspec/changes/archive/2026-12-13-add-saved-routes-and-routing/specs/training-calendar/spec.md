# Spec Delta

## MODIFIED Requirements

### Requirement: Schedule workouts on calendar dates

The owner SHALL be able to assign any saved workout to one or more calendar dates (`YYYY-MM-DD`), move an entry to another date, or remove a scheduled entry locally, and SHALL be able to optionally link or clear a saved `routeId` on any entry. Scheduled entries SHALL appear across the calendar views and in an upcoming scheduled list, showing the linked route name when present. Moving an entry without changing its route SHALL keep its existing `routeId`.

#### Scenario: Pin workout to multiple dates

- **WHEN** the owner schedules a saved workout on two dates and moves one of them to the next day
- **THEN** the calendar views and upcoming list show the workout on the updated dates only

#### Scenario: Moving a calendar entry keeps its linked route

- **WHEN** the owner moves a scheduled entry linked to "Park Loop 4k" to another date without clearing its route
- **THEN** the entry appears on the new date and keeps the same `routeId`

#### Scenario: Schedule a workout paired with a saved route

- **WHEN** the owner schedules "Z2 Chill Walk" on 2026-12-15 and links the saved route "Park Loop 4k"
- **THEN** the calendar entry stores `routeId`, the calendar card shows the linked route name, and clicking the route link opens that route in the Routes view

#### Scenario: Legacy calendar entry without routeId loads cleanly

- **WHEN** the app opens an existing `training-calendar.json` whose entries omit `routeId`
- **THEN** every entry loads with `routeId: null` and renders without error

## ADDED Requirements

### Requirement: Unlink deleted routes from calendar entries

Deleting a saved route from `routes.json` SHALL clear `routeId` on every `CalendarEntry` in `training-calendar.json` that referenced it while keeping the scheduled workout entry intact. Calendar views SHALL also tolerate any dangling `routeId` left by an interrupted crash without crashing or showing a broken label.

#### Scenario: Deleting a linked route keeps scheduled workouts

- **WHEN** a saved route linked to two scheduled calendar entries is deleted
- **THEN** the route is removed from `routes.json`, both calendar entries remain scheduled on their dates with `routeId: null`, and no dangling route name is shown

### Requirement: Workout templates carry an optional default route

A saved workout template SHALL hold one optional default `routeId` (ADR-025), saved with the entry rule: neither `routeId` nor `clearRoute` keeps the route (none on create), `routeId` sets it and SHALL exist in the profile's `routes.json`, `clearRoute` removes it, and both together SHALL be refused. A route-only change SHALL NOT change the workout FIT `timeCreated`. Deleting a route SHALL clear it from every template.

#### Scenario: Save a workout with a default route

- **WHEN** the owner picks "Park Loop 4k" in the Workouts builder's "Route (optional)" picker and saves "Z2 Walk"
- **THEN** the template stores the route's `routeId`, and loading the template into the builder again shows "Park Loop 4k"

#### Scenario: Unknown route on a template is refused

- **WHEN** a save names a `routeId` that is not in the open profile's `routes.json`
- **THEN** the save fails with a not-found message and `training-calendar.json` is unchanged

#### Scenario: Deleting the default route clears the template

- **WHEN** the owner deletes the route that "Z2 Walk" uses as its default
- **THEN** "Z2 Walk" stays saved with no route, and a dangling route ID left by a crash shows as no route

#### Scenario: Older calendar files load unchanged

- **WHEN** the app opens a `training-calendar.json` whose templates omit `routeId`
- **THEN** every template loads with no route and no `routeId` key is written for them

### Requirement: New calendar entries copy the workout's default route

A new calendar entry, single or batch, scheduled without a route choice SHALL copy its template's default `routeId` at schedule time when that route still exists. An explicit `routeId` SHALL override it and `clearRoute` SHALL link none. Moving an entry SHALL never re-copy the default, and later template route changes SHALL NOT change scheduled entries. The schedule dialog's route picker SHALL start at the template's default for a new entry.

#### Scenario: Scheduling inherits the default route

- **WHEN** the owner schedules "Z2 Walk", whose default route is "Park Loop 4k", on 2026-12-15 without touching the route picker
- **THEN** the new entry stores the "Park Loop 4k" `routeId`

#### Scenario: Explicit choice overrides the default

- **WHEN** the owner schedules "Z2 Walk" and picks "No route" in the schedule dialog
- **THEN** the new entry has no `routeId` and later moves of that entry keep it without a route

#### Scenario: Template edits do not move scheduled entries

- **WHEN** the owner changes "Z2 Walk"'s default route to "Hill Reps" after scheduling it on two dates
- **THEN** the two existing entries keep "Park Loop 4k" and only entries scheduled afterwards copy "Hill Reps"
