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

The user SHALL be able to build a workout from warm-up, repeat blocks (work and rest steps with a time or distance and an optional heart-rate or pace target) and cool-down, and send it to a plugged-in watch. A workout SHALL have a name of 1 to 15 printable ASCII characters and at most 20 steps, counting repeat steps.

#### Scenario: Interval workout

- **WHEN** the user builds "10 min warm-up, 5 × (3 min hard, 2 min easy), 10 min cool-down" and sends it
- **THEN** a workout file is written to `GARMIN/NEWFILES` and decodes with the same steps and repeat count

#### Scenario: Too many steps

- **WHEN** the user tries to add a 21st step
- **THEN** the builder refuses and says a workout has at most 20 steps

### Requirement: Safe writes to the watch

The app SHALL write only into `GARMIN/NEWFILES`, SHALL create that folder if it is missing, SHALL NOT create sub-folders there, and SHALL NOT overwrite a file that already exists. Before writing, it SHALL check that the watch has free space for all the files in the action plus 2 MB. It SHALL NOT write while an app update is waiting to install.

#### Scenario: Name clash

- **WHEN** a file with the same name already exists in `GARMIN/NEWFILES`
- **THEN** the app writes the new file under a different unique name and leaves the existing file untouched

#### Scenario: Watch full

- **WHEN** the watch has less free space than the files need plus 2 MB
- **THEN** the app refuses before writing anything and says how much space is needed
