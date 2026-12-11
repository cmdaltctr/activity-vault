//! `DI-Connect-Aggregator`: hydration logs (ADR-017, D4).
//!
//! Each entry is one cup, one undo (a negative volume) or one activity's sweat loss. The
//! same entry appears in every export window that covers its day, so entries are keyed by
//! date, local time, source and activity, and stored once.

use rusqlite::{Connection, OptionalExtension, params};
use serde_json::Value;

use super::fields::{date, flag, integer, non_negative, number, records, text};
use super::keeps_new;
use crate::Result;

/// One entry from `HydrationLogFile_*.json`. Missing key parts are `""` or `0`.
#[derive(Debug, Clone, PartialEq)]
pub struct HydrationEntry {
    pub calendar_date: String,
    pub timestamp_local: String,
    pub hydration_source: String,
    pub garmin_activity_id: i64,
    pub value_ml: f64,
    pub estimated_sweat_loss_ml: Option<f64>,
    pub measured_sweat_loss_ml: Option<f64>,
    pub capped: bool,
}

/// Reads every entry with a date and at least one volume.
pub(super) fn parse_hydration(value: &Value) -> Vec<HydrationEntry> {
    records(value, &[])
        .into_iter()
        .filter_map(|r| {
            let value_ml = number(r, "valueInML");
            let estimated = non_negative(r, "estimatedSweatLossInML");
            let measured = non_negative(r, "measuredSweatLossInML");
            if value_ml.is_none() && estimated.is_none() && measured.is_none() {
                return None;
            }
            Some(HydrationEntry {
                calendar_date: date(r, "calendarDate")?,
                timestamp_local: text(r, "timestampLocal")
                    .or_else(|| text(r, "persistedTimestampGMT"))
                    .unwrap_or_default(),
                hydration_source: text(r, "hydrationSource").unwrap_or_default(),
                garmin_activity_id: integer(r, "activityId").unwrap_or(0),
                value_ml: value_ml.unwrap_or(0.0),
                estimated_sweat_loss_ml: estimated,
                measured_sweat_loss_ml: measured,
                capped: flag(r, "capped"),
            })
        })
        .collect()
}

/// Stores each entry once. A repeat keeps the copy with more sweat-loss values, then the
/// one from the file with the greater hash.
pub(super) fn store_hydration(conn: &Connection, sha: &str, rows: &[HydrationEntry]) -> Result<()> {
    let mut read = conn.prepare_cached(
        "SELECT estimated_sweat_loss_ml IS NOT NULL, measured_sweat_loss_ml IS NOT NULL, \
         source_sha256 FROM hydration_logs WHERE calendar_date = ?1 AND timestamp_local = ?2 \
         AND hydration_source = ?3 AND garmin_activity_id = ?4",
    )?;
    let mut write = conn.prepare_cached(
        "INSERT OR REPLACE INTO hydration_logs (calendar_date, timestamp_local, \
         hydration_source, garmin_activity_id, value_ml, estimated_sweat_loss_ml, \
         measured_sweat_loss_ml, capped, source_sha256) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
    )?;
    for h in rows {
        let key = params![
            h.calendar_date,
            h.timestamp_local,
            h.hydration_source,
            h.garmin_activity_id
        ];
        let stored = read
            .query_row(key, |r| {
                Ok((
                    u8::from(r.get::<_, bool>(0)?) + u8::from(r.get::<_, bool>(1)?),
                    r.get::<_, String>(2)?,
                ))
            })
            .optional()?;
        let filled = u8::from(h.estimated_sweat_loss_ml.is_some())
            + u8::from(h.measured_sweat_loss_ml.is_some());
        if keeps_new(stored, &(filled, sha.to_owned())) {
            write.execute(params![
                h.calendar_date,
                h.timestamp_local,
                h.hydration_source,
                h.garmin_activity_id,
                h.value_ml,
                h.estimated_sweat_loss_ml,
                h.measured_sweat_loss_ml,
                h.capped,
                sha
            ])?;
        }
    }
    Ok(())
}

#[cfg(test)]
#[path = "hydration_tests.rs"]
mod tests;
