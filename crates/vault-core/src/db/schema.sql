-- Activity Vault profile database (design D3, ADR-004).
-- The version lives in PRAGMA user_version (SCHEMA_VERSION in schema.rs). There are no
-- migrations: any change here raises SCHEMA_VERSION and the user rebuilds from the archive.
-- Privacy: positions (latitude, longitude, route bounds) live only in `streams`.
-- `activities` and `laps` never hold coordinates or place names (AGENTS.md section 7).
-- Units: metres, seconds, metres per second, beats per minute, kilocalories.
-- Times: Unix seconds (UTC).

-- Recording devices. Serial 0 stands for "no serial in the file".
CREATE TABLE devices (
  serial INTEGER PRIMARY KEY NOT NULL CHECK (serial BETWEEN 0 AND 4294967295),
  product TEXT
);

-- Every file hash the profile has seen, whatever happened to it. Only `imported` files
-- are in the archive. `source_name` is the file name only, never a full path.
CREATE TABLE files (
  sha256 TEXT PRIMARY KEY NOT NULL
    CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
  source_name TEXT NOT NULL,
  size INTEGER NOT NULL CHECK (size >= 0),
  status TEXT NOT NULL
    CHECK (status IN ('imported', 'not_activity', 'duplicate_activity', 'damaged')),
  seen_at INTEGER NOT NULL
) WITHOUT ROWID;

-- One row per activity. (device_serial, time_created) is the duplicate-activity key.
-- Local start time is start_time_utc + utc_offset_s. A distance of 0 is stored as NULL.
CREATE TABLE activities (
  id INTEGER PRIMARY KEY,
  file_sha256 TEXT NOT NULL UNIQUE REFERENCES files (sha256),
  device_serial INTEGER NOT NULL REFERENCES devices (serial),
  time_created INTEGER NOT NULL,
  sport TEXT NOT NULL CHECK (sport <> ''),
  sub_sport TEXT,
  start_time_utc INTEGER NOT NULL,
  utc_offset_s INTEGER NOT NULL,
  offset_estimated INTEGER NOT NULL CHECK (offset_estimated IN (0, 1)),
  distance REAL CHECK (distance > 0),
  elapsed_time REAL,
  moving_time REAL,
  ascent REAL,
  descent REAL,
  avg_heart_rate INTEGER,
  max_heart_rate INTEGER,
  calories INTEGER,
  avg_speed REAL,
  max_speed REAL,
  pool_length REAL,
  num_lengths INTEGER,
  UNIQUE (device_serial, time_created)
);

CREATE INDEX activities_start_time ON activities (start_time_utc);
CREATE INDEX activities_sport_start_time ON activities (sport, start_time_utc);

-- Lap summaries, numbered from 0 in file order. No coordinates.
CREATE TABLE laps (
  activity_id INTEGER NOT NULL REFERENCES activities (id) ON DELETE CASCADE,
  lap_index INTEGER NOT NULL CHECK (lap_index >= 0),
  start_time_utc INTEGER NOT NULL,
  elapsed_time REAL,
  moving_time REAL,
  distance REAL,
  avg_speed REAL,
  max_speed REAL,
  avg_heart_rate INTEGER,
  max_heart_rate INTEGER,
  ascent REAL,
  descent REAL,
  calories INTEGER,
  PRIMARY KEY (activity_id, lap_index)
) WITHOUT ROWID;

-- One row per activity: the column arrays of `Streams` as JSON, deflate-compressed
-- (encode_streams). The route bounds are NULL when the activity has no positions.
CREATE TABLE streams (
  activity_id INTEGER PRIMARY KEY REFERENCES activities (id) ON DELETE CASCADE,
  sample_count INTEGER NOT NULL CHECK (sample_count >= 0),
  data BLOB NOT NULL,
  min_lat REAL,
  max_lat REAL,
  min_lon REAL,
  max_lon REAL
);
