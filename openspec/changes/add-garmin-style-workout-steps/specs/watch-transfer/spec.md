## MODIFIED Requirements

### Requirement: Send a workout

The user SHALL be able to build a workout as an ordered list of steps and repeats, and send it to a plugged-in watch. A repeat SHALL hold one or more steps and run 1 to 99 times. A workout SHALL have a name of 1 to 15 printable ASCII characters and at most 20 FIT steps, where a step counts as 1 and a repeat counts as its steps plus 1.

#### Scenario: Interval workout

- **WHEN** the user builds "Warm up 10 min, 5 × (Run 3 min, Recover 2 min), Cool down 10 min" and sends it
- **THEN** a workout file is written to `GARMIN/NEWFILES` and decodes with the same steps, step types and repeat count

#### Scenario: Too many steps

- **WHEN** the workout already has 20 FIT steps and the user adds a step or a repeat
- **THEN** the editor refuses and says a workout has at most 20 steps

## ADDED Requirements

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
