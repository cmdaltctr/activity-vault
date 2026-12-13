## MODIFIED Requirements

### Requirement: Restore activities (experimental)

The user SHALL be able to copy selected archived activities back to the watch through `GARMIN/NEWFILES`. The option SHALL be labelled experimental and SHALL skip activities already on the watch, matched by SHA-256 checksum. Files SHALL be written with short watch-safe names. When several selected activities come from the same original file, the app SHALL write that file once.

#### Scenario: Activity already on the watch

- **WHEN** the user restores an activity whose file is still in `GARMIN/ACTIVITY`
- **THEN** that activity is skipped and reported as "already on watch"

#### Scenario: Several legs of one file

- **WHEN** the user selects the cycling and running legs of one triathlon file and restores them
- **THEN** exactly one file is written to `GARMIN/NEWFILES`, and the result counts one file
