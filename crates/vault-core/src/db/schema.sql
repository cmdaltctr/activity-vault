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

-- One row per activity: one per session (leg) of a FIT file, numbered from 0 in start-time
-- order (schema v4, ADR-028). The legs of one file share file_sha256, device_serial,
-- time_created and multisport. (device_serial, time_created) is the duplicate-activity key
-- of a file; session_index tells its legs apart. multisport is NULL for a single-session
-- file and the same kind on every leg of a multi-session file.
-- Local start time is start_time_utc + utc_offset_s. A distance of 0 is stored as NULL.
CREATE TABLE activities (
  id INTEGER PRIMARY KEY,
  file_sha256 TEXT NOT NULL REFERENCES files (sha256),
  session_index INTEGER NOT NULL CHECK (session_index >= 0),
  multisport TEXT CHECK (multisport IN ('triathlon', 'duathlon', 'multisport')),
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
  UNIQUE (file_sha256, session_index),
  UNIQUE (device_serial, time_created, session_index)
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

-- Garmin Connect JSON export tables (schema v3, ADR-017). None holds coordinates, route
-- bounds or place names. `source_sha256` is the archived JSON file a row came from. When
-- two files hold the same key, a fixed rule picks the row (vault-core import/garmin_json),
-- so any import or rebuild order gives the same rows. Dates are `YYYY-MM-DD` as Garmin
-- writes them; times ending in `_utc` are Unix seconds.

-- One row per night, keyed by Garmin's calendar date (the day the sleep ends).
CREATE TABLE sleep_nights (
  calendar_date TEXT PRIMARY KEY NOT NULL CHECK (length(calendar_date) = 10),
  sleep_start_utc INTEGER,
  sleep_end_utc INTEGER,
  deep_sleep_s INTEGER CHECK (deep_sleep_s >= 0),
  light_sleep_s INTEGER CHECK (light_sleep_s >= 0),
  rem_sleep_s INTEGER CHECK (rem_sleep_s >= 0),
  awake_sleep_s INTEGER CHECK (awake_sleep_s >= 0),
  unmeasurable_s INTEGER CHECK (unmeasurable_s >= 0),
  confirmation_type TEXT,
  retro INTEGER NOT NULL CHECK (retro IN (0, 1)),
  source_sha256 TEXT NOT NULL REFERENCES files (sha256)
) WITHOUT ROWID;

-- Abnormal heart-rate alerts.
CREATE TABLE abnormal_hr_events (
  event_utc INTEGER NOT NULL,
  hr_value INTEGER NOT NULL CHECK (hr_value BETWEEN 20 AND 250),
  calendar_date TEXT NOT NULL CHECK (length(calendar_date) = 10),
  threshold_value INTEGER CHECK (threshold_value BETWEEN 20 AND 250),
  device_serial INTEGER CHECK (device_serial BETWEEN 0 AND 4294967295),
  source_sha256 TEXT NOT NULL REFERENCES files (sha256),
  PRIMARY KEY (event_utc, hr_value)
) WITHOUT ROWID;

CREATE INDEX abnormal_hr_events_date ON abnormal_hr_events (calendar_date);

-- VO2 Max per activity or day. `timestamp_utc` is 0 when the export has no time.
CREATE TABLE vo2_max_records (
  calendar_date TEXT NOT NULL CHECK (length(calendar_date) = 10),
  sport TEXT NOT NULL CHECK (sport <> ''),
  timestamp_utc INTEGER NOT NULL,
  sub_sport TEXT,
  vo2_max REAL NOT NULL CHECK (vo2_max > 0),
  garmin_activity_id INTEGER,
  source_sha256 TEXT NOT NULL REFERENCES files (sha256),
  PRIMARY KEY (calendar_date, sport, timestamp_utc)
) WITHOUT ROWID;

CREATE INDEX vo2_max_records_sport_date ON vo2_max_records (sport, calendar_date);

-- Max MET, VO2 Max and fitness age per day and sport.
CREATE TABLE max_met_metrics (
  calendar_date TEXT NOT NULL CHECK (length(calendar_date) = 10),
  sport TEXT NOT NULL CHECK (sport <> ''),
  vo2_max REAL CHECK (vo2_max > 0),
  max_met REAL CHECK (max_met > 0),
  max_met_category TEXT,
  fitness_age INTEGER CHECK (fitness_age BETWEEN 0 AND 150),
  fitness_age_description TEXT,
  calibrated INTEGER NOT NULL CHECK (calibrated IN (0, 1)),
  source_sha256 TEXT NOT NULL REFERENCES files (sha256),
  PRIMARY KEY (calendar_date, sport)
) WITHOUT ROWID;

-- Training status and weekly load against the optimal load tunnel.
CREATE TABLE training_history (
  calendar_date TEXT NOT NULL CHECK (length(calendar_date) = 10),
  sport TEXT NOT NULL CHECK (sport <> ''),
  timestamp_utc INTEGER NOT NULL,
  sub_sport TEXT,
  training_status TEXT,
  fitness_level_trend TEXT,
  load_level_trend TEXT,
  weekly_load_sum REAL CHECK (weekly_load_sum >= 0),
  load_tunnel_min REAL CHECK (load_tunnel_min >= 0),
  load_tunnel_max REAL CHECK (load_tunnel_max >= 0),
  source_sha256 TEXT NOT NULL REFERENCES files (sha256),
  PRIMARY KEY (calendar_date, sport, timestamp_utc)
) WITHOUT ROWID;

CREATE INDEX training_history_sport_date ON training_history (sport, calendar_date);

-- Hydration entries. `value_ml` may be negative: Garmin logs an undone cup as -volume.
-- Missing key parts are '' or 0, so the key never holds NULL.
CREATE TABLE hydration_logs (
  calendar_date TEXT NOT NULL CHECK (length(calendar_date) = 10),
  timestamp_local TEXT NOT NULL,
  hydration_source TEXT NOT NULL,
  garmin_activity_id INTEGER NOT NULL,
  value_ml REAL NOT NULL,
  estimated_sweat_loss_ml REAL CHECK (estimated_sweat_loss_ml >= 0),
  measured_sweat_loss_ml REAL CHECK (measured_sweat_loss_ml >= 0),
  capped INTEGER NOT NULL CHECK (capped IN (0, 1)),
  source_sha256 TEXT NOT NULL REFERENCES files (sha256),
  PRIMARY KEY (calendar_date, timestamp_local, hydration_source, garmin_activity_id)
) WITHOUT ROWID;

-- Shoes, bikes and other gear.
CREATE TABLE gear (
  gear_key TEXT PRIMARY KEY NOT NULL CHECK (gear_key <> ''),
  display_name TEXT,
  make_name TEXT,
  model_name TEXT,
  gear_type TEXT,
  status TEXT,
  date_begin TEXT,
  date_end TEXT,
  max_distance_m REAL CHECK (max_distance_m >= 0),
  reported_distance_m REAL CHECK (reported_distance_m >= 0),
  reported_activities INTEGER CHECK (reported_activities >= 0),
  source_sha256 TEXT NOT NULL REFERENCES files (sha256)
) WITHOUT ROWID;

-- Saved workouts. `steps_json` is a typed step tree with no account fields.
CREATE TABLE imported_workouts (
  workout_key TEXT PRIMARY KEY NOT NULL CHECK (workout_key <> ''),
  name TEXT NOT NULL,
  sport TEXT,
  description TEXT,
  estimated_duration_s REAL CHECK (estimated_duration_s >= 0),
  estimated_distance_m REAL CHECK (estimated_distance_m >= 0),
  updated_date TEXT,
  steps_json TEXT NOT NULL,
  source_sha256 TEXT NOT NULL REFERENCES files (sha256)
) WITHOUT ROWID;

-- Training plans. `sessions_json` lists dated sessions with no account fields.
CREATE TABLE imported_training_plans (
  plan_key TEXT PRIMARY KEY NOT NULL CHECK (plan_key <> ''),
  name TEXT NOT NULL,
  plan_type TEXT,
  sport TEXT,
  start_date TEXT,
  end_date TEXT,
  status TEXT,
  sessions_json TEXT NOT NULL,
  source_sha256 TEXT NOT NULL REFERENCES files (sha256)
) WITHOUT ROWID;

-- Weekly training reports. `summary_json` holds the report's other numbers only.
CREATE TABLE weekly_training_reports (
  week_start_date TEXT PRIMARY KEY NOT NULL CHECK (length(week_start_date) = 10),
  week_end_date TEXT,
  activity_count INTEGER CHECK (activity_count >= 0),
  distance_m REAL CHECK (distance_m >= 0),
  duration_s REAL CHECK (duration_s >= 0),
  calories INTEGER CHECK (calories >= 0),
  summary_json TEXT NOT NULL,
  source_sha256 TEXT NOT NULL REFERENCES files (sha256)
) WITHOUT ROWID;
