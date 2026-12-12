# Spec Delta: training-calendar

## ADDED Requirements

### Requirement: Cross-process atomic calendar storage

Every read-modify-write operation on `profiles/<uuid>/training-calendar.json` SHALL serialise concurrent writers across processes (GUI app and `--mcp`) using an advisory exclusive lock on a sibling lock file (`training-calendar.lock`), and SHALL write via a unique sibling temporary filename (`training-calendar.<pid>.<uuid>.tmp`) with `sync_all()`, atomic rename, and parent directory `sync_all()`.

#### Scenario: Concurrent saves from two writers keep both changes

- **WHEN** two threads or processes concurrently create distinct workout templates or calendar entries for the same profile
- **THEN** neither write is lost, no temporary files remain, and `training-calendar.json` parses cleanly with both changes present

#### Scenario: Failed save leaves existing calendar intact

- **WHEN** writing the temporary file fails while saving a calendar update
- **THEN** the error is returned, the lock is released, and the previous `training-calendar.json` remains unchanged

### Requirement: Batch calendar schedule and unschedule operations

`vault-core::calendar` SHALL provide atomic batch operations to schedule a single template onto multiple `YYYY-MM-DD` dates (at least 1 and at most 60 dates per call) and to remove multiple calendar entries by ID. All dates and IDs SHALL be validated before modifying or saving `training-calendar.json`.

#### Scenario: Batch schedule rejects partial failures

- **WHEN** a batch schedule call includes two valid dates and one invalid date
- **THEN** the call fails with `invalid_input` and adds zero entries to `training-calendar.json`

#### Scenario: Batch unschedule rejects unknown entry IDs without partial deletion

- **WHEN** a batch unschedule call includes one existing entry ID and one unknown entry ID
- **THEN** the call fails with `not_found` and removes zero entries from `training-calendar.json`
