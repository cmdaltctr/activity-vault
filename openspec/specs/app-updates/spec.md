# app-updates Specification

## Purpose

Lets the owner ship a new version from GitHub, and lets every installed copy update itself safely on launch, so nobody else has to use Terminal or GitHub.

## Requirements

### Requirement: Check for updates on launch

On every launch, the app SHALL check the published release feed for a newer version. The check SHALL NOT block the profile picker, and a failed check (offline, feed down) SHALL be silent apart from a log line.

#### Scenario: Newer version exists

- **WHEN** the app starts and the feed lists a newer version
- **THEN** the app shows a small "Update available" notice with the new version number and its release notes

#### Scenario: Offline

- **WHEN** the app starts without internet
- **THEN** the profile picker opens normally and no error is shown

### Requirement: Install with one action

The user SHALL be able to install an update with one action ("Update and restart"). The app SHALL download the update, check its signature, replace itself and restart. The user SHALL also be able to choose "Later".

#### Scenario: Update and restart

- **WHEN** the user chooses "Update and restart"
- **THEN** the app shows download progress, restarts, and the new version number is shown in Settings

#### Scenario: Later

- **WHEN** the user chooses "Later"
- **THEN** the notice closes and appears again on the next launch

### Requirement: Only signed updates install

The app SHALL install an update only when its signature matches the public key built into the app. Otherwise it SHALL refuse the update and keep running the current version.

#### Scenario: Tampered download

- **WHEN** the downloaded update does not match its signature
- **THEN** the app shows "Update could not be verified" and does not install it

#### Scenario: Download fails

- **WHEN** the download stops part way
- **THEN** the app shows "Update failed" with "Try again", and the installed version keeps working

#### Scenario: App not in Applications

- **WHEN** the user runs the app from the disk image or another read-only location and chooses "Update and restart"
- **THEN** the app asks the user to move it to the Applications folder first and does not try to install

### Requirement: Updates never touch user data

An update SHALL NOT change, move or delete the profiles, databases or archives. If a new version needs a new database format, it SHALL rebuild the database from the archive and SHALL NOT change the archive.

#### Scenario: Data kept across update

- **WHEN** the app updates from one version to the next
- **THEN** every profile and activity is still present after the restart

### Requirement: Do not update during an import

The app SHALL NOT restart for an update while an import or a database rebuild is running. Once the user chooses "Update and restart", the app SHALL refuse to start a new import or rebuild until the update is done.

#### Scenario: Import running

- **WHEN** the user chooses "Update and restart" during an import
- **THEN** the app waits for the import to finish, then installs and restarts

#### Scenario: New import while an update waits

- **WHEN** an update is waiting for an import to finish and the user starts another import
- **THEN** the app refuses with "An update is being installed"

### Requirement: Show the installed version

Settings SHALL show the installed version and a "Check for updates" button.

#### Scenario: Manual check, up to date

- **WHEN** the user chooses "Check for updates" and no newer version exists
- **THEN** the app says "You have the latest version" and shows the version number
