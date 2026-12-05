//! The time series of one activity, stored as column arrays (design D3, ADR-004).

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{Error, Result};

/// The samples of one activity as column arrays: index `i` of every column is sample `i`.
///
/// - Every column has exactly `time.len()` entries ([`Streams::check_lengths`]).
/// - `time` has no gaps: each FIT `record` message has a timestamp.
/// - Other columns use `None` (JSON `null`) where a sample lacks that value. A column the
///   file never records is all `None`, not empty.
/// - This is the **only** type that holds positions (`lat`, `lon`). Agents at the
///   `stats` access level never receive them.
///
/// Stored deflate-compressed as JSON in `streams.data` ([`crate::db::encode_streams`]).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Streams {
    /// Seconds since the activity's `start_time_utc`. Ascending.
    pub time: Vec<f64>,
    /// Cumulative distance in metres.
    pub distance: Vec<Option<f64>>,
    /// Latitude in degrees (converted from semicircles).
    pub lat: Vec<Option<f64>>,
    /// Longitude in degrees (converted from semicircles).
    pub lon: Vec<Option<f64>>,
    /// Altitude in metres (enhanced altitude when the file has it).
    pub altitude: Vec<Option<f64>>,
    /// Heart rate in beats per minute.
    pub heart_rate: Vec<Option<f64>>,
    /// Speed in metres per second (enhanced speed when the file has it).
    pub speed: Vec<Option<f64>>,
    /// Cadence as recorded (revolutions or strides per minute).
    pub cadence: Vec<Option<f64>>,
    /// Temperature in degrees Celsius.
    pub temperature: Vec<Option<f64>>,
}

impl Streams {
    /// Checks that every column has the same length as `time`.
    ///
    /// # Errors
    /// [`Error::InvalidInput`] naming the first column with a different length.
    pub fn check_lengths(&self) -> Result<()> {
        let expected = self.time.len();
        let columns = [
            ("distance", self.distance.len()),
            ("lat", self.lat.len()),
            ("lon", self.lon.len()),
            ("altitude", self.altitude.len()),
            ("heartRate", self.heart_rate.len()),
            ("speed", self.speed.len()),
            ("cadence", self.cadence.len()),
            ("temperature", self.temperature.len()),
        ];
        match columns.iter().find(|(_, len)| *len != expected) {
            None => Ok(()),
            Some((name, len)) => Err(Error::InvalidInput(format!(
                "The activity samples are inconsistent: column {name} has {len} values \
                 but there are {expected} timestamps."
            ))),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn streams(n: usize) -> Streams {
        Streams {
            time: (0..n).map(|i| i as f64).collect(),
            distance: vec![None; n],
            lat: vec![None; n],
            lon: vec![None; n],
            altitude: vec![None; n],
            heart_rate: vec![Some(120.0); n],
            speed: vec![None; n],
            cadence: vec![None; n],
            temperature: vec![None; n],
        }
    }

    #[test]
    fn equal_lengths_pass() {
        streams(0).check_lengths().unwrap();
        streams(3).check_lengths().unwrap();
    }

    #[test]
    fn each_short_or_long_column_is_refused() {
        let setters: [fn(&mut Streams); 8] = [
            |s| {
                s.distance.pop();
            },
            |s| s.lat.push(None),
            |s| s.lon.push(None),
            |s| {
                s.altitude.pop();
            },
            |s| s.heart_rate.push(None),
            |s| s.speed.push(None),
            |s| s.cadence.push(None),
            |s| s.temperature.push(None),
        ];
        for set in setters {
            let mut s = streams(3);
            set(&mut s);
            let err = s.check_lengths().unwrap_err();
            assert_eq!(err.kind(), "invalid_input");
        }
    }

    #[test]
    fn json_names_are_camel_case() {
        let json = serde_json::to_value(streams(1)).unwrap();
        assert_eq!(json["heartRate"][0], 120.0);
        assert!(json["lat"][0].is_null());
    }
}
