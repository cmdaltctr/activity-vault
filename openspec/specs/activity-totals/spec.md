# activity-totals Specification

## Purpose

Shows how much a person walked, cycled, ran and hiked in a month and a year, so they can see their activity at a glance.

## Requirements

### Requirement: Month totals per sport

The totals page SHALL show, for the selected month, the distance, moving time, ascent and activity count for each sport that has at least one activity in that month.

#### Scenario: Current month

- **WHEN** the user opens the totals page
- **THEN** it shows the current month, with one row per sport done this month

#### Scenario: Sport without distance

- **WHEN** the month has 10 yoga sessions
- **THEN** the Yoga row shows its time and count, and a dash for distance and ascent

#### Scenario: Empty month

- **WHEN** the selected month has no activities
- **THEN** the page says "No activities this month"

### Requirement: Year totals per sport

The totals page SHALL show the same totals for the selected year.

#### Scenario: Year view

- **WHEN** the user selects the year 2019
- **THEN** it shows the 2019 totals per sport

### Requirement: Month and year navigation

The user SHALL be able to move to the previous and next month or year. The page SHALL NOT move past the current month in the month view or past the current year in the year view.

#### Scenario: Previous month

- **WHEN** the user chooses "previous" on the month view
- **THEN** the page shows the totals of the month before

### Requirement: Monthly chart

The page SHALL show a bar chart of distance per month for the selected year, with bars stacked by sport and one colour per sport.

#### Scenario: Year chart

- **WHEN** the user views 2019
- **THEN** the chart has 12 bars, and hovering over a bar shows the distance per sport for that month

### Requirement: Local-time months

An activity SHALL count in the month and year of its local start time, as recorded by the watch.

#### Scenario: Activity near midnight

- **WHEN** an activity started at 00:30 local time on 1 February in UTC+8, which is 16:30 UTC on 31 January
- **THEN** it counts in February

#### Scenario: File without local time

- **WHEN** an activity file has no local time and the profile's home time zone is UTC+8
- **THEN** the activity counts in the month of its start time in UTC+8, and rebuilding the database on a Mac in another time zone gives the same month

### Requirement: Totals match the activity list

The totals for a sport and period SHALL equal the sum of the activities that the activity list shows for the same sport and period.

#### Scenario: Cross-check

- **WHEN** the activity list is filtered to cycling in 2019
- **THEN** the sum of their stored distances in metres equals the 2019 cycling distance in metres behind the totals page
