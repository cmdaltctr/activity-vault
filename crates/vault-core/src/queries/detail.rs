//! The summary, laps and legs of one activity (task 6.2, spec `activity-detail`).

use rusqlite::{Connection, OptionalExtension, Row};
use serde::Serialize;
use ts_rs::TS;

use super::multisport::{ActivityLeg, legs_of};
use super::not_found;
use crate::Result;
use crate::domain::{HrZones, Lap, MultisportKind};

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
    /// Timer time in seconds (excluding pauses).
    pub timer_time: Option<f64>,
    /// Ascent in metres.
    pub ascent: Option<f64>,
    /// Descent in metres.
    pub descent: Option<f64>,
    /// Minimum altitude in metres.
    pub min_altitude: Option<f64>,
    /// Maximum altitude in metres.
    pub max_altitude: Option<f64>,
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
    /// Average cadence (steps/min for foot sports, rpm otherwise).
    pub avg_cadence: Option<u16>,
    /// Maximum cadence (steps/min for foot sports, rpm otherwise).
    pub max_cadence: Option<u16>,
    /// Total steps for foot sports.
    pub steps: Option<u32>,
    /// Average power in watts.
    pub avg_power: Option<u16>,
    /// Maximum power in watts.
    pub max_power: Option<u16>,
    /// Garmin aerobic training effect (0.0 to 5.0).
    pub aerobic_training_effect: Option<f64>,
    /// Garmin anaerobic training effect (0.0 to 5.0).
    pub anaerobic_training_effect: Option<f64>,
    /// Time spent in each heart-rate zone (1 to 5).
    pub hr_zones: Option<HrZones>,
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
    /// The kind of multisport activity this leg belongs to; `None` for a single-session file.
    pub multisport: Option<MultisportKind>,
    /// Every leg of the file this activity came from, in leg order, this one included.
    /// One entry for a single-session activity. Ids, indices and sports only.
    pub legs: Vec<ActivityLeg>,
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
           a.distance, a.elapsed_time, a.moving_time, a.timer_time, a.ascent, a.descent, \
           a.min_altitude, a.max_altitude, a.avg_heart_rate, a.max_heart_rate, a.calories, \
           a.avg_speed, a.max_speed, a.avg_cadence, a.max_cadence, a.steps, a.avg_power, \
           a.max_power, a.aerobic_training_effect, a.anaerobic_training_effect, a.hr_zones_json, \
           a.pool_length, a.num_lengths, d.product, s.min_lat IS NOT NULL, a.multisport \
    FROM activities a \
    LEFT JOIN devices d ON d.serial = a.device_serial \
    LEFT JOIN streams s ON s.activity_id = a.id \
    WHERE a.id = ?1";

const LAPS_SQL: &str = "\
    SELECT start_time_utc, elapsed_time, moving_time, timer_time, distance, avg_speed, max_speed, \
           avg_gap, avg_heart_rate, max_heart_rate, ascent, descent, calories, avg_power, \
           avg_cadence \
    FROM laps WHERE activity_id = ?1 ORDER BY lap_index";

/// Reads one activity's summary, laps and the legs of its file.
///
/// # Errors
/// [`crate::Error::NotFound`] when the activity does not exist;
/// [`crate::Error::Sqlite`] when the query fails.
pub fn get_activity(conn: &Connection, id: i64) -> Result<ActivityDetail> {
    let row = conn
        .prepare_cached(DETAIL_SQL)?
        .query_row([id], detail_from_row)
        .optional()?;
    let (mut detail, hr_zones_json) = row.ok_or_else(not_found)?;
    detail.hr_zones = hr_zones_json
        .as_deref()
        .map(serde_json::from_str)
        .transpose()?;
    detail.laps = laps(conn, id)?;
    detail.legs = legs_of(conn, id)?;
    Ok(detail)
}

fn detail_from_row(r: &Row<'_>) -> rusqlite::Result<(ActivityDetail, Option<String>)> {
    let hr_zones_json: Option<String> = r.get(26)?;
    let detail = ActivityDetail {
        id: r.get(0)?,
        sport: r.get(1)?,
        sub_sport: r.get(2)?,
        start_time_utc: r.get(3)?,
        utc_offset_s: r.get(4)?,
        offset_estimated: r.get(5)?,
        distance: r.get(6)?,
        elapsed_time: r.get(7)?,
        moving_time: r.get(8)?,
        timer_time: r.get(9)?,
        ascent: r.get(10)?,
        descent: r.get(11)?,
        min_altitude: r.get(12)?,
        max_altitude: r.get(13)?,
        avg_heart_rate: r.get(14)?,
        max_heart_rate: r.get(15)?,
        calories: r.get(16)?,
        avg_speed: r.get(17)?,
        max_speed: r.get(18)?,
        avg_cadence: r.get(19)?,
        max_cadence: r.get(20)?,
        steps: r.get(21)?,
        avg_power: r.get(22)?,
        max_power: r.get(23)?,
        aerobic_training_effect: r.get(24)?,
        anaerobic_training_effect: r.get(25)?,
        hr_zones: None,
        pool_length: r.get(27)?,
        num_lengths: r.get(28)?,
        device_product: r.get(29)?,
        has_positions: r.get(30)?,
        laps: Vec::new(),
        multisport: r.get(31)?,
        legs: Vec::new(),
    };
    Ok((detail, hr_zones_json))
}

fn laps(conn: &Connection, id: i64) -> Result<Vec<ActivityLap>> {
    let mut stmt = conn.prepare_cached(LAPS_SQL)?;
    let rows = stmt.query_map([id], |r| {
        Ok(Lap {
            start_time_utc: r.get(0)?,
            elapsed_time: r.get(1)?,
            moving_time: r.get(2)?,
            timer_time: r.get(3)?,
            distance: r.get(4)?,
            avg_speed: r.get(5)?,
            max_speed: r.get(6)?,
            avg_gap: r.get(7)?,
            avg_heart_rate: r.get(8)?,
            max_heart_rate: r.get(9)?,
            ascent: r.get(10)?,
            descent: r.get(11)?,
            calories: r.get(12)?,
            avg_power: r.get(13)?,
            avg_cadence: r.get(14)?,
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
