# Synthetic Garmin Connect JSON fixtures

Made-up files in the shape of a Garmin Connect data export (ADR-017). No real data.

- One folder per export family, named like the folders under `DI_CONNECT/`.
- `1000001` stands for a numeric account ID. Every `userProfilePK`, `ownerId` and `userProfilePk` is fake, and the tests check that none of them reach the database.
- Overlapping windows: the two `sleepData.json` files share 2024-03-02 (one `UNCONFIRMED`, one `ENHANCED_CONFIRMED_FINAL`), and the two `HydrationLogFile_*.json` files share an entry on 2024-03-03.
- Missing optional fields: the 2024-03-03 sleep night has no `remSleepSeconds`, one abnormal heart-rate event has no threshold or device, and one training history row has no timestamp.
- Timestamps use both forms Garmin writes: ISO text and epoch milliseconds.
- `DI-Connect-User/user_profile.json` is not on the allowlist. The scanner must skip it.

File names that start with an email address are built by the tests at run time. The privacy check refuses any email address in a tracked file.
