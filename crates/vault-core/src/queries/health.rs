//! All-day and activity-fallback heart-rate and steps queries (ADR-014).

use std::collections::HashMap;

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use ts_rs::TS;

use super::health_common::{
    DAILY_SPAN_MAX_DAYS, HealthKind, WEEKLY_SPAN_MAX_DAYS, data_source, health_date_bounds,
    list_health_years, mean_u8, month_label, month_starts_between, resolve_custom_bounds,
    short_day_label,
};
pub use super::health_common::{HealthDataSource, HealthGranularity, HealthRange, StepsGrouping};
pub use super::health_steps::{StepsBucket, StepsSummary, get_steps_summary};
use super::period::{format_local_date, monday_of_week, parse_local_days};
use crate::Result;

/// One point on a Heart Rate chart (intraday sample, daily resting/high, weekly or monthly avg).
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
    pub granularity: HealthGranularity,
    pub start_date: String,
    pub end_date: String,
    pub available_years: Vec<i32>,
    pub avg_resting: Option<u8>,
    pub avg_high: Option<u8>,
    pub points: Vec<HeartRatePoint>,
}

/// Returns heart-rate data for `range` ending on `end_date` (`YYYY-MM-DD`).
///
/// Merges `monitoring_days` and `activities` per local date so dates with 24/7 monitoring
/// use monitoring data while dates without monitoring data fall back to recorded activities.
///
/// # Errors
/// [`crate::Error::InvalidInput`] when `start_date` or `end_date` is invalid;
/// [`crate::Error::Sqlite`] on query errors.
pub fn get_heart_rate_summary(
    conn: &Connection,
    range: HealthRange,
    start_date: Option<&str>,
    end_date: &str,
) -> Result<HeartRateSummary> {
    let end_days = parse_local_days(end_date)?;
    let available_years = list_health_years(conn)?;
    match range {
        HealthRange::Day1 => hr_day1(conn, end_date, available_years),
        HealthRange::Days7 => hr_daily_range(conn, end_days - 6, end_days, available_years),
        HealthRange::Weeks4 => hr_daily_range(conn, end_days - 27, end_days, available_years),
        HealthRange::Year1 => {
            let start_monday = monday_of_week(end_days) - 51 * 7;
            hr_weekly_range(conn, start_monday, end_days, end_date, available_years)
        }
        HealthRange::All => hr_all(conn, end_date, available_years),
        HealthRange::Custom => {
            let (start_days, custom_end_days, start_str, end_str) =
                resolve_custom_bounds(start_date, end_date)?;
            hr_span(
                conn,
                start_days,
                custom_end_days,
                &start_str,
                &end_str,
                available_years,
            )
        }
    }
}

fn hr_all(
    conn: &Connection,
    fallback_end: &str,
    available_years: Vec<i32>,
) -> Result<HeartRateSummary> {
    let Some((min_date, max_date)) = health_date_bounds(conn, HealthKind::HeartRate)? else {
        return Ok(HeartRateSummary {
            source: HealthDataSource::Empty,
            granularity: HealthGranularity::Monthly,
            start_date: fallback_end.to_owned(),
            end_date: fallback_end.to_owned(),
            available_years,
            avg_resting: None,
            avg_high: None,
            points: Vec::new(),
        });
    };
    let start_days = parse_local_days(&min_date)?;
    let end_days = parse_local_days(&max_date)?;
    hr_span(
        conn,
        start_days,
        end_days,
        &min_date,
        &max_date,
        available_years,
    )
}

fn hr_span(
    conn: &Connection,
    start_days: i64,
    end_days: i64,
    start_date: &str,
    end_date: &str,
    available_years: Vec<i32>,
) -> Result<HeartRateSummary> {
    let span = end_days - start_days + 1;
    if span <= 1 {
        return hr_day1(conn, end_date, available_years);
    }
    if span <= DAILY_SPAN_MAX_DAYS {
        return hr_daily_range(conn, start_days, end_days, available_years);
    }
    if span <= WEEKLY_SPAN_MAX_DAYS {
        return hr_weekly_range(conn, start_days, end_days, end_date, available_years);
    }
    hr_monthly_range(conn, start_date, end_date, available_years)
}

fn hr_day1(conn: &Connection, date: &str, available_years: Vec<i32>) -> Result<HeartRateSummary> {
    let monitoring = hr_day1_monitoring(conn, date, &available_years)?;
    if monitoring.source != HealthDataSource::Empty {
        return Ok(monitoring);
    }
    hr_day1_fallback(conn, date, available_years)
}

fn hr_day1_monitoring(
    conn: &Connection,
    date: &str,
    available_years: &[i32],
) -> Result<HeartRateSummary> {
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
        source: data_source(true, has_data),
        granularity: HealthGranularity::Intraday,
        start_date: date.to_owned(),
        end_date: date.to_owned(),
        available_years: available_years.to_vec(),
        avg_resting,
        avg_high,
        points,
    })
}

fn hr_day1_fallback(
    conn: &Connection,
    date: &str,
    available_years: Vec<i32>,
) -> Result<HeartRateSummary> {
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
    Ok(HeartRateSummary {
        source: data_source(false, !points.is_empty()),
        granularity: HealthGranularity::Intraday,
        start_date: date.to_owned(),
        end_date: date.to_owned(),
        available_years,
        avg_resting: resting_vals.into_iter().min(),
        avg_high: high_vals.into_iter().max(),
        points,
    })
}

fn hr_daily_range(
    conn: &Connection,
    start_days: i64,
    end_days: i64,
    available_years: Vec<i32>,
) -> Result<HeartRateSummary> {
    let start_date = format_local_date(start_days);
    let end_date = format_local_date(end_days);
    let (by_date, used_monitoring) = load_daily_hr(conn, &start_date, &end_date)?;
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
        source: data_source(used_monitoring, has_data),
        granularity: HealthGranularity::Daily,
        start_date,
        end_date,
        available_years,
        avg_resting: mean_u8(&resting_vals),
        avg_high: mean_u8(&high_vals),
        points,
    })
}

/// Loads and averages from the exact `start_days`; only the week buckets start on its
/// Monday, so a range that starts midweek never counts the days before it.
fn hr_weekly_range(
    conn: &Connection,
    start_days: i64,
    end_days: i64,
    end_date: &str,
    available_years: Vec<i32>,
) -> Result<HeartRateSummary> {
    let start_monday = monday_of_week(start_days);
    let end_monday = monday_of_week(end_days);
    let start_date = format_local_date(start_days);
    let (by_date, used_monitoring) = load_daily_hr(conn, &start_date, end_date)?;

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

    let week_count = ((end_monday - start_monday) / 7 + 1).max(1);
    let mut points = Vec::with_capacity(usize::try_from(week_count).unwrap_or(0));
    let mut all_resting = Vec::new();
    let mut all_high = Vec::new();
    for week_idx in 0..week_count {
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
        source: data_source(used_monitoring, has_data),
        granularity: HealthGranularity::Weekly,
        start_date,
        end_date: end_date.to_owned(),
        available_years,
        avg_resting: mean_u8(&all_resting),
        avg_high: mean_u8(&all_high),
        points,
    })
}

fn hr_monthly_range(
    conn: &Connection,
    start_date: &str,
    end_date: &str,
    available_years: Vec<i32>,
) -> Result<HeartRateSummary> {
    let (by_date, used_monitoring) = load_daily_hr(conn, start_date, end_date)?;
    let mut month_buckets: HashMap<String, (Vec<u8>, Vec<u8>)> = HashMap::new();
    for (date, (resting, high)) in &by_date {
        let entry = month_buckets.entry(date[..7].to_owned()).or_default();
        if let Some(r) = resting {
            entry.0.push(*r);
        }
        if let Some(h) = high {
            entry.1.push(*h);
        }
    }

    let months = month_starts_between(start_date, end_date)?;
    let mut points = Vec::with_capacity(months.len());
    let mut all_resting = Vec::new();
    let mut all_high = Vec::new();
    for (month_first, year, month) in months {
        let ym = &month_first[..7];
        let (resting, high) = month_buckets
            .get(ym)
            .map_or((None, None), |(rs, hs)| (mean_u8(rs), mean_u8(hs)));
        if let Some(r) = resting {
            all_resting.push(r);
        }
        if let Some(h) = high {
            all_high.push(h);
        }
        points.push(HeartRatePoint {
            label: month_label(year, month),
            date: month_first,
            minute_of_day: None,
            resting,
            high,
            value: None,
        });
    }
    let has_data = !all_resting.is_empty() || !all_high.is_empty();
    Ok(HeartRateSummary {
        source: data_source(used_monitoring, has_data),
        granularity: HealthGranularity::Monthly,
        start_date: start_date.to_owned(),
        end_date: end_date.to_owned(),
        available_years,
        avg_resting: mean_u8(&all_resting),
        avg_high: mean_u8(&all_high),
        points,
    })
}

type DailyHrMap = HashMap<String, (Option<u8>, Option<u8>)>;

/// Merges activity HR and monitoring HR per local date so monitoring data never hides
/// dates that only have activity records.
fn load_daily_hr(
    conn: &Connection,
    start_date: &str,
    end_date: &str,
) -> Result<(DailyHrMap, bool)> {
    let mut map: DailyHrMap = HashMap::new();
    let mut act_stmt = conn.prepare_cached(
        "SELECT date(start_time_utc + utc_offset_s, 'unixepoch') AS local_date, \
                MIN(avg_heart_rate), MAX(max_heart_rate) \
         FROM activities \
         WHERE date(start_time_utc + utc_offset_s, 'unixepoch') >= ?1 \
           AND date(start_time_utc + utc_offset_s, 'unixepoch') <= ?2 \
           AND (avg_heart_rate IS NOT NULL OR max_heart_rate IS NOT NULL) \
         GROUP BY local_date",
    )?;
    let act_rows = act_stmt.query_map(params![start_date, end_date], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, Option<u8>>(1)?,
            r.get::<_, Option<u8>>(2)?,
        ))
    })?;
    for row in act_rows {
        let (date, resting, high) = row?;
        map.insert(date, (resting, high));
    }

    let mut mon_stmt = conn.prepare_cached(
        "SELECT local_date, COALESCE(resting_hr, min_hr), max_hr \
         FROM monitoring_days \
         WHERE local_date >= ?1 AND local_date <= ?2 \
           AND (resting_hr IS NOT NULL OR min_hr IS NOT NULL OR max_hr IS NOT NULL)",
    )?;
    let mon_rows = mon_stmt.query_map(params![start_date, end_date], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, Option<u8>>(1)?,
            r.get::<_, Option<u8>>(2)?,
        ))
    })?;
    let mut used_monitoring = false;
    for row in mon_rows {
        let (date, mon_resting, mon_high) = row?;
        used_monitoring = true;
        let (act_resting, act_high) = map.get(&date).copied().unwrap_or((None, None));
        let resting = mon_resting.or(act_resting);
        let high = match (mon_high, act_high) {
            (Some(m), Some(a)) => Some(m.max(a)),
            (m, a) => m.or(a),
        };
        map.insert(date, (resting, high));
    }
    Ok((map, used_monitoring))
}

#[cfg(test)]
#[path = "health_tests.rs"]
mod tests;
