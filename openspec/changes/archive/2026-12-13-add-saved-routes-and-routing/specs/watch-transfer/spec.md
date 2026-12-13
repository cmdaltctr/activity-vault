# Spec Delta

## ADDED Requirements

### Requirement: Send a saved route as a course

From the Routes view, the owner SHALL be able to send any saved route to a plugged-in watch owned by the open profile as a `FIT_TYPE_6` course via `GARMIN/NEWFILES`, reusing watch-safe 1–15 printable ASCII names, 1,000-point thinning (preserving first and last points), the 2 MB free-space buffer, the update guard and eject guidance.

#### Scenario: No watch plugged in on Routes page

- **WHEN** no watch owned by the open profile is mounted and the owner views a saved route
- **THEN** the "Send to watch" action is disabled and shows the hint "Plug in your watch"

### Requirement: Synthetic timestamps for saved-route courses

When encoding a saved route as a `FIT_TYPE_6` course, the encoder SHALL thin the route to at most 1,000 points (preserving the first and last points) and then assign strictly rising integer timestamps (`t[i] >= t[i-1] + 1`) from cumulative distance and a default pace for the route's sport so the course decodes cleanly on Garmin watches.

#### Scenario: Send a planned walking or cycling route as a course

- **WHEN** the owner sends a saved route (including a dense cycling track with closely spaced points) to a mounted Fenix watch
- **THEN** the encoder thins first to at most 1,000 points, assigns strictly rising timestamps, writes a valid `FIT_TYPE_6` file into `GARMIN/NEWFILES`, and the decoded FIT file has matching course name, sport, lap distance, rising timestamps and distances, and zero decoder errors

### Requirement: Send a workout and its route in one action

When the workout being sent has a known saved route (the builder's selected route, or a scheduled entry's own link in the Calendar drawer), the app SHALL offer "Send workout and route" and "Send workout only" (ADR-025). "Send workout and route" SHALL write the workout FIT and the route's `FIT_TYPE_6` course FIT to `GARMIN/NEWFILES` as one batch through the single watch write path, so both are written or neither is.

#### Scenario: Send workout and route together

- **WHEN** the owner's own watch is plugged in and the owner chooses "Send workout and route" for "Z2 Walk" linked to "Park Loop 4k"
- **THEN** exactly two new files, the workout and the course, are written to `GARMIN/NEWFILES` and the app shows eject guidance

#### Scenario: Not enough space for both files

- **WHEN** the watch has less free space than the workout and course files plus 2 MB
- **THEN** neither file is written and the app shows the plain free-space message

#### Scenario: Calendar sync sends no courses

- **WHEN** the owner runs Calendar "Sync to watch" with entries linked to routes
- **THEN** only workout and schedule files are written; courses are sent per entry with "Send workout and route"

#### Scenario: Workout without a route

- **WHEN** the owner sends a workout that has no route, or whose route was deleted
- **THEN** only "Send to watch" is offered and only the workout file is written
