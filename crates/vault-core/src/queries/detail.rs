//! The summary and laps of one activity (task 6.2, spec `activity-detail`).

use rusqlite::{Connection, OptionalExtension, Row};
use serde::Serialize;
use ts_rs::TS;

use super::not_found;
use crate::Result;
use crate::domain::Lap;

/// One activity's summary, recording device and laps. Holds no coordinates.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ActivityDetail {
    /// Activity id.
    #[ts(type = "number")]
    pub id: i64,
    /// Sport key (see `ParsedActivity::sport`).
    pub sport: String,
    /// Non-generic FIT sub-sport, for display.
    pub sub_sport: Option<String>,
    /// Start in Unix seconds (UTC).
    #[ts(type = "number")]
    pub start_time_utc: i64,
    /// Local time minus UTC at the start, in seconds.
    pub utc_offset_s: i32,
    /// True when the offset comes from the profile's home time zone.
    pub offset_estimated: bool,
    /// Distance in metres; `None` when the activity has none.
    pub distance: Option<f64>,
    /// Elapsed time in seconds, pauses included.
    pub elapsed_time: Option<f64>,
    /// Moving time in seconds.
    pub moving_time: Option<f64>,
    /// Ascent in metres.
    pub ascent: Option<f64>,
    /// Descent in metres.
    pub descent: Option<f64>,
    /// Average heart rate in beats per minute.
    pub avg_heart_rate: Option<u8>,
    /// Maximum heart rate in beats per minute.
    pub max_heart_rate: Option<u8>,
    /// Energy in kilocalories.
    pub calories: Option<u32>,
    /// Average speed in metres per second.
    pub avg_speed: Option<f64>,
    /// Maximum speed in metres per second.
    pub max_speed: Option<f64>,
    /// Pool length in metres; pool swims only.
    pub pool_length: Option<f64>,
    /// Number of pool lengths; pool swims only.
    pub num_lengths: Option<u32>,
    /// Product name of the recording device, if known.
    pub device_product: Option<String>,
    /// True when the stored samples hold at least one position (the route bounds are set).
    pub has_positions: bool,
    /// Laps in file order. Empty when the activity has none.
    pub laps: Vec<ActivityLap>,
}

/// One lap with the number shown to the user.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ActivityLap {
    /// Lap number from 1, in file order.
    pub number: u32,
    /// The lap summary.
    #[serde(flatten)]
    pub lap: Lap,
}

const DETAIL_SQL: &str = "\
    SELECT a.id, a.sport, a.sub_sport, a.start_time_utc, a.utc_offset_s, a.offset_estimated, \
           a.distance, a.elapsed_time, a.moving_time, a.ascent, a.descent, a.avg_heart_rate, \
           a.max_heart_rate, a.calories, a.avg_speed, a.max_speed, a.pool_length, \
           a.num_lengths, d.product, s.min_lat IS NOT NULL \
    FROM activities a \
    LEFT JOIN devices d ON d.serial = a.device_serial \
    LEFT JOIN streams s ON s.activity_id = a.id \
    WHERE a.id = ?1";

const LAPS_SQL: &str = "\
    SELECT start_time_utc, elapsed_time, moving_time, distance, avg_speed, max_speed, \
           avg_heart_rate, max_heart_rate, ascent, descent, calories \
    FROM laps WHERE activity_id = ?1 ORDER BY lap_index";

/// Reads one activity's summary and laps.
///
/// # Errors
/// [`crate::Error::NotFound`] when the activity does not exist;
/// [`crate::Error::Sqlite`] when the query fails.
pub fn get_activity(conn: &Connection, id: i64) -> Result<ActivityDetail> {
    let detail = conn
        .prepare_cached(DETAIL_SQL)?
        .query_row([id], detail_from_row)
        .optional()?;
    let mut detail = detail.ok_or_else(not_found)?;
    detail.laps = laps(conn, id)?;
    Ok(detail)
}

fn detail_from_row(r: &Row<'_>) -> rusqlite::Result<ActivityDetail> {
    Ok(ActivityDetail {
        id: r.get(0)?,
        sport: r.get(1)?,
        sub_sport: r.get(2)?,
        start_time_utc: r.get(3)?,
        utc_offset_s: r.get(4)?,
        offset_estimated: r.get(5)?,
        distance: r.get(6)?,
        elapsed_time: r.get(7)?,
        moving_time: r.get(8)?,
        ascent: r.get(9)?,
        descent: r.get(10)?,
        avg_heart_rate: r.get(11)?,
        max_heart_rate: r.get(12)?,
        calories: r.get(13)?,
        avg_speed: r.get(14)?,
        max_speed: r.get(15)?,
        pool_length: r.get(16)?,
        num_lengths: r.get(17)?,
        device_product: r.get(18)?,
        has_positions: r.get(19)?,
        laps: Vec::new(),
    })
}

fn laps(conn: &Connection, id: i64) -> Result<Vec<ActivityLap>> {
    let mut stmt = conn.prepare_cached(LAPS_SQL)?;
    let rows = stmt.query_map([id], |r| {
        Ok(Lap {
            start_time_utc: r.get(0)?,
            elapsed_time: r.get(1)?,
            moving_time: r.get(2)?,
            distance: r.get(3)?,
            avg_speed: r.get(4)?,
            max_speed: r.get(5)?,
            avg_heart_rate: r.get(6)?,
            max_heart_rate: r.get(7)?,
            ascent: r.get(8)?,
            descent: r.get(9)?,
            calories: r.get(10)?,
        })
    })?;
    let mut laps = Vec::new();
    for (number, lap) in (1..).zip(rows) {
        laps.push(ActivityLap { number, lap: lap? });
    }
    Ok(laps)
}

#[cfg(test)]
#[path = "detail_tests.rs"]
mod tests;
