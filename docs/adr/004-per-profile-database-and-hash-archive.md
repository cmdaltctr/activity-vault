# ADR-004: One database and one hash-named archive per profile

- **Date:** 2026-12-05
- **Status:** Accepted
- **Deciders:** Project owner

## Context

Several people in one household share a Mac, and each owns a watch.
Original `.FIT` files are the source of truth. The database must always be rebuildable from them.
Importing the same file or activity twice must add nothing. Positions show where people live, so they need one place that can be blocked (ADR-008).

## Decision

**Layout** (in `~/Library/Application Support/dev.activityvault.desktop/`):

```
profiles.json                                  # written as .tmp, fsync, rename
profiles/<uuid>/activities.db
profiles/<uuid>/archive/<sha[0..2]>/<sha256>.fit
```

- Profile folders use a random UUID, so a rename changes only `profiles.json`.
- The archive path depends only on the SHA-256 of the file. The file is copied as `.tmp`, fsynced, re-hashed and renamed before any parsed data is stored. A repeat copy is harmless.
- **Tables:** `devices`, `files` (every seen hash, with status `imported`, `not_activity`, `duplicate_activity` or `damaged`), `activities` (`UNIQUE(device_serial, time_created)`, both `NOT NULL`), `laps`, `streams`.
- **Duplicates:** first the file hash in `files`, then `(device_serial, time_created)`. A missing serial is stored as 0. A missing `time_created` falls back to the session start time.
- **`streams` format:** one row per activity. Column arrays (time, distance, lat, lon, altitude, heart rate, speed, cadence, temperature) are stored as JSON, compressed with deflate. The values are never queried in SQL.
- **Positions only in `streams`**, including the route bounds. `activities` and `laps` never hold coordinates or place names.

## Consequences

### Positive

- Profiles are isolated: delete one folder and nothing else changes.
- Losing or corrupting the database loses nothing. Rebuild reads the archive.
- One row per activity loads a 5,000-sample page in one read. It is about 10 times smaller (estimate, UNVERIFIED).
- Blocking the `streams` table hides every position from agents.

### Negative

- Stream values cannot be filtered or summed in SQL. Totals use `activities` only, so this is not needed now.
- Statuses of non-imported files are lost in a rebuild. The next watch check re-hashes and records them again.

### Neutral

- A format change to `streams` is a rebuild, not a migration.

## Alternatives Considered

| Option                                                | Rejected because                                                                |
| ----------------------------------------------------- | ------------------------------------------------------------------------------- |
| **One shared database with a `profile_id` column**    | Weaker isolation. A query bug could leak another person's data.                 |
| **One row per sample**                                | About 5,000 rows per activity, slower to load and much larger.                  |
| **Archive named by date or original file name**       | Names collide across watches and exports. A hash name is unique and idempotent. |
| **Coordinates in `activities` (start point, bounds)** | Agents could read positions without `streams` access.                           |

## References

- [Research and approved stack](../research.md), section 3
- [Design D2, D3 and D6](../../openspec/changes/add-mvp-activity-vault/design.md)
- `AGENTS.md` sections 2 and 7
- [ADR-002](./002-sqlite-over-turso.md), [ADR-008](./008-stdio-mcp-mode.md)
