//! All-day and activity-fallback heart-rate and steps queries (ADR-014).

use std::collections::HashMap;

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::period::{civil_from_days, format_local_date, monday_of_week, parse_local_days};
use crate::Result;

pub use super::health_steps::{StepsBucket, StepsSummary, get_steps_summary};

const SHORT_MONTHS: [&str; 12] = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/// Time range selector on the Heart Rate and Steps pages.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum HealthRange {
    Day1,
    Days7,
    Weeks4,
    Year1,
}

/// Whether the summary came from monitoring FIT files, activity fallback, or has no data.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum HealthDataSource {
    Monitoring,
    ActivitiesFallback,
    Empty,
}

/// Bucket granularity for the 1-year Steps view.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum StepsGrouping {
    Daily,
    Weekly,
    Monthly,
}

/// One point on a Heart Rate chart (intraday sample, daily resting/high, or weekly average).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct HeartRatePoint {
    pub label: String,
    pub date: String,
    pub minute_of_day: Option<u16>,
    pub resting: Option<u8>,
    pub high: Option<u8>,
    pub value: Option<u8>,
}

/// Heart-rate summary for the selected range ending on `end_date`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct HeartRateSummary {
    pub source: HealthDataSource,
    pub start_date: String,
    pub end_date: String,
    pub avg_resting: Option<u8>,
    pub avg_high: Option<u8>,
    pub points: Vec<HeartRatePoint>,
}

/// Returns heart-rate data for `range` ending on `end_date` (`YYYY-MM-DD`).
///
/// Uses `monitoring_days` and `monitoring_hr_samples` when monitoring data exists in the
/// profile; otherwise falls back to `activities` (`MIN(avg_heart_rate)` and
/// `MAX(max_heart_rate)`).
///
/// # Errors
/// [`crate::Error::InvalidInput`] when `end_date` is invalid; [`crate::Error::Sqlite`] on
/// query errors.
pub fn get_heart_rate_summary(
    conn: &Connection,
    range: HealthRange,
    end_date: &str,
) -> Result<HeartRateSummary> {
    let end_days = parse_local_days(end_date)?;
    let use_monitoring = has_monitoring_hr(conn)?;
    match range {
        HealthRange::Day1 => hr_day1(conn, end_date, use_monitoring),
        HealthRange::Days7 => hr_daily_range(conn, end_days - 6, end_days, use_monitoring),
        HealthRange::Weeks4 => hr_daily_range(conn, end_days - 27, end_days, use_monitoring),
        HealthRange::Year1 => hr_year1(conn, end_days, end_date, use_monitoring),
    }
}

fn has_monitoring_hr(conn: &Connection) -> Result<bool> {
    let exists: bool = conn
        .prepare_cached(
            "SELECT EXISTS (SELECT 1 FROM monitoring_days) \
             OR EXISTS (SELECT 1 FROM monitoring_hr_samples)",
        )?
        .query_row([], |r| r.get(0))?;
    Ok(exists)
}

fn hr_day1(conn: &Connection, date: &str, use_monitoring: bool) -> Result<HeartRateSummary> {
    if use_monitoring {
        return hr_day1_monitoring(conn, date);
    }
    hr_day1_fallback(conn, date)
}

fn hr_day1_monitoring(conn: &Connection, date: &str) -> Result<HeartRateSummary> {
    let day_stats: Option<(Option<u8>, Option<u8>)> = conn
        .prepare_cached(
            "SELECT COALESCE(resting_hr, min_hr), max_hr FROM monitoring_days WHERE local_date = ?1",
        )?
        .query_row([date], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?;
    let mut stmt = conn.prepare_cached(
        "SELECT minute_of_day, heart_rate FROM monitoring_hr_samples \
         WHERE local_date = ?1 ORDER BY minute_of_day ASC",
    )?;
    let rows = stmt.query_map([date], |r| Ok((r.get::<_, u16>(0)?, r.get::<_, u8>(1)?)))?;
    let mut points = Vec::new();
    let mut min_sample: Option<u8> = None;
    let mut max_sample: Option<u8> = None;
    for row in rows {
        let (minute, hr) = row?;
        min_sample = Some(min_sample.map_or(hr, |m| m.min(hr)));
        max_sample = Some(max_sample.map_or(hr, |m| m.max(hr)));
        points.push(HeartRatePoint {
            label: format!("{:02}:{:02}", minute / 60, minute % 60),
            date: date.to_owned(),
            minute_of_day: Some(minute),
            resting: None,
            high: None,
            value: Some(hr),
        });
    }
    let avg_resting = day_stats.and_then(|(r, _)| r).or(min_sample);
    let avg_high = day_stats.and_then(|(_, h)| h).or(max_sample);
    let has_data = !points.is_empty() || avg_resting.is_some() || avg_high.is_some();
    Ok(HeartRateSummary {
        source: if has_data {
            HealthDataSource::Monitoring
        } else {
            HealthDataSource::Empty
        },
        start_date: date.to_owned(),
        end_date: date.to_owned(),
        avg_resting,
        avg_high,
        points,
    })
}

fn hr_day1_fallback(conn: &Connection, date: &str) -> Result<HeartRateSummary> {
    let mut stmt = conn.prepare_cached(
        "SELECT ((start_time_utc + utc_offset_s) % 86400 + 86400) % 86400 / 60 AS minute_of_day, \
                avg_heart_rate, max_heart_rate \
         FROM activities \
         WHERE date(start_time_utc + utc_offset_s, 'unixepoch') = ?1 \
           AND (avg_heart_rate IS NOT NULL OR max_heart_rate IS NOT NULL) \
         ORDER BY start_time_utc ASC",
    )?;
    let rows = stmt.query_map([date], |r| {
        Ok((
            r.get::<_, u16>(0)?,
            r.get::<_, Option<u8>>(1)?,
            r.get::<_, Option<u8>>(2)?,
        ))
    })?;
    let mut points = Vec::new();
    let mut resting_vals = Vec::new();
    let mut high_vals = Vec::new();
    for row in rows {
        let (minute, avg_hr, max_hr) = row?;
        if let Some(r) = avg_hr {
            resting_vals.push(r);
        }
        if let Some(h) = max_hr {
            high_vals.push(h);
        }
        points.push(HeartRatePoint {
            label: format!("{:02}:{:02}", minute / 60, minute % 60),
            date: date.to_owned(),
            minute_of_day: Some(minute),
            resting: avg_hr,
            high: max_hr,
            value: avg_hr.or(max_hr),
        });
    }
    let source = if points.is_empty() {
        HealthDataSource::Empty
    } else {
        HealthDataSource::ActivitiesFallback
    };
    Ok(HeartRateSummary {
        source,
        start_date: date.to_owned(),
        end_date: date.to_owned(),
        avg_resting: resting_vals.into_iter().min(),
        avg_high: high_vals.into_iter().max(),
        points,
    })
}

fn hr_daily_range(
    conn: &Connection,
    start_days: i64,
    end_days: i64,
    use_monitoring: bool,
) -> Result<HeartRateSummary> {
    let start_date = format_local_date(start_days);
    let end_date = format_local_date(end_days);
    let by_date = load_daily_hr(conn, &start_date, &end_date, use_monitoring)?;
    let mut points = Vec::new();
    let mut resting_vals = Vec::new();
    let mut high_vals = Vec::new();
    for day in start_days..=end_days {
        let date = format_local_date(day);
        let (resting, high) = by_date.get(&date).copied().unwrap_or((None, None));
        if let Some(r) = resting {
            resting_vals.push(r);
        }
        if let Some(h) = high {
            high_vals.push(h);
        }
        points.push(HeartRatePoint {
            label: short_day_label(day),
            date,
            minute_of_day: None,
            resting,
            high,
            value: None,
        });
    }
    let has_data = !resting_vals.is_empty() || !high_vals.is_empty();
    Ok(HeartRateSummary {
        source: data_source(use_monitoring, has_data),
        start_date,
        end_date,
        avg_resting: mean_u8(&resting_vals),
        avg_high: mean_u8(&high_vals),
        points,
    })
}

fn hr_year1(
    conn: &Connection,
    end_days: i64,
    end_date: &str,
    use_monitoring: bool,
) -> Result<HeartRateSummary> {
    let end_monday = monday_of_week(end_days);
    let start_monday = end_monday - 51 * 7;
    let start_date = format_local_date(start_monday);
    let by_date = load_daily_hr(conn, &start_date, end_date, use_monitoring)?;

    let mut week_buckets: HashMap<i64, (Vec<u8>, Vec<u8>)> = HashMap::new();
    for (date, (resting, high)) in &by_date {
        if let Ok(day) = parse_local_days(date) {
            let entry = week_buckets.entry(monday_of_week(day)).or_default();
            if let Some(r) = resting {
                entry.0.push(*r);
            }
            if let Some(h) = high {
                entry.1.push(*h);
            }
        }
    }

    let mut points = Vec::with_capacity(52);
    let mut all_resting = Vec::new();
    let mut all_high = Vec::new();
    for week_idx in 0..52 {
        let monday = start_monday + week_idx * 7;
        let (resting, high) = week_buckets
            .get(&monday)
            .map_or((None, None), |(rs, hs)| (mean_u8(rs), mean_u8(hs)));
        if let Some(r) = resting {
            all_resting.push(r);
        }
        if let Some(h) = high {
            all_high.push(h);
        }
        points.push(HeartRatePoint {
            label: short_day_label(monday),
            date: format_local_date(monday),
            minute_of_day: None,
            resting,
            high,
            value: None,
        });
    }
    let has_data = !all_resting.is_empty() || !all_high.is_empty();
    Ok(HeartRateSummary {
        source: data_source(use_monitoring, has_data),
        start_date,
        end_date: end_date.to_owned(),
        avg_resting: mean_u8(&all_resting),
        avg_high: mean_u8(&all_high),
        points,
    })
}

type DailyHrMap = HashMap<String, (Option<u8>, Option<u8>)>;

fn load_daily_hr(
    conn: &Connection,
    start_date: &str,
    end_date: &str,
    use_monitoring: bool,
) -> Result<DailyHrMap> {
    let sql = if use_monitoring {
        "SELECT local_date, COALESCE(resting_hr, min_hr), max_hr \
         FROM monitoring_days \
         WHERE local_date >= ?1 AND local_date <= ?2"
    } else {
        "SELECT date(start_time_utc + utc_offset_s, 'unixepoch') AS local_date, \
                MIN(avg_heart_rate), MAX(max_heart_rate) \
         FROM activities \
         WHERE date(start_time_utc + utc_offset_s, 'unixepoch') >= ?1 \
           AND date(start_time_utc + utc_offset_s, 'unixepoch') <= ?2 \
           AND (avg_heart_rate IS NOT NULL OR max_heart_rate IS NOT NULL) \
         GROUP BY local_date"
    };
    let mut stmt = conn.prepare_cached(sql)?;
    let rows = stmt.query_map(params![start_date, end_date], |r| {
        Ok((
            r.get::<_, String>(0)?,
            (r.get::<_, Option<u8>>(1)?, r.get::<_, Option<u8>>(2)?),
        ))
    })?;
    let mut map = HashMap::new();
    for row in rows {
        let (date, vals) = row?;
        map.insert(date, vals);
    }
    Ok(map)
}

pub(super) fn data_source(use_monitoring: bool, has_data: bool) -> HealthDataSource {
    if !has_data {
        HealthDataSource::Empty
    } else if use_monitoring {
        HealthDataSource::Monitoring
    } else {
        HealthDataSource::ActivitiesFallback
    }
}

pub(super) fn short_day_label(days_since_epoch: i64) -> String {
    let (_year, month, day) = civil_from_days(days_since_epoch);
    let mon = SHORT_MONTHS
        .get(usize::try_from(month.saturating_sub(1)).unwrap_or(0))
        .copied()
        .unwrap_or("Jan");
    format!("{day} {mon}")
}

pub(super) fn month_label(year: i64, month: u32) -> String {
    let mon = SHORT_MONTHS
        .get(usize::try_from(month.saturating_sub(1)).unwrap_or(0))
        .copied()
        .unwrap_or("Jan");
    format!("{mon} {year}")
}

fn mean_u8(values: &[u8]) -> Option<u8> {
    if values.is_empty() {
        return None;
    }
    let sum: u64 = values.iter().map(|&v| u64::from(v)).sum();
    let len = u64::try_from(values.len()).unwrap_or(1);
    let avg = (sum + len / 2) / len;
    u8::try_from(avg).ok()
}

#[cfg(test)]
#[path = "health_tests.rs"]
mod tests;
