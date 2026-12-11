//! Garmin Connect JSON export files: classify by content, parse, and store (ADR-017, D3).
//!
//! An archived file is named by its hash, so [`classify`] picks the format from the JSON
//! keys alone. Import and rebuild both call [`classify_and_parse`], then [`Parsed::store`]
//! inside the transaction that writes the `files` row, so both give the same rows.
//!
//! - Malformed JSON is [`JsonParse::Malformed`]: the file is recorded as `damaged`.
//! - An empty list, an unknown shape, or a known shape with no usable record is
//!   [`JsonParse::NotSupported`]: the file is recorded as `not_activity` and not archived.
//!
//! When two files hold the same key (overlapping export windows), each table keeps the row
//! that ranks highest by a fixed rule, with `source_sha256` as the last tie-break. The order
//! the files arrive in never changes the result.

mod fields;
mod fitness;
mod hydration;
mod metrics;
mod wellness;

use rusqlite::Connection;
use serde::Serialize;
use serde_json::Value;
use ts_rs::TS;

pub use fitness::{GarminWorkoutStep, PlanSession, WorkoutStepKind};

use self::fields::{Obj, any_has, records};
use super::save::SaveOutcome;
use crate::Result;

/// What happened to one JSON file, in the same shape as a FIT file's result in the UI:
/// saved (with Rust's outcome), not an activity, or damaged with a reason.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(export)]
pub enum JsonImportResult {
    /// Archived and stored, or already seen.
    Saved {
        /// `imported` or `duplicate_file`.
        outcome: SaveOutcome,
    },
    /// An empty list, or a shape no supported format matches. Not archived.
    NotActivity,
    /// Not valid JSON. Not archived.
    Damaged {
        /// Why, in plain words.
        reason: String,
    },
}

/// The 10 supported Garmin Connect JSON formats.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum JsonKind {
    /// `*_sleepData.json`
    SleepData,
    /// `*_AbnormalHrEvents.json`
    AbnormalHrEvents,
    /// `ActivityVo2Max_*.json`
    ActivityVo2Max,
    /// `MetricsMaxMetData_*.json`
    MetricsMaxMetData,
    /// `TrainingHistory_*.json`
    TrainingHistory,
    /// `HydrationLogFile_*.json`
    HydrationLog,
    /// `*_gear.json`
    Gear,
    /// `*_workout.json`
    Workout,
    /// `*_trainingPlan.json`
    TrainingPlan,
    /// `*_weekly_training_report.json`
    WeeklyTrainingReport,
}

/// Wrapper keys that hold a list of records, and the format each one means.
const WRAPPERS: [(&str, JsonKind); 4] = [
    ("gear", JsonKind::Gear),
    ("workoutList", JsonKind::Workout),
    ("trainingPlanList", JsonKind::TrainingPlan),
    ("weeklyTrainingReportExport", JsonKind::WeeklyTrainingReport),
];

/// Record keys that mark a format, checked in this order. Formats that share keys come
/// later than the more specific one (Max MET files also hold `vo2MaxValue`; plans also hold
/// `trainingStatus`).
const MARKERS: [(JsonKind, &[&str]); 10] = [
    (
        JsonKind::SleepData,
        &[
            "sleepStartTimestampGMT",
            "deepSleepSeconds",
            "sleepWindowConfirmationType",
        ],
    ),
    (JsonKind::AbnormalHrEvents, &["abnormalHrEventGMT"]),
    (JsonKind::MetricsMaxMetData, &["maxMet", "fitnessAge"]),
    (JsonKind::ActivityVo2Max, &["vo2MaxValue"]),
    (JsonKind::TrainingPlan, &["trainingPlanId", "planName"]),
    (JsonKind::WeeklyTrainingReport, &["weekStartDate"]),
    (JsonKind::Workout, &["workoutSegments"]),
    (JsonKind::Gear, &["gearPk", "gearTypeName", "gearMakeName"]),
    (
        JsonKind::TrainingHistory,
        &["trainingStatus", "weeklyTrainingLoadSum", "loadTunnelMin"],
    ),
    (
        JsonKind::HydrationLog,
        &[
            "valueInML",
            "estimatedSweatLossInML",
            "measuredSweatLossInML",
            "hydrationSource",
        ],
    ),
];

/// The format of a parsed file, from its keys alone. `None` for an empty list or an
/// unknown shape.
#[must_use]
pub fn classify(value: &Value) -> Option<JsonKind> {
    if let Some(kind) = wrapped_kind(value) {
        return Some(kind);
    }
    let items = records(value, &[]);
    MARKERS
        .iter()
        .find(|(kind, keys)| {
            keys.iter().any(|key| any_has(&items, key)) && extra_check(*kind, &items)
        })
        .map(|(kind, _)| *kind)
}

/// Some formats need a second key besides their marker.
fn extra_check(kind: JsonKind, items: &[&Obj]) -> bool {
    match kind {
        JsonKind::AbnormalHrEvents => any_has(items, "abnormalHrValue"),
        JsonKind::ActivityVo2Max => {
            metrics::TIMESTAMP_KEYS
                .iter()
                .any(|key| any_has(items, key))
                || any_has(items, "activityId")
        }
        JsonKind::Workout => any_has(items, "workoutName"),
        _ => true,
    }
}

/// The format named by a wrapper key, at the top or inside a top-level array.
fn wrapped_kind(value: &Value) -> Option<JsonKind> {
    let tops: Vec<&Value> = match value {
        Value::Array(items) => items.iter().collect(),
        other => vec![other],
    };
    tops.iter()
        .filter_map(|top| top.as_object())
        .find_map(|obj| {
            WRAPPERS
                .iter()
                .find(|(key, _)| obj.get(*key).is_some_and(Value::is_array))
                .map(|(_, kind)| *kind)
        })
}

/// The rows of one file, ready to store.
#[derive(Debug, Clone, PartialEq)]
pub enum Parsed {
    Sleep(Vec<wellness::SleepNight>),
    AbnormalHr(Vec<wellness::AbnormalHrEvent>),
    Vo2Max(Vec<metrics::Vo2MaxRecord>),
    MaxMet(Vec<metrics::MaxMetMetric>),
    TrainingHistory(Vec<metrics::TrainingHistoryRow>),
    Hydration(Vec<hydration::HydrationEntry>),
    Gear(Vec<fitness::GearItem>),
    Workouts(Vec<fitness::ImportedWorkout>),
    TrainingPlans(Vec<fitness::ImportedPlan>),
    WeeklyReports(Vec<fitness::WeeklyReport>),
}

/// What [`classify_and_parse`] found in a file.
#[derive(Debug, Clone, PartialEq)]
pub enum JsonParse {
    /// A supported format with at least one usable record.
    Parsed(Parsed),
    /// An empty list, an unknown shape, or no usable record.
    NotSupported,
    /// Not valid JSON.
    Malformed,
}

/// Reason given for a file that is not valid JSON.
pub const MALFORMED_REASON: &str = "The file is not valid JSON.";

/// Parses a Garmin Connect JSON file and reads its records by format.
#[must_use]
pub fn classify_and_parse(bytes: &[u8]) -> JsonParse {
    let Ok(value) = serde_json::from_slice::<Value>(bytes) else {
        return JsonParse::Malformed;
    };
    let Some(kind) = classify(&value) else {
        return JsonParse::NotSupported;
    };
    let parsed = parse_kind(kind, &value);
    if parsed.is_empty() {
        JsonParse::NotSupported
    } else {
        JsonParse::Parsed(parsed)
    }
}

fn parse_kind(kind: JsonKind, value: &Value) -> Parsed {
    match kind {
        JsonKind::SleepData => Parsed::Sleep(wellness::parse_sleep(value)),
        JsonKind::AbnormalHrEvents => Parsed::AbnormalHr(wellness::parse_abnormal_hr(value)),
        JsonKind::ActivityVo2Max => Parsed::Vo2Max(metrics::parse_vo2_max(value)),
        JsonKind::MetricsMaxMetData => Parsed::MaxMet(metrics::parse_max_met(value)),
        JsonKind::TrainingHistory => {
            Parsed::TrainingHistory(metrics::parse_training_history(value))
        }
        JsonKind::HydrationLog => Parsed::Hydration(hydration::parse_hydration(value)),
        JsonKind::Gear => Parsed::Gear(fitness::parse_gear(value)),
        JsonKind::Workout => Parsed::Workouts(fitness::parse_workouts(value)),
        JsonKind::TrainingPlan => Parsed::TrainingPlans(fitness::parse_plans(value)),
        JsonKind::WeeklyTrainingReport => {
            Parsed::WeeklyReports(fitness::parse_weekly_reports(value))
        }
    }
}

impl Parsed {
    /// How many records the file holds.
    #[must_use]
    pub fn len(&self) -> usize {
        match self {
            Self::Sleep(rows) => rows.len(),
            Self::AbnormalHr(rows) => rows.len(),
            Self::Vo2Max(rows) => rows.len(),
            Self::MaxMet(rows) => rows.len(),
            Self::TrainingHistory(rows) => rows.len(),
            Self::Hydration(rows) => rows.len(),
            Self::Gear(rows) => rows.len(),
            Self::Workouts(rows) => rows.len(),
            Self::TrainingPlans(rows) => rows.len(),
            Self::WeeklyReports(rows) => rows.len(),
        }
    }

    /// True when the file holds no usable record.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// Merges every record into its table, tagged with the file's hash. Call it inside the
    /// transaction that writes the file's `files` row.
    ///
    /// # Errors
    /// [`crate::Error::Sqlite`] when the database refuses a row.
    pub fn store(&self, conn: &Connection, sha: &str) -> Result<()> {
        match self {
            Self::Sleep(rows) => wellness::store_sleep(conn, sha, rows),
            Self::AbnormalHr(rows) => wellness::store_abnormal_hr(conn, sha, rows),
            Self::Vo2Max(rows) => metrics::store_vo2_max(conn, sha, rows),
            Self::MaxMet(rows) => metrics::store_max_met(conn, sha, rows),
            Self::TrainingHistory(rows) => metrics::store_training_history(conn, sha, rows),
            Self::Hydration(rows) => hydration::store_hydration(conn, sha, rows),
            Self::Gear(rows) => fitness::store_gear(conn, sha, rows),
            Self::Workouts(rows) => fitness::store_workouts(conn, sha, rows),
            Self::TrainingPlans(rows) => fitness::store_plans(conn, sha, rows),
            Self::WeeklyReports(rows) => fitness::store_weekly_reports(conn, sha, rows),
        }
    }
}

/// Writes `row` when no stored row has the same key, or the stored one ranks lower.
/// `stored_rank` reads the rank of the stored row; ranks end with the row's source hash, so
/// no two different files tie.
pub(super) fn keeps_new<R: Ord>(stored: Option<R>, new: &R) -> bool {
    stored.is_none_or(|stored| *new > stored)
}

#[cfg(test)]
pub(crate) mod test_support;

#[cfg(test)]
#[path = "mod_tests.rs"]
mod tests;
