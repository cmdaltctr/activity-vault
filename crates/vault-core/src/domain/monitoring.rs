//! Daily and intraday wellness data decoded from Garmin monitoring FIT files (ADR-014).

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Everything Rust stores for one monitoring FIT file (`monitoring_b`, `monitoring_daily` or
/// `monitoring_a`), after the UI has decoded and normalised it.
///
/// Holds no coordinates or file paths.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ParsedMonitoring {
    /// `file_id.serial_number` of the recording device; 0 when the file has none.
    pub device_serial: u32,
    /// Product name of the recording device from the file, if known.
    pub device_product: Option<String>,
    /// Daily summaries keyed by local date (`YYYY-MM-DD`).
    pub days: Vec<MonitoringDayInput>,
    /// Intraday heart-rate samples keyed by local date and minute of day.
    pub hr_samples: Vec<MonitoringHrSample>,
    /// Hourly step counts keyed by local date and hour of day.
    pub step_buckets: Vec<MonitoringStepBucket>,
}

/// One local day's wellness summary decoded from a monitoring FIT file.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MonitoringDayInput {
    /// Local calendar date (`YYYY-MM-DD`).
    pub local_date: String,
    /// Total daily steps, when present.
    pub steps: Option<u32>,
    /// Total daily distance in metres, when present.
    pub distance_m: Option<f64>,
    /// Resting heart rate in beats per minute, when present.
    pub resting_hr: Option<u8>,
    /// Minimum heart rate in beats per minute, when present.
    pub min_hr: Option<u8>,
    /// Maximum heart rate in beats per minute, when present.
    pub max_hr: Option<u8>,
}

/// One intraday heart-rate sample decoded from a monitoring FIT file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MonitoringHrSample {
    /// Local calendar date (`YYYY-MM-DD`).
    pub local_date: String,
    /// Minute of the local day (`0..=1439`).
    pub minute_of_day: u16,
    /// Heart rate in beats per minute (`20..=250`).
    pub heart_rate: u8,
}

/// One hourly step bucket decoded from a monitoring FIT file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MonitoringStepBucket {
    /// Local calendar date (`YYYY-MM-DD`).
    pub local_date: String,
    /// Hour of the local day (`0..=23`).
    pub hour_of_day: u8,
    /// Steps taken in this hour.
    pub steps: u32,
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE_JSON: &str = r#"{
        "deviceSerial": 12345,
        "deviceProduct": "fenix5s",
        "days": [{
            "localDate": "2026-12-01",
            "steps": 8420,
            "distanceM": 6200.5,
            "restingHr": 52,
            "minHr": 48,
            "maxHr": 146
        }],
        "hrSamples": [{ "localDate": "2026-12-01", "minuteOfDay": 480, "heartRate": 62 }],
        "stepBuckets": [{ "localDate": "2026-12-01", "hourOfDay": 8, "steps": 1200 }]
    }"#;

    #[test]
    fn camel_case_monitoring_json_parses() {
        let parsed: ParsedMonitoring = serde_json::from_str(SAMPLE_JSON).unwrap();
        assert_eq!(parsed.device_serial, 12_345);
        assert_eq!(parsed.days.len(), 1);
        assert_eq!(parsed.days[0].steps, Some(8_420));
        assert_eq!(parsed.hr_samples[0].minute_of_day, 480);
        assert_eq!(parsed.step_buckets[0].hour_of_day, 8);
    }

    #[test]
    fn monitoring_types_emit_no_bigint_in_typescript() {
        let cfg = ts_rs::Config::default();
        for decl in [
            ParsedMonitoring::decl(&cfg),
            MonitoringDayInput::decl(&cfg),
            MonitoringHrSample::decl(&cfg),
            MonitoringStepBucket::decl(&cfg),
        ] {
            assert!(!decl.contains("bigint"), "{decl}");
        }
    }
}
