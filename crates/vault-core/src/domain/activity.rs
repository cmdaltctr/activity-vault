//! One activity as the TypeScript normaliser sends it to Rust (design D2, D4).

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::Streams;

/// Everything Rust stores for one session (leg) of an activity file, after the UI has
/// decoded and normalised it.
///
/// A FIT file with one session gives one `ParsedActivity`; a multisport file gives one per
/// session, in start-time order (ADR-028). `save_activity` (import) and `insert_rebuilt`
/// (rebuild) both take a file's legs as a slice of this type, so a rebuild stores exactly
/// what an import stores. It fills the `devices`, `activities`, `laps` and `streams`
/// tables (spec "Store activity data"). Units: see [`crate::domain`].
///
/// **Duplicate key.** `(device_serial, time_created)` identifies a file's activities across
/// sources (watch, folder, Garmin Connect export); `session_index` tells its legs apart.
/// Both are always set and the same on every leg: the normaliser sends serial 0 when the
/// file has none, and the earliest session start time when the file has no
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
    /// `file_id.time_created` in Unix seconds; the earliest session start when the file has
    /// none. The same on every leg of a file.
    #[ts(type = "number")]
    pub time_created: i64,
    /// Position of this leg among the file's sessions sorted by start time: 0, 1, 2…
    /// A single-session file has one leg, index 0.
    pub session_index: u32,
    /// The kind of multisport activity this leg belongs to, the same on every leg of the
    /// file. Set exactly when the file has two or more legs; unset for a single session.
    pub multisport: Option<MultisportKind>,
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
    /// Timer time in seconds (excluding pauses).
    #[serde(default)]
    pub timer_time: Option<f64>,
    /// Total ascent in metres.
    pub ascent: Option<f64>,
    /// Total descent in metres.
    pub descent: Option<f64>,
    /// Minimum altitude in metres.
    #[serde(default)]
    pub min_altitude: Option<f64>,
    /// Maximum altitude in metres.
    #[serde(default)]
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
    #[serde(default)]
    pub avg_cadence: Option<u16>,
    /// Maximum cadence (steps/min for foot sports, rpm otherwise).
    #[serde(default)]
    pub max_cadence: Option<u16>,
    /// Total steps for foot sports.
    #[serde(default)]
    pub steps: Option<u32>,
    /// Average power in watts.
    #[serde(default)]
    pub avg_power: Option<u16>,
    /// Maximum power in watts.
    #[serde(default)]
    pub max_power: Option<u16>,
    /// Garmin aerobic training effect (0.0 to 5.0).
    #[serde(default)]
    pub aerobic_training_effect: Option<f64>,
    /// Garmin anaerobic training effect (0.0 to 5.0).
    #[serde(default)]
    pub anaerobic_training_effect: Option<f64>,
    /// Time spent in each heart-rate zone (1 to 5).
    #[serde(default)]
    pub hr_zones: Option<HrZones>,
    /// Best efforts computed for personal-record categories.
    #[serde(default)]
    pub best_efforts: Vec<ActivityEffort>,
    /// Pool length in metres; pool swims only.
    pub pool_length: Option<f64>,
    /// Number of pool lengths swum; pool swims only.
    pub num_lengths: Option<u32>,
    /// Laps in file order. Empty when the file has no laps.
    pub laps: Vec<Lap>,
    /// The time series. The only place that holds positions.
    pub streams: Streams,
}

/// The kind of a multi-session file, worked out by the normaliser from the legs' parent
/// FIT sports with transitions left out (design D9): swim, bike, run is a triathlon; run,
/// bike, run is a duathlon; anything else is multisport.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum MultisportKind {
    /// Swimming, cycling, running.
    Triathlon,
    /// Running, cycling, running.
    Duathlon,
    /// Any other set of two or more legs.
    Multisport,
}

impl MultisportKind {
    /// The text stored in `activities.multisport`, equal to its JSON form.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Triathlon => "triathlon",
            Self::Duathlon => "duathlon",
            Self::Multisport => "multisport",
        }
    }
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
    /// Timer time in seconds (excluding pauses).
    #[serde(default)]
    pub timer_time: Option<f64>,
    /// Distance in metres. May be `Some(0.0)` (a rest lap).
    pub distance: Option<f64>,
    /// Average speed in metres per second.
    pub avg_speed: Option<f64>,
    /// Maximum speed in metres per second.
    pub max_speed: Option<f64>,
    /// Average grade-adjusted speed in metres per second.
    #[serde(default)]
    pub avg_gap: Option<f64>,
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
    /// Average power in watts.
    #[serde(default)]
    pub avg_power: Option<u16>,
    /// Average cadence (steps/min for foot sports, rpm otherwise).
    #[serde(default)]
    pub avg_cadence: Option<u16>,
}

/// How the heart-rate zone breakdown was obtained.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum HrZoneSource {
    /// Read directly from FIT `time_in_zone` or `session.time_in_hr_zone` messages.
    Fit,
    /// Computed from heart-rate stream samples using standard max-HR zone boundaries.
    Computed,
}

/// Time spent in one heart-rate zone (1 to 5).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct HrZone {
    /// Zone number (1 to 5).
    pub zone: u8,
    /// Inclusive lower bound in beats per minute.
    pub min_bpm: u8,
    /// Upper bound in beats per minute, or `None` for the top zone when open-ended.
    pub max_bpm: Option<u8>,
    /// Seconds spent in this zone.
    pub seconds: f64,
}

/// Five-zone heart-rate breakdown for one activity.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct HrZones {
    /// Whether the zones came from FIT messages or were computed from HR samples.
    pub source: HrZoneSource,
    /// Maximum heart rate used for the zone boundaries, when known.
    pub max_heart_rate: Option<u8>,
    /// Zones in ascending order (1 to 5).
    pub zones: Vec<HrZone>,
}

/// One candidate personal-record effort extracted from an activity.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ActivityEffort {
    /// Record sport group: `running`, `cycling`, `pool_swimming` or `strength`.
    pub sport_group: String,
    /// Canonical category key, for example `5k`, `longest_run` or `biggest_climb`.
    pub category: String,
    /// Duration of the effort in seconds, when applicable.
    pub duration_s: Option<f64>,
    /// Distance of the effort in metres, when applicable.
    pub distance_m: Option<f64>,
    /// Primary comparison value (seconds for timed distances, metres for longest/climb).
    pub value: f64,
}

#[cfg(test)]
mod tests {
    use super::*;

    /// JSON as the TypeScript normaliser sends it, with every optional field missing.
    const MINIMAL_JSON: &str = r#"{
        "deviceSerial": 0,
        "timeCreated": 1700000000,
        "sessionIndex": 0,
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
        assert_eq!(parsed.session_index, 0);
        assert_eq!(parsed.multisport, None);
    }

    #[test]
    fn a_leg_of_a_multisport_file_carries_its_index_and_kind() {
        let json = MINIMAL_JSON.replace(
            r#""sessionIndex": 0"#,
            r#""sessionIndex": 4, "multisport": "triathlon""#,
        );
        let parsed: ParsedActivity = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed.session_index, 4);
        assert_eq!(parsed.multisport, Some(MultisportKind::Triathlon));
    }

    #[test]
    fn a_leg_without_a_session_index_is_refused() {
        let json = MINIMAL_JSON.replace(r#""sessionIndex": 0,"#, "");
        let err = serde_json::from_str::<ParsedActivity>(&json).unwrap_err();
        assert!(err.to_string().contains("sessionIndex"), "{err}");
    }

    #[test]
    fn multisport_kinds_are_lower_case_text_in_json_and_sqlite() {
        for (kind, text) in [
            (MultisportKind::Triathlon, "triathlon"),
            (MultisportKind::Duathlon, "duathlon"),
            (MultisportKind::Multisport, "multisport"),
        ] {
            assert_eq!(serde_json::to_value(kind).unwrap(), text);
            assert_eq!(kind.as_str(), text);
        }
        assert!(serde_json::from_str::<MultisportKind>(r#""relay""#).is_err());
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
