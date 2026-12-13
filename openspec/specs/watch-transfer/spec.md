# watch-transfer Specification

## Purpose

Lets the owner send a route to follow or a structured workout from the app to a Garmin watch, using the file types Garmin documents for this.

## Requirements

### Requirement: Send an activity as a course

From an activity page with GPS, the user SHALL be able to send the route to a plugged-in watch as a course with a name of 1 to 15 printable ASCII characters. The course SHALL keep the route's distance and SHALL keep its positions and altitude thinned to at most 1,000 points, always including the first and last point. When no watch owned by the profile is plugged in, the send actions SHALL be disabled with the hint "Plug in your watch".

#### Scenario: Send course

- **WHEN** the user chooses "Send to watch as course" on a walk and names it "Arthurs Seat"
- **THEN** a course file is written to `GARMIN/NEWFILES`, and the app tells the user to eject the watch so it can load it

#### Scenario: Activity without GPS

- **WHEN** the activity has no positions
- **THEN** the "Send to watch as course" action is not shown

#### Scenario: Name not allowed

- **WHEN** the user enters an empty name, a name longer than 15 characters, or a name with characters outside printable ASCII
- **THEN** the send button stays disabled and the app says which rule the name breaks

#### Scenario: No watch plugged in

- **WHEN** no watch owned by the profile is mounted
- **THEN** the send actions are disabled and show "Plug in your watch"

### Requirement: Course files are valid

A course file SHALL decode with the official FIT SDK without errors and SHALL hold a course name, sport, at least one lap with total distance, and records with distance in rising order.

#### Scenario: Round trip

- **WHEN** a generated course file is decoded
- **THEN** the decoder reports no errors and the name, lap distance and number of points match the thinned route that was sent

### Requirement: Send a workout

The user SHALL be able to build a workout as an ordered list of steps and repeats, and send it to a plugged-in watch. A repeat SHALL hold one or more steps and run 1 to 99 times. A workout SHALL have a name of 1 to 15 printable ASCII characters and at most 20 FIT steps, where a step counts as 1 and a repeat counts as its steps plus 1.

#### Scenario: Interval workout

- **WHEN** the user builds "Warm up 10 min, 5 × (Run 3 min, Recover 2 min), Cool down 10 min" and sends it
- **THEN** a workout file is written to `GARMIN/NEWFILES` and decodes with the same steps, step types and repeat count

#### Scenario: Too many steps

- **WHEN** the workout already has 20 FIT steps and the user adds a step or a repeat
- **THEN** the editor refuses and says a workout has at most 20 steps

### Requirement: Safe writes to the watch

The app SHALL write only into `GARMIN/NEWFILES`, SHALL create that folder if it is missing, SHALL NOT create sub-folders there, and SHALL NOT overwrite a file that already exists. Before writing, it SHALL check that the watch has free space for all the files in the action plus 2 MB. It SHALL NOT write while an app update is waiting to install.

#### Scenario: Name clash

- **WHEN** a file with the same name already exists in `GARMIN/NEWFILES`
- **THEN** the app writes the new file under a different unique name and leaves the existing file untouched

#### Scenario: Watch full

- **WHEN** the watch has less free space than the files need plus 2 MB
- **THEN** the app refuses before writing anything and says how much space is needed

### Requirement: Edit workout steps like Garmin Connect

The workout editor SHALL let the user add a step, add a repeat, add a step inside a repeat, edit, duplicate, move up, move down and delete any step or repeat. Each step SHALL have a step type: Warm up, the sport's active step (Run, Bike, Walk, Hike, Swim or Active), Recover, Rest, Cool down or Other.

#### Scenario: Reorder a step

- **WHEN** the user moves the Cool down step above the repeat
- **THEN** the step list, the overview and the encoded FIT steps all show the new order

#### Scenario: Step type on the watch

- **WHEN** the user sends a workout with a Recover step
- **THEN** that FIT step has intensity `recovery` and the step name `Recover`

### Requirement: Step duration types

Each step SHALL end by Time, Distance (km or m), Lap Button Press, Calories, or Heart Rate above or below a bpm value. Out-of-range values SHALL be refused with a message next to the field.

#### Scenario: Heart rate duration

- **WHEN** the user sets a step to end when heart rate is below 120 bpm and sends it
- **THEN** the FIT step has duration type `hrLessThan` and duration value 220

#### Scenario: Heart rate value out of range

- **WHEN** the user enters 0 bpm for a heart rate duration
- **THEN** the field shows an error and Save and Send stay disabled

### Requirement: Step intensity targets

Each step SHALL have one intensity target: No Target, Pace (a min/km range), Cadence (an spm or rpm range), Heart Rate Zone (zone 1 to 5) or Custom Heart Rate (a bpm range).

#### Scenario: Pace target

- **WHEN** the user sets a 1 km Run step with a pace target of 5:30 to 6:00 /km
- **THEN** the step card shows `5:45 /km (5:30-6:00 /km)` and an estimated time of 5:45, and the FIT step has target type `speed` with custom values 2778 and 3030

#### Scenario: Heart rate zone target

- **WHEN** the user picks Heart Rate Zone 3
- **THEN** the FIT step has target type `heartRate`, target value 3 and no custom values, and the editor says the watch's own zones apply

### Requirement: Workout and step notes

The user SHALL be able to add notes to each step (up to 200 characters) and to the workout (up to 512 characters). The editor SHALL show a character count. Notes SHALL be saved in full and written to the FIT `notes` and `wkt_description` fields, cut to fit the FIT string limit.

#### Scenario: Step notes reach the FIT file

- **WHEN** the user writes "Keep it easy" in a step's notes and sends the workout
- **THEN** that FIT step decodes with notes "Keep it easy"

### Requirement: Workout overview

The editor SHALL show a coloured bar for each step, in order, sized by estimated time and coloured by step type, and each step card SHALL show its duration, its estimated time when it can be worked out, and its intensity target.

#### Scenario: Unknown time

- **WHEN** a step ends by Lap Button Press
- **THEN** its card shows "Lap Button Press" and no estimated time, and the workout total leaves that step out

### Requirement: Load Garmin Connect workouts into the editor

The editor SHALL load an imported Garmin Connect workout step for step, keeping step types, repeat children, lap button, calories, distance and time durations, and pace, cadence and heart-rate targets. It SHALL list in plain English each part it could not keep.

#### Scenario: Repeat with three steps

- **WHEN** the user loads an imported workout with a repeat of three steps
- **THEN** the editor shows one repeat with the same three steps and no warning about it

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

- **WHEN** the owner runs Calendar "Sync calendar to watch" with entries linked to routes
- **THEN** only workout and schedule files are written; courses are sent per entry with "Send workout and route"

#### Scenario: Workout without a route

- **WHEN** the owner sends a workout that has no route, or whose route was deleted
- **THEN** only "Send to watch" is offered and only the workout file is written
