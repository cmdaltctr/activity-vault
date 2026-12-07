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
  timer_time REAL,
  ascent REAL,
  descent REAL,
  min_altitude REAL,
  max_altitude REAL,
  avg_heart_rate INTEGER,
  max_heart_rate INTEGER,
  calories INTEGER,
  avg_speed REAL,
  max_speed REAL,
  avg_cadence INTEGER,
  max_cadence INTEGER,
  steps INTEGER,
  avg_power INTEGER,
  max_power INTEGER,
  aerobic_training_effect REAL,
  anaerobic_training_effect REAL,
  hr_zones_json TEXT,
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
  timer_time REAL,
  distance REAL,
  avg_speed REAL,
  max_speed REAL,
  avg_gap REAL,
  avg_heart_rate INTEGER,
  max_heart_rate INTEGER,
  ascent REAL,
  descent REAL,
  calories INTEGER,
  avg_power INTEGER,
  avg_cadence INTEGER,
  PRIMARY KEY (activity_id, lap_index)
) WITHOUT ROWID;

-- Best efforts computed per activity during FIT normalisation. No coordinates.
CREATE TABLE activity_efforts (
  activity_id INTEGER NOT NULL REFERENCES activities (id) ON DELETE CASCADE,
  sport_group TEXT NOT NULL CHECK (sport_group IN ('running', 'cycling', 'pool_swimming', 'strength')),
  category TEXT NOT NULL,
  duration_s REAL,
  distance_m REAL,
  value REAL NOT NULL,
  PRIMARY KEY (activity_id, sport_group, category)
) WITHOUT ROWID;

CREATE INDEX activity_efforts_lookup ON activity_efforts (sport_group, category);

-- Daily wellness summaries decoded from monitoring FIT files. No coordinates.
CREATE TABLE monitoring_days (
  local_date TEXT PRIMARY KEY NOT NULL CHECK (length(local_date) = 10),
  steps INTEGER CHECK (steps >= 0),
  distance_m REAL CHECK (distance_m >= 0),
  resting_hr INTEGER CHECK (resting_hr BETWEEN 20 AND 250),
  min_hr INTEGER CHECK (min_hr BETWEEN 20 AND 250),
  max_hr INTEGER CHECK (max_hr BETWEEN 20 AND 250),
  source_sha256 TEXT REFERENCES files (sha256) ON DELETE SET NULL
) WITHOUT ROWID;

-- Intraday heart-rate samples decoded from monitoring FIT files. No coordinates.
CREATE TABLE monitoring_hr_samples (
  local_date TEXT NOT NULL CHECK (length(local_date) = 10),
  minute_of_day INTEGER NOT NULL CHECK (minute_of_day BETWEEN 0 AND 1439),
  heart_rate INTEGER NOT NULL CHECK (heart_rate BETWEEN 20 AND 250),
  PRIMARY KEY (local_date, minute_of_day)
) WITHOUT ROWID;

-- Hourly step buckets decoded from monitoring FIT files. No coordinates.
CREATE TABLE monitoring_step_buckets (
  local_date TEXT NOT NULL CHECK (length(local_date) = 10),
  hour_of_day INTEGER NOT NULL CHECK (hour_of_day BETWEEN 0 AND 23),
  steps INTEGER NOT NULL CHECK (steps >= 0),
  PRIMARY KEY (local_date, hour_of_day)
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
