//! VO2 Max, fitness age, training status and weekly load from Garmin Connect
//! `DI-Connect-Metrics` (ADR-017, design D5).
//!
//! Dates are Garmin's `calendar_date`, so the result never depends on the Mac's time zone.
//! "Latest" values are the newest on or before the range's end, so stepping back in time
//! shows what the watch said then.

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use ts_rs::TS;

use super::health_common::HealthRange;
use super::json_range::{calendar_years, window};
use crate::Result;

/// One VO2 Max value.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Vo2MaxPoint {
    pub date: String,
    pub sport: String,
    pub value: f64,
}

/// Fitness age on a day.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct FitnessAgePoint {
    pub date: String,
    pub age: u16,
    pub description: Option<String>,
}

/// Training status on a day. Garmin sends a word (`PRODUCTIVE`) or, in some exports, a
/// number; both arrive as text.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct TrainingStatusPoint {
    pub date: String,
    pub sport: String,
    pub status: String,
    pub fitness_level_trend: Option<String>,
    pub load_level_trend: Option<String>,
}

/// Weekly training load against the optimal load tunnel on a day.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct TrainingLoadPoint {
    pub date: String,
    pub sport: String,
    pub weekly_load: f64,
    pub tunnel_min: Option<f64>,
    pub tunnel_max: Option<f64>,
}

/// The Training & Fitness page for one sport (or all) and a range ending on `end_date`.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct TrainingFitnessSummary {
    /// Every sport with any metric, sorted, for the sport filter.
    pub sports: Vec<String>,
    /// The sport filter applied, or `null` for all sports.
    pub sport: Option<String>,
    pub start_date: String,
    pub end_date: String,
    pub latest_vo2_max: Option<Vo2MaxPoint>,
    pub latest_fitness_age: Option<FitnessAgePoint>,
    pub latest_status: Option<TrainingStatusPoint>,
    pub latest_load: Option<TrainingLoadPoint>,
    /// VO2 Max values in the range, oldest first.
    pub vo2_max_points: Vec<Vo2MaxPoint>,
    /// Weekly load values in the range, oldest first.
    pub load_points: Vec<TrainingLoadPoint>,
    /// Training status entries in the range, newest first.
    pub status_history: Vec<TrainingStatusPoint>,
    /// Every year with any metric, newest first, for the Year picker.
    pub available_years: Vec<i32>,
}

const SPORT_FILTER: &str = "(?1 IS NULL OR sport = ?1)";

/// The first date any read uses for "latest": before every Garmin date.
const EARLIEST: &str = "0000-01-01";

/// Which rows a read returns.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Pick {
    /// Every row in the dates, oldest first (status history: newest first).
    All,
    /// The newest row only.
    Latest,
}

impl Pick {
    /// The sort direction for oldest-first lists.
    fn direction(self) -> &'static str {
        match self {
            Self::All => "ASC",
            Self::Latest => "DESC",
        }
    }

    fn limit(self) -> &'static str {
        match self {
            Self::All => "",
            Self::Latest => "LIMIT 1",
        }
    }
}

/// Training & Fitness for `sport` (all sports when `None`) and `range` ending on `end_date`
/// (`YYYY-MM-DD`). `start_date` is for `Custom`.
///
/// # Errors
/// [`crate::Error::InvalidInput`] for an invalid date or custom range;
/// [`crate::Error::Sqlite`] when a read fails.
pub fn get_training_fitness_summary(
    conn: &Connection,
    sport: Option<&str>,
    range: HealthRange,
    start_date: Option<&str>,
    end_date: &str,
) -> Result<TrainingFitnessSummary> {
    let w = window(range, start_date, end_date, date_bounds(conn, sport)?)?;
    let (start, end) = (w.start_date.as_str(), w.end_date.as_str());
    Ok(TrainingFitnessSummary {
        sports: sports(conn)?,
        sport: sport.map(str::to_owned),
        latest_vo2_max: vo2_max(conn, sport, (EARLIEST, end), Pick::Latest)?.pop(),
        latest_fitness_age: latest_fitness_age(conn, sport, end)?,
        latest_status: statuses(conn, sport, (EARLIEST, end), Pick::Latest)?.pop(),
        latest_load: loads(conn, sport, (EARLIEST, end), Pick::Latest)?.pop(),
        vo2_max_points: vo2_max(conn, sport, (start, end), Pick::All)?,
        load_points: loads(conn, sport, (start, end), Pick::All)?,
        status_history: statuses(conn, sport, (start, end), Pick::All)?,
        available_years: calendar_years(
            conn,
            &["vo2_max_records", "max_met_metrics", "training_history"],
        )?,
        start_date: w.start_date.clone(),
        end_date: w.end_date.clone(),
    })
}

fn sports(conn: &Connection) -> Result<Vec<String>> {
    let mut stmt = conn.prepare_cached(
        "SELECT sport FROM vo2_max_records UNION SELECT sport FROM max_met_metrics \
         UNION SELECT sport FROM training_history ORDER BY 1",
    )?;
    let rows = stmt.query_map([], |r| r.get(0))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

fn date_bounds(conn: &Connection, sport: Option<&str>) -> Result<Option<(String, String)>> {
    let bounds: Option<(Option<String>, Option<String>)> = conn
        .prepare_cached(&format!(
            "SELECT MIN(d), MAX(d) FROM ( \
             SELECT calendar_date AS d FROM vo2_max_records WHERE {SPORT_FILTER} \
             UNION ALL SELECT calendar_date FROM max_met_metrics WHERE {SPORT_FILTER} \
             UNION ALL SELECT calendar_date FROM training_history WHERE {SPORT_FILTER})"
        ))?
        .query_row([sport], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?;
    Ok(bounds.and_then(|(first, last)| first.zip(last)))
}

/// VO2 Max between two dates: from activity records, plus the daily Max MET value on days
/// without one.
fn vo2_max(
    conn: &Connection,
    sport: Option<&str>,
    (start, end): (&str, &str),
    pick: Pick,
) -> Result<Vec<Vo2MaxPoint>> {
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT calendar_date, sport, vo2_max FROM ( \
         SELECT calendar_date, sport, timestamp_utc AS t, vo2_max FROM vo2_max_records \
         WHERE {SPORT_FILTER} AND calendar_date BETWEEN ?2 AND ?3 \
         UNION ALL SELECT m.calendar_date, m.sport, 0, m.vo2_max FROM max_met_metrics m \
         WHERE m.vo2_max IS NOT NULL AND (?1 IS NULL OR m.sport = ?1) \
         AND m.calendar_date BETWEEN ?2 AND ?3 AND NOT EXISTS ( \
         SELECT 1 FROM vo2_max_records v \
         WHERE v.calendar_date = m.calendar_date AND v.sport = m.sport)) \
         ORDER BY calendar_date {dir}, t {dir}, sport {dir} {limit}",
        dir = pick.direction(),
        limit = pick.limit(),
    ))?;
    let rows = stmt.query_map(params![sport, start, end], |r| {
        Ok(Vo2MaxPoint {
            date: r.get(0)?,
            sport: r.get(1)?,
            value: r.get(2)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

fn latest_fitness_age(
    conn: &Connection,
    sport: Option<&str>,
    end: &str,
) -> Result<Option<FitnessAgePoint>> {
    Ok(conn
        .prepare_cached(&format!(
            "SELECT calendar_date, fitness_age, fitness_age_description FROM max_met_metrics \
             WHERE fitness_age IS NOT NULL AND {SPORT_FILTER} AND calendar_date <= ?2 \
             ORDER BY calendar_date DESC, sport DESC LIMIT 1"
        ))?
        .query_row(params![sport, end], |r| {
            Ok(FitnessAgePoint {
                date: r.get(0)?,
                age: r.get(1)?,
                description: r.get(2)?,
            })
        })
        .optional()?)
}

/// Status entries between two dates, newest first.
fn statuses(
    conn: &Connection,
    sport: Option<&str>,
    (start, end): (&str, &str),
    pick: Pick,
) -> Result<Vec<TrainingStatusPoint>> {
    let limit = pick.limit();
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT calendar_date, sport, training_status, fitness_level_trend, load_level_trend \
         FROM training_history WHERE training_status IS NOT NULL AND {SPORT_FILTER} \
         AND calendar_date BETWEEN ?2 AND ?3 \
         ORDER BY calendar_date DESC, timestamp_utc DESC, sport DESC {limit}"
    ))?;
    let rows = stmt.query_map(params![sport, start, end], |r| {
        Ok(TrainingStatusPoint {
            date: r.get(0)?,
            sport: r.get(1)?,
            status: r.get(2)?,
            fitness_level_trend: r.get(3)?,
            load_level_trend: r.get(4)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// Weekly load entries between two dates.
fn loads(
    conn: &Connection,
    sport: Option<&str>,
    (start, end): (&str, &str),
    pick: Pick,
) -> Result<Vec<TrainingLoadPoint>> {
    let (dir, limit) = (pick.direction(), pick.limit());
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT calendar_date, sport, weekly_load_sum, load_tunnel_min, load_tunnel_max \
         FROM training_history WHERE weekly_load_sum IS NOT NULL AND {SPORT_FILTER} \
         AND calendar_date BETWEEN ?2 AND ?3 \
         ORDER BY calendar_date {dir}, timestamp_utc {dir}, sport {dir} {limit}"
    ))?;
    let rows = stmt.query_map(params![sport, start, end], |r| {
        Ok(TrainingLoadPoint {
            date: r.get(0)?,
            sport: r.get(1)?,
            weekly_load: r.get(2)?,
            tunnel_min: r.get(3)?,
            tunnel_max: r.get(4)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

#[cfg(test)]
#[path = "training_fitness_tests.rs"]
mod tests;
