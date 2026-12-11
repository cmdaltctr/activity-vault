//! `DI-Connect-Fitness`: gear, saved workouts, training plans and weekly training reports
//! (ADR-017, D4).
//!
//! Workouts and plans are stored as JSON built from typed structs here, never copied from
//! the export, so account fields (`ownerId`, `author`, profile IDs) cannot leak into them.

use std::collections::BTreeMap;

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;

use super::fields::{
    Obj, count, date, hashed_key, integer, label, nested_text, non_negative, number, rank_of,
    records, sport, text,
};
use super::keeps_new;
use crate::{Error, Result};

/// One item from `*_gear.json`.
#[derive(Debug, Clone, PartialEq)]
pub struct GearItem {
    pub gear_key: String,
    pub display_name: Option<String>,
    pub make_name: Option<String>,
    pub model_name: Option<String>,
    pub gear_type: Option<String>,
    pub status: Option<String>,
    pub date_begin: Option<String>,
    pub date_end: Option<String>,
    pub max_distance_m: Option<f64>,
    pub reported_distance_m: Option<f64>,
    pub reported_activities: Option<i64>,
}

/// A step of a saved workout, or a repeat holding steps.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum WorkoutStepKind {
    Step,
    Repeat,
}

/// One workout step as stored in `imported_workouts.steps_json`. Garmin's keys are kept as
/// plain text (`warmup`, `time`, `heart.rate.zone`); values are in Garmin's units (seconds,
/// metres, metres per second, beats per minute, watts).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct GarminWorkoutStep {
    pub kind: WorkoutStepKind,
    /// `warmup`, `interval`, `recovery`, `rest`, `cooldown`, `repeat` or another key.
    pub step_type: Option<String>,
    /// `time`, `distance`, `lap.button`, `iterations` or another key.
    pub end_condition: Option<String>,
    pub end_value: Option<f64>,
    /// `no.target`, `heart.rate.zone`, `pace.zone`, `power.zone`, `cadence` or another key.
    pub target_type: Option<String>,
    pub target_low: Option<f64>,
    pub target_high: Option<f64>,
    /// How many times a repeat runs.
    pub iterations: Option<u32>,
    /// The steps inside a repeat, in order. Empty for a plain step.
    pub steps: Vec<GarminWorkoutStep>,
}

/// One saved workout from `*_workout.json`.
#[derive(Debug, Clone, PartialEq)]
pub struct ImportedWorkout {
    pub workout_key: String,
    pub name: String,
    pub sport: Option<String>,
    pub description: Option<String>,
    pub estimated_duration_s: Option<f64>,
    pub estimated_distance_m: Option<f64>,
    pub updated_date: Option<String>,
    pub steps: Vec<GarminWorkoutStep>,
}

/// One dated session of a training plan, as stored in `sessions_json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PlanSession {
    /// `YYYY-MM-DD`.
    pub date: String,
    pub title: Option<String>,
    pub sport: Option<String>,
    /// The `imported_workouts.workout_key` of the session's workout, when Garmin names one.
    pub workout_key: Option<String>,
}

/// One plan from `*_trainingPlan.json`.
#[derive(Debug, Clone, PartialEq)]
pub struct ImportedPlan {
    pub plan_key: String,
    pub name: String,
    pub plan_type: Option<String>,
    pub sport: Option<String>,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub status: Option<String>,
    pub sessions: Vec<PlanSession>,
}

/// One week from `*_weekly_training_report.json`.
#[derive(Debug, Clone, PartialEq)]
pub struct WeeklyReport {
    pub week_start_date: String,
    pub week_end_date: Option<String>,
    pub activity_count: Option<i64>,
    pub distance_m: Option<f64>,
    pub duration_s: Option<f64>,
    pub calories: Option<i64>,
    /// The report's other numbers, by Garmin's key.
    pub summary: BTreeMap<String, f64>,
}

pub(super) fn parse_gear(value: &Value) -> Vec<GearItem> {
    records(value, &["gear"])
        .into_iter()
        .filter_map(|r| {
            let gear_type = text(r, "gearTypeName");
            let display_name = text(r, "displayName").or_else(|| text(r, "customMakeModel"));
            let date_begin = date(r, "dateBegin");
            let gear_key = text(r, "uuid").or_else(|| label(r, "gearPk")).or_else(|| {
                let parts = [&gear_type, &display_name, &date_begin];
                parts
                    .iter()
                    .any(|p| p.is_some())
                    .then(|| hashed_key(&parts.map(|p| p.as_deref().unwrap_or_default())))
            })?;
            Some(GearItem {
                gear_key,
                display_name,
                make_name: text(r, "gearMakeName"),
                model_name: text(r, "gearModelName"),
                gear_type,
                status: text(r, "gearStatusName"),
                date_begin,
                date_end: date(r, "dateEnd"),
                max_distance_m: non_negative(r, "maximumMeters").filter(|m| *m > 0.0),
                reported_distance_m: non_negative(r, "totalDistance"),
                reported_activities: count(r, "totalActivities"),
            })
        })
        .collect()
}

/// Most levels of nested repeats read from a workout.
const MAX_STEP_DEPTH: usize = 4;

fn parse_steps(list: Option<&Value>, depth: usize) -> Vec<GarminWorkoutStep> {
    let Some(Value::Array(items)) = list else {
        return Vec::new();
    };
    let mut steps: Vec<(i64, GarminWorkoutStep)> = items
        .iter()
        .filter_map(Value::as_object)
        .map(|s| {
            (
                integer(s, "stepOrder").unwrap_or(i64::MAX),
                parse_step(s, depth),
            )
        })
        .collect();
    steps.sort_by_key(|(order, _)| *order);
    steps.into_iter().map(|(_, step)| step).collect()
}

fn parse_step(s: &Obj, depth: usize) -> GarminWorkoutStep {
    let is_repeat = text(s, "type").is_some_and(|t| t.starts_with("Repeat"))
        || nested_text(s, &["stepType", "stepTypeKey"]).as_deref() == Some("repeat");
    let inner = if is_repeat && depth < MAX_STEP_DEPTH {
        parse_steps(s.get("workoutSteps"), depth + 1)
    } else {
        Vec::new()
    };
    GarminWorkoutStep {
        kind: if is_repeat {
            WorkoutStepKind::Repeat
        } else {
            WorkoutStepKind::Step
        },
        step_type: nested_text(s, &["stepType", "stepTypeKey"]),
        end_condition: nested_text(s, &["endCondition", "conditionTypeKey"]),
        end_value: number(s, "endConditionValue"),
        target_type: nested_text(s, &["targetType", "workoutTargetTypeKey"]),
        target_low: number(s, "targetValueOne"),
        target_high: number(s, "targetValueTwo"),
        iterations: integer(s, "numberOfIterations").and_then(|n| u32::try_from(n).ok()),
        steps: inner,
    }
}

fn workout_sport(r: &Obj) -> Option<String> {
    nested_text(r, &["sportType", "sportTypeKey"])
        .or_else(|| sport(r, "sportTypeKey"))
        .map(|s| s.to_ascii_lowercase())
}

pub(super) fn parse_workouts(value: &Value) -> Vec<ImportedWorkout> {
    records(value, &["workoutList"])
        .into_iter()
        .filter_map(|r| {
            let name = text(r, "workoutName")?;
            let sport = workout_sport(r);
            let steps: Vec<GarminWorkoutStep> = match r.get("workoutSegments") {
                Some(Value::Array(segments)) => segments
                    .iter()
                    .filter_map(Value::as_object)
                    .flat_map(|seg| parse_steps(seg.get("workoutSteps"), 0))
                    .collect(),
                _ => Vec::new(),
            };
            let workout_key = label(r, "workoutId").unwrap_or_else(|| {
                let steps_text = serde_json::to_string(&steps).unwrap_or_default();
                hashed_key(&[&name, sport.as_deref().unwrap_or_default(), &steps_text])
            });
            Some(ImportedWorkout {
                workout_key,
                name,
                sport,
                description: text(r, "description"),
                estimated_duration_s: non_negative(r, "estimatedDurationInSecs"),
                estimated_distance_m: non_negative(r, "estimatedDistanceInMeters"),
                updated_date: text(r, "updatedDate").or_else(|| text(r, "createdDate")),
                steps,
            })
        })
        .collect()
}

fn parse_session(t: &Obj) -> Option<PlanSession> {
    let workout = t.get("taskWorkout").and_then(Value::as_object);
    Some(PlanSession {
        date: date(t, "calendarDate")?,
        title: workout
            .and_then(|w| text(w, "workoutName"))
            .or_else(|| text(t, "title")),
        sport: workout.and_then(workout_sport),
        workout_key: workout.and_then(|w| label(w, "workoutId")),
    })
}

pub(super) fn parse_plans(value: &Value) -> Vec<ImportedPlan> {
    records(value, &["trainingPlanList"])
        .into_iter()
        .filter_map(|r| {
            let name = text(r, "name").or_else(|| text(r, "planName"))?;
            let start_date = date(r, "startDate");
            let mut sessions: Vec<PlanSession> = match r.get("taskList") {
                Some(Value::Array(tasks)) => tasks
                    .iter()
                    .filter_map(Value::as_object)
                    .filter_map(parse_session)
                    .collect(),
                _ => Vec::new(),
            };
            sessions.sort_by(|a, b| a.date.cmp(&b.date));
            Some(ImportedPlan {
                plan_key: label(r, "trainingPlanId").unwrap_or_else(|| {
                    hashed_key(&[&name, start_date.as_deref().unwrap_or_default()])
                }),
                name,
                plan_type: text(r, "trainingPlanCategory"),
                sport: nested_text(r, &["trainingType", "typeKey"]).map(|s| s.to_ascii_lowercase()),
                start_date,
                end_date: date(r, "endDate"),
                status: nested_text(r, &["trainingStatus", "statusKey"])
                    .or_else(|| text(r, "status")),
                sessions,
            })
        })
        .collect()
}

/// Weekly report metrics kept in `summary_json`, besides the columns of their own. Only
/// these names are read, so an unknown account, device or location key never reaches the
/// database (ADR-017).
const SUMMARY_KEYS: [&str; 19] = [
    "totalAscent",
    "totalDescent",
    "totalSteps",
    "totalActiveCalories",
    "totalTrainingLoad",
    "trainingLoad",
    "averageHeartRate",
    "maxHeartRate",
    "averageSpeed",
    "maxSpeed",
    "averagePace",
    "averageCadence",
    "averageStrideLength",
    "averagePower",
    "aerobicTrainingEffect",
    "anaerobicTrainingEffect",
    "intensityMinutes",
    "moderateIntensityMinutes",
    "vigorousIntensityMinutes",
];

pub(super) fn parse_weekly_reports(value: &Value) -> Vec<WeeklyReport> {
    records(value, &["weeklyTrainingReportExport"])
        .into_iter()
        .filter_map(|r| {
            let summary = SUMMARY_KEYS
                .iter()
                .filter_map(|key| {
                    let value = r.get(*key)?.as_f64().filter(|v| v.is_finite())?;
                    Some(((*key).to_owned(), value))
                })
                .collect();
            Some(WeeklyReport {
                week_start_date: date(r, "weekStartDate")?,
                week_end_date: date(r, "weekEndDate"),
                activity_count: count(r, "activityCount"),
                distance_m: non_negative(r, "totalDistance"),
                duration_s: non_negative(r, "totalDuration"),
                calories: count(r, "totalCalories"),
                summary,
            })
        })
        .collect()
}

fn to_json<T: Serialize>(value: &T) -> Result<String> {
    serde_json::to_string(value)
        .map_err(|_| Error::InvalidInput("A Garmin Connect record could not be stored.".into()))
}

pub(super) fn store_gear(conn: &Connection, sha: &str, rows: &[GearItem]) -> Result<()> {
    let mut read = conn.prepare_cached(
        "SELECT date_end IS NOT NULL, reported_distance_m, reported_activities, source_sha256 \
         FROM gear WHERE gear_key = ?1",
    )?;
    let mut write = conn.prepare_cached(
        "INSERT OR REPLACE INTO gear (gear_key, display_name, make_name, model_name, gear_type, \
         status, date_begin, date_end, max_distance_m, reported_distance_m, reported_activities, \
         source_sha256) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
    )?;
    for g in rows {
        let stored = read
            .query_row([&g.gear_key], |r| {
                Ok((
                    r.get::<_, bool>(0)?,
                    rank_of(r.get(1)?),
                    r.get::<_, Option<i64>>(2)?,
                    r.get::<_, String>(3)?,
                ))
            })
            .optional()?;
        let new = (
            g.date_end.is_some(),
            rank_of(g.reported_distance_m),
            g.reported_activities,
            sha.to_owned(),
        );
        if keeps_new(stored, &new) {
            write.execute(params![
                g.gear_key,
                g.display_name,
                g.make_name,
                g.model_name,
                g.gear_type,
                g.status,
                g.date_begin,
                g.date_end,
                g.max_distance_m,
                g.reported_distance_m,
                g.reported_activities,
                sha
            ])?;
        }
    }
    Ok(())
}

pub(super) fn store_workouts(conn: &Connection, sha: &str, rows: &[ImportedWorkout]) -> Result<()> {
    let mut read = conn.prepare_cached(
        "SELECT updated_date, source_sha256 FROM imported_workouts WHERE workout_key = ?1",
    )?;
    let mut write = conn.prepare_cached(
        "INSERT OR REPLACE INTO imported_workouts (workout_key, name, sport, description, \
         estimated_duration_s, estimated_distance_m, updated_date, steps_json, source_sha256) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
    )?;
    for w in rows {
        let stored = read
            .query_row([&w.workout_key], |r| {
                Ok((r.get::<_, Option<String>>(0)?, r.get::<_, String>(1)?))
            })
            .optional()?;
        if keeps_new(stored, &(w.updated_date.clone(), sha.to_owned())) {
            write.execute(params![
                w.workout_key,
                w.name,
                w.sport,
                w.description,
                w.estimated_duration_s,
                w.estimated_distance_m,
                w.updated_date,
                to_json(&w.steps)?,
                sha
            ])?;
        }
    }
    Ok(())
}

pub(super) fn store_plans(conn: &Connection, sha: &str, rows: &[ImportedPlan]) -> Result<()> {
    let mut read = conn.prepare_cached(
        "SELECT json_array_length(sessions_json), source_sha256 FROM imported_training_plans \
         WHERE plan_key = ?1",
    )?;
    let mut write = conn.prepare_cached(
        "INSERT OR REPLACE INTO imported_training_plans (plan_key, name, plan_type, sport, \
         start_date, end_date, status, sessions_json, source_sha256) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
    )?;
    for p in rows {
        let stored = read
            .query_row([&p.plan_key], |r| {
                Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))
            })
            .optional()?;
        let sessions = i64::try_from(p.sessions.len()).unwrap_or(i64::MAX);
        if keeps_new(stored, &(sessions, sha.to_owned())) {
            write.execute(params![
                p.plan_key,
                p.name,
                p.plan_type,
                p.sport,
                p.start_date,
                p.end_date,
                p.status,
                to_json(&p.sessions)?,
                sha
            ])?;
        }
    }
    Ok(())
}

pub(super) fn store_weekly_reports(
    conn: &Connection,
    sha: &str,
    rows: &[WeeklyReport],
) -> Result<()> {
    let mut read = conn.prepare_cached(
        "SELECT (activity_count IS NOT NULL) + (distance_m IS NOT NULL) + (duration_s IS NOT NULL) \
         + (calories IS NOT NULL), source_sha256 FROM weekly_training_reports \
         WHERE week_start_date = ?1",
    )?;
    let mut write = conn.prepare_cached(
        "INSERT OR REPLACE INTO weekly_training_reports (week_start_date, week_end_date, \
         activity_count, distance_m, duration_s, calories, summary_json, source_sha256) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
    )?;
    for w in rows {
        let stored = read
            .query_row([&w.week_start_date], |r| {
                Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))
            })
            .optional()?;
        let present = [
            w.activity_count.is_some(),
            w.distance_m.is_some(),
            w.duration_s.is_some(),
            w.calories.is_some(),
        ];
        let filled = i64::try_from(present.iter().filter(|p| **p).count()).unwrap_or(0);
        if keeps_new(stored, &(filled, sha.to_owned())) {
            write.execute(params![
                w.week_start_date,
                w.week_end_date,
                w.activity_count,
                w.distance_m,
                w.duration_s,
                w.calories,
                to_json(&w.summary)?,
                sha
            ])?;
        }
    }
    Ok(())
}

#[cfg(test)]
#[path = "fitness_tests.rs"]
mod tests;
