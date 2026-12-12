## MODIFIED Requirements

### Requirement: Save and reuse workouts per profile

The owner SHALL be able to save, edit, list and delete reusable workouts inside the open profile. Saved workouts and calendar entries SHALL stay isolated per profile and SHALL survive rebuilding the profile SQLite database from `archive/`. Saved workouts written in format version 1 SHALL load without loss, keep their FIT serial number and creation time, and SHALL be written in format version 2 on the next save.

#### Scenario: Saved workout survives rebuild and stays isolated

- **WHEN** the owner saves a workout in Profile A and rebuilds Profile A's database from the archive
- **THEN** the saved workout remains available in Profile A and does not appear in Profile B

#### Scenario: Version 1 workout upgrades

- **WHEN** the app opens a version 1 `training-calendar.json` holding a warm-up, a repeat of work and rest, and a cool-down
- **THEN** the workout shows as Warm up, a repeat of the active step and Rest, and Cool down, with the same durations, targets, serial number and creation time, and the file stays version 1 until the next save

#### Scenario: Newer format refused

- **WHEN** the app opens a `training-calendar.json` with a format version above 2
- **THEN** it refuses to load it, tells the owner to update Activity Vault, and leaves the file unchanged
