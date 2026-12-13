//! Saves one parsed monitoring FIT file after its original bytes are archived (ADR-014).

use std::path::Path;

use rusqlite::{Connection, params};

use super::save::{INSERT_FILE, SaveOutcome, SourceFile, insert_file, to_size};
use crate::archive::{seen_status, sha256_hex, write_archive};
use crate::domain::{FileStatus, ParsedMonitoring};
use crate::queries::period::parse_local_date;
use crate::{Error, Result};

const UPSERT_DAY_SQL: &str = "\
    INSERT INTO monitoring_days (local_date, steps, distance_m, resting_hr, min_hr, max_hr, source_sha256) \
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) \
    ON CONFLICT (local_date) DO UPDATE SET \
      steps = CASE \
        WHEN excluded.steps IS NULL THEN monitoring_days.steps \
        WHEN monitoring_days.steps IS NULL THEN excluded.steps \
        ELSE MAX(monitoring_days.steps, excluded.steps) \
      END, \
      distance_m = CASE \
        WHEN excluded.distance_m IS NULL THEN monitoring_days.distance_m \
        WHEN monitoring_days.distance_m IS NULL THEN excluded.distance_m \
        ELSE MAX(monitoring_days.distance_m, excluded.distance_m) \
      END, \
      resting_hr = CASE \
        WHEN excluded.resting_hr IS NULL THEN monitoring_days.resting_hr \
        WHEN monitoring_days.resting_hr IS NULL THEN excluded.resting_hr \
        ELSE MIN(monitoring_days.resting_hr, excluded.resting_hr) \
      END, \
      min_hr = CASE \
        WHEN excluded.min_hr IS NULL THEN monitoring_days.min_hr \
        WHEN monitoring_days.min_hr IS NULL THEN excluded.min_hr \
        ELSE MIN(monitoring_days.min_hr, excluded.min_hr) \
      END, \
      max_hr = CASE \
        WHEN excluded.max_hr IS NULL THEN monitoring_days.max_hr \
        WHEN monitoring_days.max_hr IS NULL THEN excluded.max_hr \
        ELSE MAX(monitoring_days.max_hr, excluded.max_hr) \
      END, \
      source_sha256 = COALESCE(excluded.source_sha256, monitoring_days.source_sha256)";

/// Two files with a sample for the same minute keep the higher one, so the result never
/// depends on import or rebuild order.
const UPSERT_HR_SQL: &str = "\
    INSERT INTO monitoring_hr_samples (local_date, minute_of_day, heart_rate) \
    VALUES (?1, ?2, ?3) \
    ON CONFLICT (local_date, minute_of_day) DO UPDATE SET \
      heart_rate = MAX(monitoring_hr_samples.heart_rate, excluded.heart_rate)";

const UPSERT_BUCKET_SQL: &str = "\
    INSERT INTO monitoring_step_buckets (local_date, hour_of_day, steps) \
    VALUES (?1, ?2, ?3) \
    ON CONFLICT (local_date, hour_of_day) DO UPDATE SET \
      steps = MAX(monitoring_step_buckets.steps, excluded.steps)";

/// Archives a new monitoring file and merges its daily and intraday metrics in one transaction.
///
/// # Errors
/// - [`Error::InvalidInput`] when the hash does not match the source bytes or any monitoring
///   field fails validation.
/// - [`Error::Io`] when the archive copy cannot be written or verified.
/// - [`Error::Sqlite`] when the database transaction fails.
pub fn save_monitoring(
    conn: &mut Connection,
    archive_dir: &Path,
    source: &SourceFile<'_>,
    parsed: &ParsedMonitoring,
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
    validate_monitoring(parsed)?;
    let size = to_size(source.bytes.len())?;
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
    insert_monitoring(&tx, sha, parsed)?;
    tx.commit()?;
    Ok(SaveOutcome::Imported)
}

/// Validates monitoring dates and numeric bounds before writing to disk or SQLite.
pub(crate) fn validate_monitoring(parsed: &ParsedMonitoring) -> Result<()> {
    for day in &parsed.days {
        parse_local_date(&day.local_date)?;
        if let Some(dist) = day.distance_m
            && (!dist.is_finite() || dist < 0.0)
        {
            return Err(Error::InvalidInput(
                "Monitoring distance must be a non-negative finite number.".into(),
            ));
        }
        for hr in [day.resting_hr, day.min_hr, day.max_hr]
            .into_iter()
            .flatten()
        {
            check_hr(hr)?;
        }
    }
    for sample in &parsed.hr_samples {
        parse_local_date(&sample.local_date)?;
        if sample.minute_of_day > 1439 {
            return Err(Error::InvalidInput(
                "Monitoring heart-rate minute must be between 0 and 1439.".into(),
            ));
        }
        check_hr(sample.heart_rate)?;
    }
    for bucket in &parsed.step_buckets {
        parse_local_date(&bucket.local_date)?;
        if bucket.hour_of_day > 23 {
            return Err(Error::InvalidInput(
                "Monitoring step hour must be between 0 and 23.".into(),
            ));
        }
    }
    Ok(())
}

fn check_hr(hr: u8) -> Result<()> {
    if (20..=250).contains(&hr) {
        Ok(())
    } else {
        Err(Error::InvalidInput(
            "Monitoring heart rate must be between 20 and 250 bpm.".into(),
        ))
    }
}

/// Merges a validated monitoring payload into `devices` (when serial > 0) and the three
/// monitoring tables. Run inside the caller's transaction.
pub(crate) fn insert_monitoring(
    conn: &Connection,
    sha: &str,
    parsed: &ParsedMonitoring,
) -> Result<()> {
    if parsed.device_serial > 0 {
        conn.execute(
            "INSERT INTO devices (serial, product) VALUES (?1, ?2) ON CONFLICT (serial) DO NOTHING",
            params![parsed.device_serial, parsed.device_product],
        )?;
    }
    let mut day_stmt = conn.prepare_cached(UPSERT_DAY_SQL)?;
    for day in &parsed.days {
        day_stmt.execute(params![
            day.local_date,
            day.steps,
            day.distance_m,
            day.resting_hr,
            day.min_hr,
            day.max_hr,
            sha,
        ])?;
    }
    let mut hr_stmt = conn.prepare_cached(UPSERT_HR_SQL)?;
    for sample in &parsed.hr_samples {
        hr_stmt.execute(params![
            sample.local_date,
            sample.minute_of_day,
            sample.heart_rate,
        ])?;
    }
    let mut bucket_stmt = conn.prepare_cached(UPSERT_BUCKET_SQL)?;
    for bucket in &parsed.step_buckets {
        bucket_stmt.execute(params![bucket.local_date, bucket.hour_of_day, bucket.steps])?;
    }
    Ok(())
}

#[cfg(test)]
#[path = "save_monitoring_tests.rs"]
mod tests;
