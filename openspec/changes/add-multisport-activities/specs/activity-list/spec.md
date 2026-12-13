## MODIFIED Requirements

### Requirement: Sport names

The app SHALL name an activity's sport from the FIT sport, and from the sub-sport when the sub-sport is not "generic". Each activity from a multi-session file SHALL take its name from its own session. A transition session SHALL be named "Transition" in the neutral colour. The same name SHALL be used in the list, filters, activity page and totals. The sport filter SHALL NOT offer "Transition".

#### Scenario: Training sub-sports

- **WHEN** a profile has activities with sport "training" and sub-sports "yoga" and "strength training"
- **THEN** they are listed and totalled as "Yoga" and "Strength training", not as one "Training" sport

#### Scenario: Triathlon legs in the list

- **WHEN** a profile holds one imported triathlon file and the user expands its row
- **THEN** the legs are named "Open water swimming", "Transition", "Cycling", "Transition" and "Running", each with its own distance and duration

#### Scenario: No transition filter

- **WHEN** a profile holds a triathlon with two transitions
- **THEN** the sport filter lists the swim, bike and run sports and no "Transition"

## ADDED Requirements

### Requirement: One row per multisport activity

The list SHALL show the legs of one multi-session file as one row when two or more of them match the filters. The row SHALL show the first leg's start, the summed distance, and the summed time of its legs with transitions included. The row SHALL expand to its legs in order, and choosing a leg SHALL open that leg's page.

#### Scenario: Triathlon as one row

- **WHEN** a profile holds one imported triathlon file and no sport filter is set
- **THEN** the list shows one row named "Triathlon" with the swim's start time, the distance of swim, ride and run added together, and the time of all five legs added together

#### Scenario: Expand to the legs

- **WHEN** the user expands the "Triathlon" row and chooses "Cycling"
- **THEN** the five legs are shown in order and the cycling leg's page opens

### Requirement: Multisport names and lone legs

A multisport activity SHALL be named "Triathlon" for swim, bike, run legs, "Duathlon" for run, bike, run legs and "Multisport" otherwise, with transitions ignored in the naming. When only one leg of a file matches the filters, the list SHALL show it as an ordinary row with a badge naming the multisport activity.

#### Scenario: Sport filter shows the leg

- **WHEN** the user filters the list by "Running"
- **THEN** the triathlon's running leg is listed as an ordinary row with a "Triathlon" badge, with the running leg's own distance and time

#### Scenario: Other multisport activity

- **WHEN** a profile holds a file with a swim leg and a run leg
- **THEN** the list shows one row named "Multisport"
