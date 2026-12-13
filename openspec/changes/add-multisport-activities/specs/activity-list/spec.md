## MODIFIED Requirements

### Requirement: Sport names

The app SHALL name an activity's sport from the FIT sport, and from the sub-sport when the sub-sport is not "generic". Each activity from a multi-session file SHALL take its name from its own session. A transition session SHALL be named "Transition" in the neutral colour. The same name SHALL be used in the list, filters, activity page and totals.

#### Scenario: Training sub-sports

- **WHEN** a profile has activities with sport "training" and sub-sports "yoga" and "strength training"
- **THEN** they are listed and totalled as "Yoga" and "Strength training", not as one "Training" sport

#### Scenario: Triathlon legs in the list

- **WHEN** a profile holds one imported triathlon file
- **THEN** the list shows five rows, named "Open water swimming", "Transition", "Cycling", "Transition" and "Running", each with its own distance and duration
