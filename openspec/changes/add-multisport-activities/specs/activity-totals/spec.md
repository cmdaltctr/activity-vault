## ADDED Requirements

### Requirement: Multisport legs count in their own sport

Each activity from a multi-session file SHALL count in the totals, the monthly chart and personal records of its own sport, by its own local start time. Transition activities SHALL NOT count in totals, the monthly chart or personal records.

#### Scenario: Triathlon in month totals

- **WHEN** the selected month holds one triathlon with a 1.5 km swim, a 40 km ride and a 10 km run
- **THEN** the totals show the swim under "Open water swimming", the ride under "Cycling", the run under "Running", each with a count of 1, and no "Transition" row

#### Scenario: Run leg in running records

- **WHEN** the triathlon's running leg holds the profile's fastest 5 km
- **THEN** the running personal records show that 5 km with the running leg's activity, and no effort is computed over the swim or ride

#### Scenario: Totals equal the listed legs

- **WHEN** the totals of a month with a triathlon are compared with the list
- **THEN** each sport's distance, time and count equal the sum of that month's listed legs of that sport, with transition legs left out

#### Scenario: No transition records tab

- **WHEN** a profile holds transition activities
- **THEN** the personal records page has no "Transition" tab
