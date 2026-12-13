//! `DI-Connect-Metrics`: VO2 Max, Max MET and fitness age, training status and load
//! (ADR-017, D4).

use rusqlite::{Connection, OptionalExtension, params};
use serde_json::Value;

use super::fields::{
    date, flag, integer, label, non_negative, number, rank_of, records, sport, text, utc_date,
    utc_seconds,
};
use super::keeps_new;
use crate::Result;

/// One VO2 Max value from `ActivityVo2Max_*.json`.
#[derive(Debug, Clone, PartialEq)]
pub struct Vo2MaxRecord {
    pub calendar_date: String,
    pub timestamp_utc: i64,
    pub sport: String,
    pub sub_sport: Option<String>,
    pub vo2_max: f64,
    pub garmin_activity_id: Option<i64>,
}

/// One day's Max MET from `MetricsMaxMetData_*.json`.
#[derive(Debug, Clone, PartialEq)]
pub struct MaxMetMetric {
    pub calendar_date: String,
    pub sport: String,
    pub vo2_max: Option<f64>,
    pub max_met: Option<f64>,
    pub max_met_category: Option<String>,
    pub fitness_age: Option<i64>,
    pub fitness_age_description: Option<String>,
    pub calibrated: bool,
}

/// One training status entry from `TrainingHistory_*.json`.
#[derive(Debug, Clone, PartialEq)]
pub struct TrainingHistoryRow {
    pub calendar_date: String,
    pub sport: String,
    pub timestamp_utc: i64,
    pub sub_sport: Option<String>,
    pub training_status: Option<String>,
    pub fitness_level_trend: Option<String>,
    pub load_level_trend: Option<String>,
    pub weekly_load_sum: Option<f64>,
    pub load_tunnel_min: Option<f64>,
    pub load_tunnel_max: Option<f64>,
}

/// Sport name used when a record has none.
const ANY_SPORT: &str = "all";

/// The keys a VO2 Max or training record's time may sit under.
pub(super) const TIMESTAMP_KEYS: [&str; 4] = [
    "timestampGmt",
    "timestampGMT",
    "timestamp",
    "updateTimestamp",
];

/// The record's date, or the UTC day of its time when the date is missing.
fn day_of(r: &super::fields::Obj, timestamp: i64) -> Option<String> {
    date(r, "calendarDate").or_else(|| (timestamp != 0).then(|| utc_date(timestamp)).flatten())
}

pub(super) fn parse_vo2_max(value: &Value) -> Vec<Vo2MaxRecord> {
    records(value, &[])
        .into_iter()
        .filter_map(|r| {
            let timestamp_utc = utc_seconds(r, &TIMESTAMP_KEYS).unwrap_or(0);
            Some(Vo2MaxRecord {
                calendar_date: day_of(r, timestamp_utc)?,
                vo2_max: number(r, "vo2MaxValue").filter(|v| *v > 0.0)?,
                timestamp_utc,
                sport: sport(r, "sport").unwrap_or_else(|| ANY_SPORT.into()),
                sub_sport: sport(r, "subSport"),
                garmin_activity_id: integer(r, "activityId"),
            })
        })
        .collect()
}

pub(super) fn parse_max_met(value: &Value) -> Vec<MaxMetMetric> {
    records(value, &[])
        .into_iter()
        .filter_map(|r| {
            let metric = MaxMetMetric {
                calendar_date: date(r, "calendarDate")?,
                sport: sport(r, "sport").unwrap_or_else(|| ANY_SPORT.into()),
                vo2_max: number(r, "vo2MaxValue").filter(|v| *v > 0.0),
                max_met: number(r, "maxMet").filter(|v| *v > 0.0),
                max_met_category: label(r, "maxMetCategory"),
                fitness_age: integer(r, "fitnessAge").filter(|a| (0..=150).contains(a)),
                fitness_age_description: text(r, "fitnessAgeDescription"),
                calibrated: flag(r, "calibratedData"),
            };
            let useful = metric.vo2_max.is_some()
                || metric.max_met.is_some()
                || metric.fitness_age.is_some();
            useful.then_some(metric)
        })
        .collect()
}

pub(super) fn parse_training_history(value: &Value) -> Vec<TrainingHistoryRow> {
    records(value, &[])
        .into_iter()
        .filter_map(|r| {
            let timestamp_utc = utc_seconds(r, &TIMESTAMP_KEYS).unwrap_or(0);
            Some(TrainingHistoryRow {
                calendar_date: day_of(r, timestamp_utc)?,
                sport: sport(r, "sport").unwrap_or_else(|| ANY_SPORT.into()),
                timestamp_utc,
                sub_sport: sport(r, "subSport"),
                training_status: label(r, "trainingStatus"),
                fitness_level_trend: label(r, "fitnessLevelTrend"),
                load_level_trend: label(r, "loadLevelTrend"),
                weekly_load_sum: non_negative(r, "weeklyTrainingLoadSum"),
                load_tunnel_min: non_negative(r, "loadTunnelMin"),
                load_tunnel_max: non_negative(r, "loadTunnelMax"),
            })
        })
        .collect()
}

/// How many of the optional values are present.
fn filled(values: &[bool]) -> usize {
    values.iter().filter(|present| **present).count()
}

pub(super) fn store_vo2_max(conn: &Connection, sha: &str, rows: &[Vo2MaxRecord]) -> Result<()> {
    let mut read = conn.prepare_cached(
        "SELECT sub_sport IS NOT NULL, garmin_activity_id IS NOT NULL, source_sha256 \
         FROM vo2_max_records WHERE calendar_date = ?1 AND sport = ?2 AND timestamp_utc = ?3",
    )?;
    let mut write = conn.prepare_cached(
        "INSERT OR REPLACE INTO vo2_max_records (calendar_date, sport, timestamp_utc, sub_sport, \
         vo2_max, garmin_activity_id, source_sha256) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
    )?;
    for v in rows {
        let stored = read
            .query_row(params![v.calendar_date, v.sport, v.timestamp_utc], |r| {
                Ok((filled(&[r.get(0)?, r.get(1)?]), r.get::<_, String>(2)?))
            })
            .optional()?;
        let new = (
            filled(&[v.sub_sport.is_some(), v.garmin_activity_id.is_some()]),
            sha.to_owned(),
        );
        if keeps_new(stored, &new) {
            write.execute(params![
                v.calendar_date,
                v.sport,
                v.timestamp_utc,
                v.sub_sport,
                v.vo2_max,
                v.garmin_activity_id,
                sha
            ])?;
        }
    }
    Ok(())
}

pub(super) fn store_max_met(conn: &Connection, sha: &str, rows: &[MaxMetMetric]) -> Result<()> {
    let mut read = conn.prepare_cached(
        "SELECT calibrated, vo2_max IS NOT NULL, max_met IS NOT NULL, fitness_age IS NOT NULL, \
         source_sha256 FROM max_met_metrics WHERE calendar_date = ?1 AND sport = ?2",
    )?;
    let mut write = conn.prepare_cached(
        "INSERT OR REPLACE INTO max_met_metrics (calendar_date, sport, vo2_max, max_met, \
         max_met_category, fitness_age, fitness_age_description, calibrated, source_sha256) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
    )?;
    for m in rows {
        let stored = read
            .query_row(params![m.calendar_date, m.sport], |r| {
                Ok((
                    r.get::<_, bool>(0)?,
                    filled(&[r.get(1)?, r.get(2)?, r.get(3)?]),
                    r.get::<_, String>(4)?,
                ))
            })
            .optional()?;
        let present = [
            m.vo2_max.is_some(),
            m.max_met.is_some(),
            m.fitness_age.is_some(),
        ];
        let new = (m.calibrated, filled(&present), sha.to_owned());
        if keeps_new(stored, &new) {
            write.execute(params![
                m.calendar_date,
                m.sport,
                m.vo2_max,
                m.max_met,
                m.max_met_category,
                m.fitness_age,
                m.fitness_age_description,
                m.calibrated,
                sha
            ])?;
        }
    }
    Ok(())
}

pub(super) fn store_training_history(
    conn: &Connection,
    sha: &str,
    rows: &[TrainingHistoryRow],
) -> Result<()> {
    let mut read = conn.prepare_cached(
        "SELECT weekly_load_sum, training_status IS NOT NULL, source_sha256 FROM training_history \
         WHERE calendar_date = ?1 AND sport = ?2 AND timestamp_utc = ?3",
    )?;
    let mut write = conn.prepare_cached(
        "INSERT OR REPLACE INTO training_history (calendar_date, sport, timestamp_utc, sub_sport, \
         training_status, fitness_level_trend, load_level_trend, weekly_load_sum, \
         load_tunnel_min, load_tunnel_max, source_sha256) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
    )?;
    for t in rows {
        let stored = read
            .query_row(params![t.calendar_date, t.sport, t.timestamp_utc], |r| {
                let load: Option<f64> = r.get(0)?;
                Ok((
                    filled(&[load.is_some(), r.get(1)?]),
                    rank_of(load),
                    r.get::<_, String>(2)?,
                ))
            })
            .optional()?;
        let present = [t.weekly_load_sum.is_some(), t.training_status.is_some()];
        let new = (filled(&present), rank_of(t.weekly_load_sum), sha.to_owned());
        if keeps_new(stored, &new) {
            write.execute(params![
                t.calendar_date,
                t.sport,
                t.timestamp_utc,
                t.sub_sport,
                t.training_status,
                t.fitness_level_trend,
                t.load_level_trend,
                t.weekly_load_sum,
                t.load_tunnel_min,
                t.load_tunnel_max,
                sha
            ])?;
        }
    }
    Ok(())
}

#[cfg(test)]
#[path = "metrics_tests.rs"]
mod tests;
