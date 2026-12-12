# activity-import Specification

## Purpose

Gets activity files off Garmin watches and out of Garmin exports into a permanent local archive, without loss and without duplicates.

## Requirements

### Requirement: Detect a plugged-in watch

While a profile is open, the app SHALL detect a mounted volume that contains `GARMIN/ACTIVITY` within 5 seconds of it mounting, and show its model name and the number of activity files that are not yet imported.

#### Scenario: Known watch plugged in

- **WHEN** the Fenix 3 HR owned by the open profile is mounted
- **THEN** a banner shows "fenix 3 HR: 4 new activities" with an "Import" button

#### Scenario: Nothing new

- **WHEN** a watch is mounted and all its activity files are already imported
- **THEN** the banner shows "Up to date" and no "Import" button

#### Scenario: Watch removed

- **WHEN** the watch is unmounted
- **THEN** the banner disappears

#### Scenario: macOS denies access to the watch

- **WHEN** macOS refuses the app access to the mounted watch
- **THEN** the banner says that access was denied and tells the user to allow "Removable Volumes" for Activity Vault in System Settings > Privacy & Security

### Requirement: Identify the watch without changing it

The app SHALL read the watch model and unit ID from `GARMIN/GarminDevice.xml`. The app SHALL only read from the watch and SHALL NOT write, rename or delete any file on it.

#### Scenario: Read-only access

- **WHEN** an import from the watch finishes
- **THEN** every file on the watch has the same name, size and content as before the import

### Requirement: Import from a folder or zip

The user SHALL be able to choose a folder or a `.zip` file to import. The app SHALL find `.fit` files in any letter case, inside sub-folders and inside zips nested in the chosen zip.

#### Scenario: Garmin Connect export

- **WHEN** the user chooses a Garmin Connect export zip that holds nested zips of `.fit` files
- **THEN** the app finds and imports the activity files inside the nested zips

#### Scenario: No files found

- **WHEN** the chosen folder has no `.fit` files
- **THEN** the app says no activity files were found and imports nothing

### Requirement: Safe zip extraction

The app SHALL extract zips only inside its own temporary folder. It SHALL skip any entry whose path points outside that folder. It SHALL stop with a clear error when a zip is nested more than 3 levels deep, holds more than 50,000 entries, or would extract to more than 4 GB. It SHALL delete the temporary folder after the import and any leftover temporary folders at launch.

#### Scenario: Path traversal entry

- **WHEN** a zip holds an entry named `../../evil.fit`
- **THEN** the entry is skipped, no file is written outside the temporary folder, and the other entries are imported

#### Scenario: Too deeply nested

- **WHEN** a zip holds zips nested 4 levels deep
- **THEN** the import stops with "This zip is nested too deeply" and nothing from it is stored

### Requirement: Archive the original file first

For each new file, the app SHALL copy the original bytes into the profile archive and confirm the copy by its SHA-256 checksum before it stores any parsed data. The archived file SHALL NOT be changed afterwards.

#### Scenario: Checksum confirmed

- **WHEN** a file is imported
- **THEN** the archived copy has the same SHA-256 checksum as the source file

#### Scenario: Copy fails

- **WHEN** the disk is full during a copy
- **THEN** that file is reported as failed, no partial copy is left in the archive, and no data for it is stored in the database

### Requirement: Skip duplicate files

The app SHALL skip a file whose SHA-256 checksum the profile has already seen, whether that file was imported or skipped. The app SHALL record the checksum of every file it skips as a duplicate activity, not an activity, or damaged, without copying the file to the archive.

#### Scenario: Same file twice

- **WHEN** the user imports the same watch twice without new activities
- **THEN** the second import reports 0 imported and N skipped as duplicates, and the activity count does not change

#### Scenario: Skipped watch file is not new again

- **WHEN** a watch file was skipped as a duplicate activity and the watch is plugged in again
- **THEN** the banner does not count that file as new

### Requirement: Skip duplicate activities

The app SHALL skip a file whose watch serial number and file creation time match an activity already in the profile, even when the file bytes differ.

#### Scenario: Same activity from watch and Garmin Connect

- **WHEN** an activity was imported from the watch and the same activity is later imported from a Garmin Connect export
- **THEN** the second copy is skipped and reported as a duplicate activity

### Requirement: Import only activity files

The app SHALL import files whose FIT file type is "activity". It SHALL skip other FIT files, such as settings or daily monitoring, and report them as "not an activity".

#### Scenario: Settings file in a folder

- **WHEN** the chosen folder holds one activity file and one settings file
- **THEN** one activity is imported and one file is reported as "not an activity"

### Requirement: Damaged files do not stop an import

If a file fails its integrity check or cannot be read, the app SHALL report that file as failed with the reason and SHALL continue with the other files.

#### Scenario: One damaged file

- **WHEN** a folder holds 10 activity files and one of them is damaged
- **THEN** 9 are imported and the summary lists the damaged file and its reason

### Requirement: Import progress and summary

During an import the app SHALL show progress as "files done of total". At the end it SHALL show the counts of imported, duplicate, not an activity and failed files.

#### Scenario: Summary

- **WHEN** an import of 72 files finishes
- **THEN** the app shows a summary such as "72 imported, 0 duplicates, 0 not an activity, 0 failed"

### Requirement: Store activity data

For each imported activity the app SHALL store its sport, start time, the time-zone offset at the start, distance, elapsed and moving time, ascent, descent, average and maximum heart rate, calories, laps, and the time series of position, altitude, heart rate, speed, cadence and temperature, where the file contains them. Positions SHALL be stored only in the time series, never in activity or lap summaries.

#### Scenario: Activity without GPS

- **WHEN** an indoor activity with heart rate and no position is imported
- **THEN** it is stored with its heart-rate series and no route

### Requirement: Rebuild from the archive

The user SHALL be able to rebuild a profile's database from its archive of original files. After a rebuild, the activity list SHALL match the archive.

#### Scenario: Rebuild

- **WHEN** the user chooses "Rebuild database" in profile settings and confirms
- **THEN** the app creates a new database from every archived file, replaces the old one only after the rebuild succeeds, and shows the same activity count as the archive

#### Scenario: Rebuild fails

- **WHEN** a rebuild stops because of an error or the user cancels it
- **THEN** the old database is still in use, unchanged, and no partial database is left

#### Scenario: Database from an older version

- **WHEN** the app opens a profile whose database format is older than the app expects
- **THEN** the app explains that the database must be rebuilt and offers "Rebuild database"
