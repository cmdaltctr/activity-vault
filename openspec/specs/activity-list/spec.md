# activity-list Specification

## Purpose

Lets a person browse all the activities in their profile and find one quickly.

## Requirements

### Requirement: List activities newest first

The app SHALL list every activity in the open profile, newest first. Each row SHALL show the date and local start time, sport, distance, duration and average heart rate.

#### Scenario: Profile with activities

- **WHEN** a profile with 72 activities is opened
- **THEN** the list shows 72 rows and the first row is the most recent activity

#### Scenario: Missing values

- **WHEN** an activity has no heart rate
- **THEN** its heart-rate cell shows a dash, not zero

#### Scenario: Activity without distance

- **WHEN** a yoga session recorded a distance of 0 m
- **THEN** its distance cell shows a dash

### Requirement: Sport names

The app SHALL name an activity's sport from the FIT sport, and from the sub-sport when the sub-sport is not "generic". The same name SHALL be used in the list, filters, activity page and totals.

#### Scenario: Training sub-sports

- **WHEN** a profile has activities with sport "training" and sub-sports "yoga" and "strength training"
- **THEN** they are listed and totalled as "Yoga" and "Strength training", not as one "Training" sport

### Requirement: Filter by sport

The user SHALL be able to filter the list by one sport or show all sports. The list SHALL show only the sports that exist in the profile.

#### Scenario: Cycling only

- **WHEN** the user picks "Cycling"
- **THEN** only cycling activities are listed and the row count matches the number of cycling activities

### Requirement: Filter by year

The user SHALL be able to filter the list by year or show all years.

#### Scenario: One year

- **WHEN** the user picks 2019
- **THEN** only activities that started in 2019, local time, are listed

### Requirement: Empty profile

When a profile has no activities, the list SHALL show a short message and the ways to import.

#### Scenario: New profile

- **WHEN** a new profile is opened
- **THEN** the page says there are no activities yet and offers "Import folder or zip", and says that a plugged-in watch is detected automatically

### Requirement: Open an activity

Choosing a row SHALL open that activity's page.

#### Scenario: Open

- **WHEN** the user chooses the first row
- **THEN** the activity page for that activity opens

### Requirement: Units

The app SHALL show distance in kilometres, elevation in metres, speed in km/h, pace in min/km, and activity duration as h:mm. On the activity page, a pool swim's distance SHALL be shown in metres.

#### Scenario: Distance format

- **WHEN** an activity covered 12,345 metres
- **THEN** the list shows "12.3 km"

#### Scenario: Pool swim distance

- **WHEN** a pool swim covered 630 metres
- **THEN** its activity page shows "630 m" and the list shows "0.6 km"
