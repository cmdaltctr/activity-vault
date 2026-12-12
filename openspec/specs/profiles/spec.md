# profiles Specification

## Purpose

Lets several people, each with one or more Garmin watches, keep their activities on the same Mac without their data mixing.

## Requirements

### Requirement: Profile picker at launch

The app SHALL open on a profile picker that shows one tile per profile and an "Add profile" tile. Choosing a tile SHALL open that profile.

#### Scenario: Profiles exist

- **WHEN** the app starts and two profiles exist
- **THEN** the picker shows two profile tiles and an "Add profile" tile

#### Scenario: First launch

- **WHEN** the app starts and no profile exists
- **THEN** the picker shows only the "Add profile" tile and a short line that explains what a profile is

### Requirement: Create a profile

The user SHALL be able to create a profile with a name of 1 to 40 characters and a colour from a fixed palette. The app SHALL remove spaces at the start and end of the name. Profile names SHALL be unique, ignoring case.

#### Scenario: Valid name

- **WHEN** the user adds a profile called "Alex" with the colour blue
- **THEN** a new tile called "Alex" in blue appears on the picker

#### Scenario: Duplicate name

- **WHEN** the user adds a profile called "alex" and "Alex" already exists
- **THEN** the app refuses and says the name is already used

#### Scenario: Name with spaces

- **WHEN** the user adds a profile called " Sam "
- **THEN** the tile is called "Sam"

### Requirement: Rename a profile

The user SHALL be able to change a profile's name and colour. The new name SHALL follow the same rules as a new profile. Renaming SHALL NOT change or move any activity data.

#### Scenario: Rename keeps data

- **WHEN** the user renames "Alex" to "Me"
- **THEN** the tile shows "Me" and the profile still shows all its activities

#### Scenario: Rename to a used name

- **WHEN** the user renames "Me" to "sam" and "Sam" already exists
- **THEN** the app refuses and says the name is already used

### Requirement: Delete a profile

The user SHALL be able to delete a profile only after typing its name to confirm. Deleting SHALL move the profile's folder to the macOS Bin, so it can be restored.

#### Scenario: Confirmed delete

- **WHEN** the user deletes "Test" and types "Test" to confirm
- **THEN** the tile disappears and the profile folder is in the Bin

#### Scenario: Wrong confirmation

- **WHEN** the user types a different name in the confirmation box
- **THEN** the delete button stays disabled

#### Scenario: Delete the open profile

- **WHEN** the user deletes the profile that is open
- **THEN** the app closes the profile's database first, moves its folder to the Bin, and returns to the picker

### Requirement: Separate storage per profile

Each profile SHALL have its own database and its own archive of original files. No query, import or delete in one profile SHALL read or change another profile's data.

#### Scenario: Isolation

- **WHEN** the user imports 10 activities into profile A
- **THEN** profile B still shows the same activities as before the import

### Requirement: Watches belong to a profile

The app SHALL record the unit ID and model name of each watch imported into a profile. A watch SHALL belong to at most one profile.

#### Scenario: First import from a watch

- **WHEN** the user imports from a Fenix 3 HR into profile A for the first time
- **THEN** profile A lists the Fenix 3 HR as one of its watches

#### Scenario: Watch already owned by another profile

- **WHEN** the user tries to import a watch owned by profile A into profile B
- **THEN** the app warns that the watch belongs to profile A and asks the user to confirm moving the watch to profile B before it imports

### Requirement: Switch profile

The user SHALL be able to return to the profile picker from any page in one action.

#### Scenario: Switch

- **WHEN** the user chooses "Switch profile" in the app header
- **THEN** the profile picker opens
