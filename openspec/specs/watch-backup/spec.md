# watch-backup Specification

## Purpose

Keeps a complete, verifiable copy of everything on a Garmin watch, so settings, sport profiles, locations, records and totals can be put back after a reset.

## Requirements

### Requirement: Take a snapshot

The user SHALL be able to take a snapshot of a plugged-in watch. A snapshot SHALL copy every file under `GARMIN/` into the profile, keep the folder structure, and write a SHA-256 manifest.

#### Scenario: Manual snapshot

- **WHEN** the user chooses "Back up watch" with the Fenix 3 HR plugged in
- **THEN** a new dated snapshot appears in the watch's backup list with its file count and size, and every file matches its manifest checksum

### Requirement: Snapshot is read-only for the watch

Taking a snapshot SHALL NOT write, rename or delete any file on the watch.

#### Scenario: Watch unchanged

- **WHEN** a snapshot finishes
- **THEN** every file on the watch has the same name, size and content as before

### Requirement: Automatic snapshot

The user SHALL be able to turn on "Back up when plugged in" per watch. When it is on, the app SHALL take a snapshot when that watch is mounted while its profile is open, at most once per day, without waiting for an import. A snapshot and an import SHALL NOT read the same watch at the same time. It SHALL be off by default.

#### Scenario: Plugged in twice in one day

- **WHEN** automatic backup is on and the watch is plugged in twice on the same day
- **THEN** only one snapshot is made that day

### Requirement: Verify a snapshot

The user SHALL be able to verify a snapshot. The app SHALL re-check every file against the manifest and report missing or changed files.

#### Scenario: Damaged snapshot

- **WHEN** one file in a snapshot was changed on disk
- **THEN** verification reports that file as changed and marks the snapshot "Damaged"

### Requirement: Restore only to the same model

The app SHALL offer restore only when the plugged-in watch has the same model as the snapshot. A different model SHALL be refused with the reason.

#### Scenario: Different model

- **WHEN** the user tries to restore a Fenix 3 HR snapshot to a Fenix 5S
- **THEN** the app refuses and says settings cannot move between models

### Requirement: Restore through NEWFILES

A restore SHALL copy only the files the user selects from these groups: settings, sport profiles, locations, records and totals. Folder and file names SHALL be matched ignoring letter case. It SHALL copy them into `GARMIN/NEWFILES` with no sub-folders, and only after the user confirms a summary that says current settings on the watch will be replaced. If a file with the same name is already waiting in `GARMIN/NEWFILES`, that group SHALL be refused.

#### Scenario: Restore settings

- **WHEN** the user restores settings and sport profiles and confirms
- **THEN** `SETTINGS.FIT` and the sport files are in `GARMIN/NEWFILES`, and the app tells the user to eject the watch so it can load them

#### Scenario: Snapshot fails verification

- **WHEN** the selected snapshot is marked "Damaged"
- **THEN** restore is refused until the user picks a verified snapshot

#### Scenario: Earlier restore not loaded yet

- **WHEN** `SETTINGS.FIT` from an earlier restore is still in `GARMIN/NEWFILES`
- **THEN** the settings group is refused with "Eject the watch to load the earlier restore first"

#### Scenario: Update waiting

- **WHEN** an app update is waiting to install and the user starts a restore
- **THEN** the app refuses with "An update is being installed"

### Requirement: Restore activities (experimental)

The user SHALL be able to copy selected archived activities back to the watch through `GARMIN/NEWFILES`. The option SHALL be labelled experimental and SHALL skip activities already on the watch, matched by SHA-256 checksum. Files SHALL be written with short watch-safe names.

#### Scenario: Activity already on the watch

- **WHEN** the user restores an activity whose file is still in `GARMIN/ACTIVITY`
- **THEN** that activity is skipped and reported as "already on watch"

### Requirement: Download a watch snapshot

The user SHALL be able to export any saved watch snapshot as a `.zip` archive through a native save dialog. The exported `.zip` SHALL hold the snapshot's `GARMIN/` tree, `SHA256SUMS`, and `snapshot.json`, written atomically.

#### Scenario: Export snapshot zip

- **WHEN** the user chooses "Download" on a snapshot and picks a save location
- **THEN** a `.zip` archive is written with the complete snapshot tree and manifests

### Requirement: Sync backups and archives with iCloud Drive

The user SHALL be able to sync `profiles.json`, SHA-256 activity archives, and verified watch snapshots with `~/Library/Mobile Documents/com~apple~CloudDocs/Activity Vault/` using an Activity Vault folder icon. Live SQLite databases SHALL NOT be synced; profiles pulling new archives SHALL prompt for database rebuild.

#### Scenario: Two-way sync and rebuild prompt

- **WHEN** the user triggers "Sync with iCloud" on a Mac while iCloud Drive is available and no update is queued
- **THEN** missing archives, verified snapshots, and profiles sync both ways without touching `activities.db`, pulled profiles default to `agentAccess: "off"`, and any profile receiving new archives prompts for Rebuild database

#### Scenario: iCloud Drive unavailable

- **WHEN** iCloud Drive is not signed in or its Drive folder does not exist on the Mac
- **THEN** sync refuses cleanly without modifying local profiles or backups
