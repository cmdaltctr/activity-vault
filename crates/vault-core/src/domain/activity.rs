//! One activity as the TypeScript normaliser sends it to Rust (design D2, D4).

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::Streams;

/// Everything Rust stores for one activity file, after the UI has decoded and normalised it.
///
/// `save_activity` (import) and `insert_rebuilt` (rebuild) both take this type, so a
/// rebuild stores exactly what an import stores. It fills the `devices`, `activities`,
/// `laps` and `streams` tables (spec "Store activity data"). Units: see [`crate::domain`].
///
/// **Duplicate key.** `(device_serial, time_created)` identifies an activity across
/// sources (watch, folder, Garmin Connect export). Both are always set: the normaliser
/// sends serial 0 when the file has none, and the session start time when the file has no
/// `time_created`.
///
/// **Sport key.** `sport` is the one key that groups activities in the list filter, the
/// totals and the sport colours. It is lower-case snake_case (`[a-z0-9_]+`). The
/// normaliser builds it from the FIT `sport` and `sub_sport` (spec `activity-list`,
/// "Sport names"):
/// - When `sub_sport` is present and not `generic`, the key is the sub-sport:
///   `yoga`, `strength_training`, `cardio_training`, `lap_swimming`.
/// - Otherwise the key is the sport: `walking`, `running`, `cycling`, `hiking`.
///
/// `sub_sport` keeps the non-generic FIT sub-sport as decoded (for example
/// `lap_swimming`, which the activity page uses for pace per 100 m), or `None`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ParsedActivity {
    /// `file_id.serial_number` of the recording device; 0 when the file has none.
    /// Equals `<Id>` in the watch's `GarminDevice.xml`.
    pub device_serial: u32,
    /// Product name of the recording device from the file (for example `fenix3_hr`), if known.
    pub device_product: Option<String>,
    /// `file_id.time_created` in Unix seconds; the session start when the file has none.
    #[ts(type = "number")]
    pub time_created: i64,
    /// Grouping key, see "Sport key" above. Never empty.
    pub sport: String,
    /// Non-generic FIT sub-sport in snake_case, for display only.
    pub sub_sport: Option<String>,
    /// Session start in Unix seconds (UTC).
    #[ts(type = "number")]
    pub start_time_utc: i64,
    /// Local time minus UTC at the start, in seconds, rounded to 15 minutes (design D4).
    /// Local start time is `start_time_utc + utc_offset_s`; months are grouped by it.
    pub utc_offset_s: i32,
    /// True when the file has no local time and the offset comes from the profile's home
    /// time zone instead.
    pub offset_estimated: bool,
    /// Total distance in metres. `None` when missing or 0 (yoga, strength): never `Some(0.0)`.
    pub distance: Option<f64>,
    /// Total elapsed time in seconds, pauses included.
    pub elapsed_time: Option<f64>,
    /// Moving time in seconds (timer time when the file has no moving time).
    pub moving_time: Option<f64>,
    /// Total ascent in metres.
    pub ascent: Option<f64>,
    /// Total descent in metres.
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
    /// Number of pool lengths swum; pool swims only.
    pub num_lengths: Option<u32>,
    /// Laps in file order. Empty when the file has no laps.
    pub laps: Vec<Lap>,
    /// The time series. The only place that holds positions.
    pub streams: Streams,
}

/// One lap summary. Holds no coordinates (the FIT lap start and end positions are dropped).
/// The lap number shown to the user is its index in [`ParsedActivity::laps`] plus 1.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Lap {
    /// Lap start in Unix seconds (UTC).
    #[ts(type = "number")]
    pub start_time_utc: i64,
    /// Elapsed time in seconds, pauses included.
    pub elapsed_time: Option<f64>,
    /// Moving time in seconds (timer time when the file has no moving time).
    pub moving_time: Option<f64>,
    /// Distance in metres. May be `Some(0.0)` (a rest lap).
    pub distance: Option<f64>,
    /// Average speed in metres per second.
    pub avg_speed: Option<f64>,
    /// Maximum speed in metres per second.
    pub max_speed: Option<f64>,
    /// Average heart rate in beats per minute.
    pub avg_heart_rate: Option<u8>,
    /// Maximum heart rate in beats per minute.
    pub max_heart_rate: Option<u8>,
    /// Ascent in metres.
    pub ascent: Option<f64>,
    /// Descent in metres.
    pub descent: Option<f64>,
    /// Energy in kilocalories.
    pub calories: Option<u32>,
}

#[cfg(test)]
mod tests {
    use super::*;

    /// JSON as the TypeScript normaliser sends it, with every optional field missing.
    const MINIMAL_JSON: &str = r#"{
        "deviceSerial": 0,
        "timeCreated": 1700000000,
        "sport": "yoga",
        "startTimeUtc": 1700000000,
        "utcOffsetS": 28800,
        "offsetEstimated": true,
        "laps": [],
        "streams": {
            "time": [0, 1], "distance": [null, null], "lat": [null, null],
            "lon": [null, null], "altitude": [null, null], "heartRate": [90, 91],
            "speed": [null, null], "cadence": [null, null], "temperature": [null, null]
        }
    }"#;

    #[test]
    fn camel_case_json_from_the_normaliser_parses() {
        let parsed: ParsedActivity = serde_json::from_str(MINIMAL_JSON).unwrap();
        assert_eq!(parsed.device_serial, 0);
        assert_eq!(parsed.time_created, 1_700_000_000);
        assert_eq!(parsed.utc_offset_s, 28_800);
        assert!(parsed.offset_estimated);
        assert_eq!(parsed.distance, None);
        assert_eq!(parsed.streams.heart_rate, vec![Some(90.0), Some(91.0)]);
    }

    #[test]
    fn unix_times_are_js_numbers_in_typescript() {
        let cfg = ts_rs::Config::default();
        for decl in [ParsedActivity::decl(&cfg), Lap::decl(&cfg)] {
            assert!(!decl.contains("bigint"), "{decl}");
            assert!(decl.contains("startTimeUtc: number"), "{decl}");
        }
    }
}
