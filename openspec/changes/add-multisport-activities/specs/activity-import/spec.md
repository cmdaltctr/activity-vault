## ADDED Requirements

### Requirement: One activity per session

The app SHALL store one activity for each Session message in a FIT activity file, in session start-time order, each with its own sport, start time, totals, laps, time series, heart-rate zones and best efforts. A file with one session SHALL give the same activity as before this change. Every activity of a file SHALL share the file's watch serial number, file creation time and recording device.

#### Scenario: Triathlon file

- **WHEN** the user imports a synthetic triathlon file with five sessions (open-water swim, transition, cycling, transition, running)
- **THEN** five activities are stored in that order, each with the sport, distance and time of its own session

#### Scenario: Single-session file unchanged

- **WHEN** the user rebuilds a profile whose archive holds only single-session files
- **THEN** every activity has the same sport, totals, laps, time series, zones and best efforts as before the rebuild

#### Scenario: Leg totals match leg laps

- **WHEN** the cycling leg of a triathlon file is stored
- **THEN** its distance and time are the cycling session's, and its laps and time series hold only the cycling leg

#### Scenario: Session without a start time

- **WHEN** a file has two sessions and one of them has no start time
- **THEN** the file is reported as damaged and no activity from it is stored

### Requirement: Assign records to sessions by time

In a file with two or more sessions, a record SHALL belong to a session when its timestamp is at or after the session start, at or before its end (start plus total elapsed time), and before the next session's start. Records outside every session SHALL NOT be stored. The split SHALL NOT depend on message order in the file.

#### Scenario: Sample on a boundary

- **WHEN** a record's timestamp equals the start of the bike session and the end of the transition before it
- **THEN** the record is stored in the bike activity only

#### Scenario: Summary-first and summary-last files

- **WHEN** the same synthetic triathlon is encoded once with summaries first and once with summaries last
- **THEN** both files give the same activities, laps and time series

#### Scenario: Records in a gap between legs

- **WHEN** a file has records between the end of one session and the start of the next
- **THEN** those records are in neither activity, and the archived file still holds them

### Requirement: Assign laps to sessions

In a file with two or more sessions, the app SHALL assign laps by each session's first lap index and lap count when every session has valid, non-overlapping values. Otherwise it SHALL place each lap by its start time with the same time rule as records.

#### Scenario: Laps with lap indices

- **WHEN** the bike session of a triathlon has first lap index 3 and lap count 4
- **THEN** the cycling activity holds the fourth to seventh laps of the file, numbered 1 to 4

#### Scenario: Laps without lap indices

- **WHEN** a multisport file's sessions have no first lap index or lap count
- **THEN** each lap is stored with the session whose time span holds the lap's start time

### Requirement: Heart-rate zones per leg

For an activity from a multi-session file, the app SHALL take heart-rate zones only from the zone message that refers to that session, then from that session's own zone times, then from that leg's heart-rate samples. It SHALL NOT use another session's or a lap's zone data.

#### Scenario: Zones of the run leg

- **WHEN** a triathlon file has a zone message for each session
- **THEN** the running activity's zones are the times from the running session's zone message

### Requirement: All legs of a file in one transaction

The app SHALL store all activities of a file, with the file's record, in one database transaction after the original file is archived and verified. If any activity of the file cannot be stored, the app SHALL store none of them.

#### Scenario: One leg is refused

- **WHEN** the third of five activities of a file fails to store
- **THEN** no activity from that file is in the database, the file is reported as failed, and a later import or rebuild can store it

## MODIFIED Requirements

### Requirement: Skip duplicate activities

The app SHALL skip a file whose watch serial number and file creation time match an activity already in the profile, even when the file bytes differ. The check SHALL apply to the whole file: a skipped file adds none of its activities.

#### Scenario: Same activity from watch and Garmin Connect

- **WHEN** an activity was imported from the watch and the same activity is later imported from a Garmin Connect export
- **THEN** the second copy is skipped and reported as a duplicate activity

#### Scenario: Same multisport file from a second source

- **WHEN** a triathlon was imported from the watch as five activities and the same recording is later imported from a Garmin Connect export
- **THEN** the second copy is skipped as one duplicate file and the profile still has five activities from it

### Requirement: Import progress and summary

During an import the app SHALL show progress as "files done of total". At the end it SHALL show the counts of imported, duplicate, not an activity and failed files. When the imported files hold a different number of activities than files, the summary SHALL also show the number of activities stored.

#### Scenario: Summary

- **WHEN** an import of 72 files finishes
- **THEN** the app shows a summary such as "72 imported, 0 duplicates, 0 not an activity, 0 failed"

#### Scenario: Summary with a multisport file

- **WHEN** an import of one triathlon file with five sessions finishes
- **THEN** the summary says one file was imported and five activities were stored

### Requirement: Rebuild from the archive

The user SHALL be able to rebuild a profile's database from its archive of original files. After a rebuild, the activity list SHALL match the archive, with one activity per session of each archived activity file. The rebuild result SHALL show the number of original files read and, for each outcome, the number of files, which together SHALL add up to the files read, and SHALL show the number of activities stored on its own line.

#### Scenario: Rebuild

- **WHEN** the user chooses "Rebuild database" in profile settings and confirms
- **THEN** the app creates a new database from every archived file, replaces the old one only after the rebuild succeeds, and shows the same activity count as the archive

#### Scenario: Rebuild fails

- **WHEN** a rebuild stops because of an error or the user cancels it
- **THEN** the old database is still in use, unchanged, and no partial database is left

#### Scenario: Database from an older version

- **WHEN** the app opens a profile whose database format is older than the app expects
- **THEN** the app explains that the database must be rebuilt and offers "Rebuild database"

#### Scenario: Multisport file imported before the update

- **WHEN** a profile imported a triathlon file as one activity before this change, and the owner rebuilds after updating
- **THEN** the rebuilt database holds five activities from that file, and the result shows 1 activity file and 5 activities for it
