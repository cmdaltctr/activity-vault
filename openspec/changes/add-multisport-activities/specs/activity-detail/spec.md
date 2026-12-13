## ADDED Requirements

### Requirement: Legs of a multisport activity

The page of an activity from a multi-session file SHALL show only that leg: its summary, route, charts, laps and heart-rate zones. Its laps SHALL be numbered from 1. The page SHALL show the name of the multisport activity ("Triathlon", "Duathlon" or "Multisport") and every leg of the file as a row of pills, in order, labelled with the leg number and sport name, with the open leg selected. Choosing a pill SHALL open that leg's page. An activity from a single-session file SHALL show no leg pills.

#### Scenario: Open the bike leg

- **WHEN** the user opens the cycling leg of a triathlon
- **THEN** the map and charts cover only the bike leg, the laps table lists only its laps from lap 1, and "Triathlon" is shown above five leg pills with "3 Cycling" selected

#### Scenario: Move to the run leg

- **WHEN** the user chooses the "5 Running" pill on the cycling leg's page
- **THEN** the running leg's page opens

#### Scenario: Single-session activity

- **WHEN** the user opens a walk recorded as a single-session file
- **THEN** no leg pills are shown
