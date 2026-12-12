//! Gear, saved workouts, training plans and weekly reports from Garmin Connect
//! `DI-Connect-Fitness` (ADR-017, design D5). None of these rows hold account fields:
//! the import stored only typed, allowlisted values.

use std::collections::BTreeSet;

use rusqlite::{Connection, Row};
use serde::Serialize;
use ts_rs::TS;

use crate::import::garmin_json::{GarminWorkoutStep, PlanSession};
use crate::{Error, Result};

/// One shoe, bike or other item of gear.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct GearRow {
    pub gear_key: String,
    pub display_name: Option<String>,
    pub make_name: Option<String>,
    pub model_name: Option<String>,
    /// For example `Shoes` or `Bike`.
    pub gear_type: Option<String>,
    /// Garmin's status text, for example `active` or `retired`.
    pub status: Option<String>,
    /// True when Garmin marks it retired or it has an end date.
    pub retired: bool,
    pub date_begin: Option<String>,
    pub date_end: Option<String>,
    /// The distance limit the owner set, in metres.
    pub max_distance_m: Option<f64>,
    /// The distance Garmin Connect reported at export, in metres.
    pub reported_distance_m: Option<f64>,
    #[ts(type = "number | null")]
    pub reported_activities: Option<i64>,
}

/// One saved Garmin Connect workout with its steps.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ImportedWorkoutRow {
    pub workout_key: String,
    pub name: String,
    pub sport: Option<String>,
    pub description: Option<String>,
    pub estimated_duration_s: Option<f64>,
    pub estimated_distance_m: Option<f64>,
    pub updated_date: Option<String>,
    pub steps: Vec<GarminWorkoutStep>,
}

/// One Garmin Connect training plan with its dated sessions.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ImportedTrainingPlanRow {
    pub plan_key: String,
    pub name: String,
    pub plan_type: Option<String>,
    pub sport: Option<String>,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub status: Option<String>,
    pub sessions: Vec<PlanSession>,
}

/// One week of a Garmin Connect weekly training report.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct WeeklyTrainingReportRow {
    pub week_start_date: String,
    pub week_end_date: Option<String>,
    #[ts(type = "number | null")]
    pub activity_count: Option<i64>,
    pub distance_m: Option<f64>,
    pub duration_s: Option<f64>,
    #[ts(type = "number | null")]
    pub calories: Option<i64>,
}

/// Every item of gear: active first, then by start date (newest first) and name.
///
/// # Errors
/// [`Error::Sqlite`] when the read fails.
pub fn list_gear(conn: &Connection) -> Result<Vec<GearRow>> {
    let mut stmt = conn.prepare_cached(
        "SELECT gear_key, display_name, make_name, model_name, gear_type, status, \
         (date_end IS NOT NULL OR lower(COALESCE(status, '')) = 'retired') AS retired, \
         date_begin, date_end, max_distance_m, reported_distance_m, reported_activities \
         FROM gear ORDER BY retired, date_begin DESC, display_name, gear_key",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(GearRow {
            gear_key: r.get(0)?,
            display_name: r.get(1)?,
            make_name: r.get(2)?,
            model_name: r.get(3)?,
            gear_type: r.get(4)?,
            status: r.get(5)?,
            retired: r.get(6)?,
            date_begin: r.get(7)?,
            date_end: r.get(8)?,
            max_distance_m: r.get(9)?,
            reported_distance_m: r.get(10)?,
            reported_activities: r.get(11)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// Every saved workout, by name, except the ones in `hidden` (workouts the owner deleted,
/// see [`crate::hidden_workouts`]).
///
/// # Errors
/// [`Error::Sqlite`] when the read fails; [`Error::Json`] when stored steps cannot be read
/// (a rebuild writes them again).
pub fn list_imported_workouts(
    conn: &Connection,
    hidden: &BTreeSet<String>,
) -> Result<Vec<ImportedWorkoutRow>> {
    let mut stmt = conn.prepare_cached(
        "SELECT workout_key, name, sport, description, estimated_duration_s, \
         estimated_distance_m, updated_date, steps_json FROM imported_workouts \
         ORDER BY name COLLATE NOCASE, workout_key",
    )?;
    let mut rows = stmt.query([])?;
    let mut workouts = Vec::new();
    while let Some(r) = rows.next()? {
        let workout_key: String = r.get(0)?;
        if hidden.contains(&workout_key) {
            continue;
        }
        workouts.push(ImportedWorkoutRow {
            workout_key,
            name: r.get(1)?,
            sport: r.get(2)?,
            description: r.get(3)?,
            estimated_duration_s: r.get(4)?,
            estimated_distance_m: r.get(5)?,
            updated_date: r.get(6)?,
            steps: from_json(r, 7)?,
        });
    }
    Ok(workouts)
}

/// Every training plan with its sessions, newest start first. The read-only hook for the
/// training calendar (`add-training-calendar`).
///
/// # Errors
/// [`Error::Sqlite`] when the read fails; [`Error::Json`] when stored sessions cannot be
/// read.
pub fn list_imported_training_plans(conn: &Connection) -> Result<Vec<ImportedTrainingPlanRow>> {
    let mut stmt = conn.prepare_cached(
        "SELECT plan_key, name, plan_type, sport, start_date, end_date, status, sessions_json \
         FROM imported_training_plans ORDER BY start_date DESC, name, plan_key",
    )?;
    let mut rows = stmt.query([])?;
    let mut plans = Vec::new();
    while let Some(r) = rows.next()? {
        plans.push(ImportedTrainingPlanRow {
            plan_key: r.get(0)?,
            name: r.get(1)?,
            plan_type: r.get(2)?,
            sport: r.get(3)?,
            start_date: r.get(4)?,
            end_date: r.get(5)?,
            status: r.get(6)?,
            sessions: from_json(r, 7)?,
        });
    }
    Ok(plans)
}

/// Every weekly report, oldest week first.
///
/// # Errors
/// [`Error::Sqlite`] when the read fails.
pub fn list_weekly_training_reports(conn: &Connection) -> Result<Vec<WeeklyTrainingReportRow>> {
    let mut stmt = conn.prepare_cached(
        "SELECT week_start_date, week_end_date, activity_count, distance_m, duration_s, \
         calories FROM weekly_training_reports ORDER BY week_start_date",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(WeeklyTrainingReportRow {
            week_start_date: r.get(0)?,
            week_end_date: r.get(1)?,
            activity_count: r.get(2)?,
            distance_m: r.get(3)?,
            duration_s: r.get(4)?,
            calories: r.get(5)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// Reads a JSON text column into `T`.
fn from_json<T: serde::de::DeserializeOwned>(row: &Row<'_>, index: usize) -> Result<T> {
    let text: String = row.get(index)?;
    serde_json::from_str(&text).map_err(Error::from)
}

#[cfg(test)]
#[path = "fitness_library_tests.rs"]
mod tests;
