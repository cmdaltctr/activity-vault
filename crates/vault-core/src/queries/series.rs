//! The time series of one activity, optionally thinned and without positions (task 6.2).

use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::thin::{MIN_POINTS, keep_indices, pick};
use super::{activity_exists, not_found};
use crate::db::decode_streams;
use crate::domain::Streams;
use crate::{Error, Result};

/// The point limit for series sent to an AI agent (design D11).
pub const AGENT_MAX_POINTS: usize = 1000;

/// How to shape a series.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SeriesOptions {
    /// Thin to at most this many points (at least 6). Every sample when missing.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_points: Option<usize>,
    /// Include latitude, longitude and the route bounds. Must be false for an agent at
    /// the `stats` access level.
    #[serde(default)]
    pub include_positions: bool,
}

/// The smallest box that holds every position of a route, in degrees.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RouteBounds {
    /// Southern edge.
    pub min_lat: f64,
    /// Northern edge.
    pub max_lat: f64,
    /// Western edge.
    pub min_lon: f64,
    /// Eastern edge.
    pub max_lon: f64,
}

/// The time series of one activity as column arrays of equal length (see [`Streams`]).
///
/// Without positions, `lat`, `lon` and `bounds` are left out of the JSON entirely.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Series {
    /// Number of samples stored, before thinning.
    pub sample_count: u32,
    /// Seconds since the activity start.
    pub time: Vec<f64>,
    /// Cumulative distance in metres.
    pub distance: Vec<Option<f64>>,
    /// Altitude in metres.
    pub altitude: Vec<Option<f64>>,
    /// Heart rate in beats per minute.
    pub heart_rate: Vec<Option<f64>>,
    /// Speed in metres per second.
    pub speed: Vec<Option<f64>>,
    /// Cadence as recorded.
    pub cadence: Vec<Option<f64>>,
    /// Temperature in degrees Celsius.
    pub temperature: Vec<Option<f64>>,
    /// Latitude in degrees. Only when positions were asked for.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lat: Option<Vec<Option<f64>>>,
    /// Longitude in degrees. Only when positions were asked for.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lon: Option<Vec<Option<f64>>>,
    /// Route bounds. Only when positions were asked for and the activity has any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bounds: Option<RouteBounds>,
}

type StoredRow = (Vec<u8>, Option<f64>, Option<f64>, Option<f64>, Option<f64>);

/// Reads the series of activity `id`, thinned and filtered as `options` asks.
///
/// An activity with no stored samples gives an empty series.
///
/// # Errors
/// [`Error::NotFound`] when the activity does not exist; [`Error::InvalidInput`] when
/// `max_points` is below 6; [`Error::Io`], [`Error::Json`] or [`Error::InvalidInput`]
/// when the stored samples are damaged; [`Error::Sqlite`] when the query fails.
pub fn get_series(conn: &Connection, id: i64, options: SeriesOptions) -> Result<Series> {
    if let Some(max) = options.max_points
        && max < MIN_POINTS
    {
        return Err(Error::InvalidInput(format!(
            "A series needs room for at least {MIN_POINTS} points, but {max} were asked for."
        )));
    }
    let stored: Option<StoredRow> = conn
        .prepare_cached(
            "SELECT data, min_lat, max_lat, min_lon, max_lon FROM streams WHERE activity_id = ?1",
        )?
        .query_row([id], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
        })
        .optional()?;
    let Some((data, min_lat, max_lat, min_lon, max_lon)) = stored else {
        if activity_exists(conn, id)? {
            return Ok(shape(&Streams::default(), options, None));
        }
        return Err(not_found());
    };
    let bounds = match (min_lat, max_lat, min_lon, max_lon) {
        (Some(min_lat), Some(max_lat), Some(min_lon), Some(max_lon)) => Some(RouteBounds {
            min_lat,
            max_lat,
            min_lon,
            max_lon,
        }),
        _ => None,
    };
    Ok(shape(&decode_streams(&data)?, options, bounds))
}

/// Thins `streams` and drops positions unless `options.include_positions`.
fn shape(streams: &Streams, options: SeriesOptions, bounds: Option<RouteBounds>) -> Series {
    let len = streams.time.len();
    let keep = keep_indices(streams, options.max_points.unwrap_or(len));
    let positions = options.include_positions;
    Series {
        sample_count: u32::try_from(len).unwrap_or(u32::MAX),
        time: pick(&streams.time, &keep),
        distance: pick(&streams.distance, &keep),
        altitude: pick(&streams.altitude, &keep),
        heart_rate: pick(&streams.heart_rate, &keep),
        speed: pick(&streams.speed, &keep),
        cadence: pick(&streams.cadence, &keep),
        temperature: pick(&streams.temperature, &keep),
        lat: positions.then(|| pick(&streams.lat, &keep)),
        lon: positions.then(|| pick(&streams.lon, &keep)),
        bounds: bounds.filter(|_| positions),
    }
}

#[cfg(test)]
#[path = "series_tests.rs"]
mod tests;
