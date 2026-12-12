# appearance Specification

## Purpose

Keeps the app calm, minimal and readable in light and dark mode, using the Astryx design system throughout.

## Requirements

### Requirement: Follow macOS appearance

The app SHALL use light mode when macOS is in light mode and dark mode when macOS is in dark mode, and SHALL switch without a restart.

#### Scenario: macOS switches to dark

- **WHEN** the user switches macOS to dark mode while the app is open
- **THEN** the app, the map style and the charts all switch to dark

### Requirement: Map style follows the mode

The map SHALL use a light, minimal base map in light mode and a dark base map in dark mode.

#### Scenario: Dark mode map

- **WHEN** the app is in dark mode
- **THEN** the map shows a dark base map, and the route is drawn in its sport colour over a darker outline so it stands out on both base maps

### Requirement: One colour per sport

Each sport SHALL keep the same colour on every page: list, charts, map and totals.

#### Scenario: Consistent colour

- **WHEN** cycling is shown in blue on the totals chart
- **THEN** cycling badges in the activity list and cycling routes on the map are also blue

### Requirement: Readable numbers

Numbers in tables and totals SHALL use tabular figures, so digits line up in columns.

#### Scenario: Table alignment

- **WHEN** the activity list shows distances 9.8 km and 12.3 km
- **THEN** their digits line up vertically

### Requirement: Keyboard access

Every action SHALL be reachable with the keyboard, and focus SHALL be visible.

#### Scenario: Tab through the picker

- **WHEN** the user presses Tab on the profile picker
- **THEN** focus moves from tile to tile with a visible focus ring, and Return opens the focused profile
