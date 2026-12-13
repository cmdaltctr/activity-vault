//! Saves the parsed activities of one file after it is archived (task 5.4, design D2;
//! multisport legs: ADR-028, design D5).
//!
//! The UI decodes each new file and sends its legs, one [`ParsedActivity`] per session
//! (one for most files); Rust then:
//!
//! 1. skips a file whose hash the profile has seen with any status ("duplicate file");
//! 2. refuses source bytes that no longer hash to the hash found at scan time, and legs
//!    that do not belong together ([`check_legs`]);
//! 3. records a file whose `(device_serial, time_created)` is already stored as
//!    `duplicate_activity`, with no archive copy. The check is per file: a skipped file
//!    adds none of its legs;
//! 4. writes and verifies the archive copy;
//! 5. stores the `files` row and every leg's `devices`, `activities`, `laps` and `streams`
//!    rows in one transaction, only after the archive copy is confirmed.
//!
//! If step 5 fails, no leg is stored and the archived file stays. It is valid, and a later
//! import or a rebuild picks it up. Files that cannot be decoded go to [`record_skipped`]
//! instead.

use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use ts_rs::TS;

pub use super::save_monitoring::save_monitoring;
use crate::archive::{check_sha256, seen_status, sha256_hex, write_archive};
use crate::domain::{FileStatus, MultisportKind, ParsedActivity, Streams};
use crate::{Error, Result, db};

/// One source file as the import runner has it, read again just before saving.
#[derive(Debug, Clone, Copy)]
pub struct SourceFile<'a> {
    /// The SHA-256 the scan found for this file (lower-case hex). The UI decoded bytes
    /// with this hash.
    pub sha256: &'a str,
    /// The file name only, never a full path (it is stored in `files.source_name`).
    pub source_name: &'a str,
    /// The file's bytes, read again from the source.
    pub bytes: &'a [u8],
}

/// What [`save_activity`] did with a file. The import summary counts these.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum SaveOutcome {
    /// Archived and stored as a new activity.
    Imported,
    /// The profile has seen this exact file before, with any status. Nothing was written.
    DuplicateFile,
    /// An activity with the same device serial and creation time is already stored. The
    /// hash was recorded as `duplicate_activity`, with no archive copy.
    DuplicateActivity,
}

/// Archives a new file and stores its legs (design D2, D5). See the module docs for the
/// steps.
///
/// # Errors
/// - [`Error::InvalidInput`] when the hash is not valid, the source bytes changed since
///   the scan, or the legs fail [`check_legs`]. Nothing is written.
/// - [`Error::Io`] when the archive copy cannot be written or verified. Nothing is stored.
/// - [`Error::Sqlite`] when the database refuses a row. The transaction is rolled back, no
///   leg is stored, and the verified archive copy stays.
pub fn save_activity(
    conn: &mut Connection,
    archive_dir: &Path,
    source: &SourceFile<'_>,
    legs: &[ParsedActivity],
) -> Result<SaveOutcome> {
    let sha = source.sha256;
    if seen_status(conn, sha)?.is_some() {
        return Ok(SaveOutcome::DuplicateFile);
    }
    if sha256_hex(source.bytes) != sha {
        return Err(Error::InvalidInput(
            "A file changed after it was scanned, so it was not imported. \
             Start the import again."
                .into(),
        ));
    }
    // Refuse bad parsed data before anything is written, so no archive copy is left
    // without its `files` row.
    let first = check_legs(legs)?;
    let size = to_size(source.bytes.len())?;
    if activity_exists(conn, first.device_serial, first.time_created)? {
        insert_file(
            conn,
            INSERT_SKIPPED_FILE,
            sha,
            source.source_name,
            size,
            FileStatus::DuplicateActivity,
        )?;
        return Ok(SaveOutcome::DuplicateActivity);
    }
    write_archive(archive_dir, sha, source.bytes)?;
    let tx = conn.transaction()?;
    insert_file(
        &tx,
        INSERT_FILE,
        sha,
        source.source_name,
        size,
        FileStatus::Imported,
    )?;
    insert_legs(&tx, sha, legs)?;
    tx.commit()?;
    Ok(SaveOutcome::Imported)
}

/// Checks that a file's legs can be stored together (design D5) and returns the first.
///
/// - There is at least one leg, and leg `k` has `session_index` `k`.
/// - No leg starts before the leg before it (equal starts are allowed, design D1).
/// - Every leg has the first leg's `device_serial`, `device_product`, `time_created` and
///   `multisport`, and `multisport` is set exactly when there are two or more legs.
/// - Every leg's streams have columns of one length.
///
/// # Errors
/// [`Error::InvalidInput`] when any check fails.
pub(crate) fn check_legs(legs: &[ParsedActivity]) -> Result<&ParsedActivity> {
    let Some(first) = legs.first() else {
        return Err(Error::InvalidInput(
            "The file holds no activity to store.".into(),
        ));
    };
    if first.multisport.is_some() != (legs.len() >= 2) {
        return Err(legs_do_not_match());
    }
    if legs
        .windows(2)
        .any(|pair| pair[1].start_time_utc < pair[0].start_time_utc)
    {
        return Err(legs_do_not_match());
    }
    for (index, leg) in legs.iter().enumerate() {
        let in_order = usize::try_from(leg.session_index).is_ok_and(|i| i == index);
        let same_file = leg.device_serial == first.device_serial
            && leg.device_product == first.device_product
            && leg.time_created == first.time_created
            && leg.multisport == first.multisport;
        if !(in_order && same_file) {
            return Err(legs_do_not_match());
        }
        leg.streams.check_lengths()?;
    }
    Ok(first)
}

fn legs_do_not_match() -> Error {
    Error::InvalidInput(
        "The activities read from this file do not belong together, so it was not stored.".into(),
    )
}

/// Inserts every leg of the file `sha`, in leg order. Run it inside the caller's
/// transaction, after [`check_legs`].
pub(crate) fn insert_legs(conn: &Connection, sha: &str, legs: &[ParsedActivity]) -> Result<()> {
    legs.iter()
        .try_for_each(|leg| insert_activity(conn, sha, leg))
}

/// Records a file that is not imported (`not_activity`, `damaged` or `duplicate_activity`)
/// so it is never offered as new again. No archive copy is made.
///
/// A hash that is already recorded keeps its first row: recording it again adds nothing.
///
/// # Errors
/// [`Error::InvalidInput`] for a bad hash, for [`FileStatus::Imported`] (only
/// [`save_activity`] stores imported files) or a size too large to store;
/// [`Error::Sqlite`] when the insert fails.
pub fn record_skipped(
    conn: &Connection,
    sha: &str,
    source_name: &str,
    size: u64,
    status: FileStatus,
) -> Result<()> {
    check_sha256(sha)?;
    if status == FileStatus::Imported {
        return Err(Error::InvalidInput(
            "An imported file must be saved with its activity, not recorded as skipped.".into(),
        ));
    }
    let size = i64::try_from(size).map_err(|_| too_large())?;
    insert_file(conn, INSERT_SKIPPED_FILE, sha, source_name, size, status)
}

pub(crate) const INSERT_FILE: &str = "INSERT INTO files (sha256, source_name, size, status, seen_at) \
                           VALUES (?1, ?2, ?3, ?4, ?5)";

const INSERT_SKIPPED_FILE: &str = "INSERT INTO files (sha256, source_name, size, status, seen_at) \
                                   VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (sha256) DO NOTHING";

pub(crate) fn insert_file(
    conn: &Connection,
    sql: &str,
    sha: &str,
    source_name: &str,
    size: i64,
    status: FileStatus,
) -> Result<()> {
    conn.execute(
        sql,
        params![sha, source_name, size, status.as_str(), now_unix()],
    )?;
    Ok(())
}

/// True when an activity with this duplicate key is stored (design D3).
pub(crate) fn activity_exists(
    conn: &Connection,
    device_serial: u32,
    time_created: i64,
) -> Result<bool> {
    let found = conn
        .query_row(
            "SELECT 1 FROM activities WHERE device_serial = ?1 AND time_created = ?2",
            params![device_serial, time_created],
            |_| Ok(()),
        )
        .optional()?;
    Ok(found.is_some())
}

/// Inserts the `devices` (when new), `activities`, `laps`, `activity_efforts` and `streams`
/// rows for one leg whose `files` row is `sha`.
fn insert_activity(conn: &Connection, sha: &str, parsed: &ParsedActivity) -> Result<()> {
    conn.execute(
        "INSERT INTO devices (serial, product) VALUES (?1, ?2) ON CONFLICT (serial) DO NOTHING",
        params![parsed.device_serial, parsed.device_product],
    )?;
    let p = parsed;
    let hr_zones_json = p.hr_zones.as_ref().map(serde_json::to_string).transpose()?;
    conn.execute(
        "INSERT INTO activities (file_sha256, session_index, multisport, device_serial, \
         time_created, sport, sub_sport, start_time_utc, utc_offset_s, offset_estimated, \
         distance, elapsed_time, moving_time, timer_time, ascent, descent, min_altitude, \
         max_altitude, avg_heart_rate, max_heart_rate, calories, avg_speed, max_speed, \
         avg_cadence, max_cadence, steps, avg_power, max_power, aerobic_training_effect, \
         anaerobic_training_effect, hr_zones_json, pool_length, num_lengths) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, \
         ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28, ?29, ?30, ?31, ?32, ?33)",
        params![
            sha,
            p.session_index,
            p.multisport.map(MultisportKind::as_str),
            p.device_serial,
            p.time_created,
            p.sport,
            p.sub_sport,
            p.start_time_utc,
            p.utc_offset_s,
            p.offset_estimated,
            p.distance,
            p.elapsed_time,
            p.moving_time,
            p.timer_time,
            p.ascent,
            p.descent,
            p.min_altitude,
            p.max_altitude,
            p.avg_heart_rate,
            p.max_heart_rate,
            p.calories,
            p.avg_speed,
            p.max_speed,
            p.avg_cadence,
            p.max_cadence,
            p.steps,
            p.avg_power,
            p.max_power,
            p.aerobic_training_effect,
            p.anaerobic_training_effect,
            hr_zones_json,
            p.pool_length,
            p.num_lengths,
        ],
    )?;
    let activity_id = conn.last_insert_rowid();
    insert_laps(conn, activity_id, parsed)?;
    insert_efforts(conn, activity_id, parsed)?;
    insert_streams(conn, activity_id, &parsed.streams)
}

fn insert_laps(conn: &Connection, activity_id: i64, parsed: &ParsedActivity) -> Result<()> {
    let mut stmt = conn.prepare(
        "INSERT INTO laps (activity_id, lap_index, start_time_utc, elapsed_time, moving_time, \
         timer_time, distance, avg_speed, max_speed, avg_gap, avg_heart_rate, max_heart_rate, \
         ascent, descent, calories, avg_power, avg_cadence) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)",
    )?;
    for (index, lap) in parsed.laps.iter().enumerate() {
        let index = i64::try_from(index).map_err(|_| too_large())?;
        stmt.execute(params![
            activity_id,
            index,
            lap.start_time_utc,
            lap.elapsed_time,
            lap.moving_time,
            lap.timer_time,
            lap.distance,
            lap.avg_speed,
            lap.max_speed,
            lap.avg_gap,
            lap.avg_heart_rate,
            lap.max_heart_rate,
            lap.ascent,
            lap.descent,
            lap.calories,
            lap.avg_power,
            lap.avg_cadence,
        ])?;
    }
    Ok(())
}

fn insert_efforts(conn: &Connection, activity_id: i64, parsed: &ParsedActivity) -> Result<()> {
    if parsed.best_efforts.is_empty() {
        return Ok(());
    }
    let mut stmt = conn.prepare(
        "INSERT OR REPLACE INTO activity_efforts \
         (activity_id, sport_group, category, duration_s, distance_m, value) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
    )?;
    for effort in &parsed.best_efforts {
        stmt.execute(params![
            activity_id,
            effort.sport_group,
            effort.category,
            effort.duration_s,
            effort.distance_m,
            effort.value,
        ])?;
    }
    Ok(())
}

fn insert_streams(conn: &Connection, activity_id: i64, streams: &Streams) -> Result<()> {
    let data = db::encode_streams(streams)?;
    let bounds = route_bounds(streams);
    conn.execute(
        "INSERT INTO streams (activity_id, sample_count, data, min_lat, max_lat, min_lon, \
         max_lon) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            activity_id,
            to_size(streams.time.len())?,
            data,
            bounds.map(|b| b[0]),
            bounds.map(|b| b[1]),
            bounds.map(|b| b[2]),
            bounds.map(|b| b[3]),
        ],
    )?;
    Ok(())
}

/// `[min_lat, max_lat, min_lon, max_lon]` over the samples that have both a latitude and a
/// longitude, or `None` when no sample has a position.
fn route_bounds(streams: &Streams) -> Option<[f64; 4]> {
    let mut points = streams
        .lat
        .iter()
        .zip(&streams.lon)
        .filter_map(|(lat, lon)| Some(((*lat)?, (*lon)?)));
    let (lat, lon) = points.next()?;
    Some(points.fold([lat, lat, lon, lon], |b, (lat, lon)| {
        [b[0].min(lat), b[1].max(lat), b[2].min(lon), b[3].max(lon)]
    }))
}

pub(crate) fn to_size(len: usize) -> Result<i64> {
    i64::try_from(len).map_err(|_| too_large())
}

fn too_large() -> Error {
    Error::InvalidInput("A file or activity is too large to store.".into())
}

/// The current time in Unix seconds, for `files.seen_at`. 0 if the clock is before 1970.
fn now_unix() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_secs()).unwrap_or(i64::MAX))
}

#[cfg(test)]
#[path = "save_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "save_legs_tests.rs"]
mod legs_tests;
