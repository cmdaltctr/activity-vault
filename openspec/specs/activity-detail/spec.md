# activity-detail Specification

## Purpose

Shows one activity in full: where it went, how hard it was, and how it changed over time.

## Requirements

### Requirement: Summary

The activity page SHALL show the sport, date, local start time, distance, elapsed time, moving time, average speed or pace, ascent, descent, average and maximum heart rate, calories, and the watch that recorded it. Walking, running and hiking SHALL show pace in min/km and speed. Pool swimming SHALL show pace in min/100 m and the pool length. All other sports SHALL show speed only. Distance, speed and pace SHALL be hidden for an activity with no distance.

#### Scenario: Walking activity

- **WHEN** the user opens a walking activity
- **THEN** the summary shows pace in min/km as well as speed

#### Scenario: Cycling activity

- **WHEN** the user opens a cycling activity
- **THEN** the summary shows speed in km/h and no pace

#### Scenario: Pool swim

- **WHEN** the user opens a pool swim of 630 m in a 30 m pool
- **THEN** the summary shows the distance, the pace in min/100 m and "Pool 30 m", and the map is replaced by "No GPS data for this activity"

#### Scenario: Yoga session

- **WHEN** the user opens a yoga session that recorded 0 m
- **THEN** the summary shows time and heart rate, and no distance, speed or pace

### Requirement: Route on a map

When the activity has positions, the page SHALL draw the route on a map, fit the map to the route, and mark the start and the finish.

#### Scenario: Route shown

- **WHEN** the user opens an activity with GPS
- **THEN** the whole route is visible on the map with start and finish markers

#### Scenario: No GPS

- **WHEN** the user opens an activity without positions
- **THEN** the map is replaced by the text "No GPS data for this activity"

#### Scenario: Map tiles offline

- **WHEN** the Mac has no internet connection
- **THEN** the route line still draws on a blank background and the rest of the page works

### Requirement: Time-series charts

The page SHALL show charts of heart rate, elevation and speed or pace, one chart per data type that the activity contains. The x-axis SHALL be distance by default, and the user SHALL be able to switch it to time. When the activity has no distance data, the x-axis SHALL be time and the switch SHALL be hidden. Where speed is below 0.5 m/s, the pace chart SHALL show a gap instead of a value.

#### Scenario: Charts present

- **WHEN** an activity has heart rate and altitude
- **THEN** the page shows a heart-rate chart and an elevation chart

#### Scenario: Data type missing

- **WHEN** an activity has no heart rate
- **THEN** no heart-rate chart is shown

#### Scenario: Switch to time

- **WHEN** the user switches the x-axis to time
- **THEN** every chart redraws against elapsed time

#### Scenario: Indoor activity without distance

- **WHEN** the user opens an indoor activity with heart rate and no distance
- **THEN** the heart-rate chart is drawn against elapsed time and there is no distance option

#### Scenario: Standing still

- **WHEN** a walk includes a 2-minute stop
- **THEN** the pace chart shows a gap for the stop instead of a very large pace

### Requirement: Linked cursor

Hovering over any chart SHALL show the values of all charts at that point and move a marker on the map to the matching position.

#### Scenario: Hover

- **WHEN** the user hovers over the heart-rate chart at 5.0 km
- **THEN** every chart shows its cursor at 5.0 km and the map marker sits at the 5.0 km position on the route

#### Scenario: Sample without a position

- **WHEN** the user hovers at a point where the watch recorded no position
- **THEN** the charts show their values and the map marker is hidden

### Requirement: Laps

The page SHALL show a table of laps with lap number, distance, duration, average speed or pace and average heart rate. Lap durations SHALL be shown as m:ss, or h:mm:ss when a lap is an hour or longer.

#### Scenario: Activity with laps

- **WHEN** an activity has 5 laps
- **THEN** the laps table has 5 rows

#### Scenario: Activity without laps

- **WHEN** an activity has no laps
- **THEN** the laps section is not shown and the rest of the page works

### Requirement: Large activities stay responsive

The page SHALL load and draw an activity of 10,000 samples in under 1 second on an Apple Silicon Mac.

#### Scenario: Long ride

- **WHEN** the user opens an activity with 10,000 samples
- **THEN** the map and charts appear in under 1 second
