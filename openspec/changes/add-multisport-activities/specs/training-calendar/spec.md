## ADDED Requirements

### Requirement: One calendar chip per multisport activity

The calendar SHALL show the legs of one multi-session file as one completed-activity chip on the first leg's local date. The chip SHALL be named "Triathlon", "Duathlon" or "Multisport" as in the activity list, and SHALL show the summed distance and the whole elapsed time, transitions included. Choosing the chip SHALL open the first leg's page.

#### Scenario: Triathlon on the month grid

- **WHEN** the month holds one triathlon recorded on the 14th
- **THEN** the 14th shows one "Triathlon" chip, not five chips

#### Scenario: Race across a week edge

- **WHEN** a triathlon starts late on Sunday and its last legs fall on Monday, and the user views either week
- **THEN** the week holding Sunday shows one "Triathlon" chip with the distance and time of all its legs, and the following week shows no chip for it

#### Scenario: Open from the chip

- **WHEN** the user chooses the "Triathlon" chip
- **THEN** the swim leg's page opens with the leg pills for the other legs

### Requirement: Calendar totals count legs by sport

Weekly totals and the month totals bar SHALL count each leg of a multisport activity in its own sport and SHALL leave out transition legs. The year view's day indicators SHALL show the legs' sports without "Transition".

#### Scenario: Calendar totals by sport

- **WHEN** the month totals bar is filtered to "Cycling" in a month with one triathlon and no other ride
- **THEN** it shows the triathlon's bike leg distance and time, and no transition time
