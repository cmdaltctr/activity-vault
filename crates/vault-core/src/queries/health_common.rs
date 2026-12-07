//! Shared date-range, year-discovery and bucketing helpers for Heart Rate and Steps queries.

use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::period::{
    civil_from_days, format_local_date, parse_local_date, parse_local_date_parts, parse_local_days,
    shift_months,
};
use crate::{Error, Result};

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
    All,
    Custom,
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

/// Bucket granularity for the Steps view.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum StepsGrouping {
    Daily,
    Weekly,
    Monthly,
}

/// Bucket granularity returned by Heart Rate queries so charts and tooltips format every range.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum HealthGranularity {
    Intraday,
    Daily,
    Weekly,
    Monthly,
}

/// Which health domain is asking for overall data bounds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum HealthKind {
    HeartRate,
    Steps,
}

/// All distinct local years present in monitoring or activity records, newest first.
pub(super) fn list_health_years(conn: &Connection) -> Result<Vec<i32>> {
    let mut stmt = conn.prepare_cached(
        "SELECT DISTINCT year FROM ( \
             SELECT CAST(substr(local_date, 1, 4) AS INTEGER) AS year FROM monitoring_days \
             UNION \
             SELECT CAST(substr(local_date, 1, 4) AS INTEGER) AS year FROM monitoring_hr_samples \
             UNION \
             SELECT CAST(substr(local_date, 1, 4) AS INTEGER) AS year FROM monitoring_step_buckets \
             UNION \
             SELECT CAST(strftime('%Y', start_time_utc + utc_offset_s, 'unixepoch') AS INTEGER) AS year \
             FROM activities \
         ) WHERE year IS NOT NULL ORDER BY year DESC",
    )?;
    let rows = stmt.query_map([], |r| r.get::<_, i32>(0))?;
    let mut years = Vec::new();
    for row in rows {
        years.push(row?);
    }
    Ok(years)
}

/// Earliest and latest local dates (`YYYY-MM-DD`) that carry HR or steps data across
/// both monitoring tables and activities.
pub(super) fn health_date_bounds(
    conn: &Connection,
    kind: HealthKind,
) -> Result<Option<(String, String)>> {
    let sql = match kind {
        HealthKind::HeartRate => {
            "SELECT MIN(d), MAX(d) FROM ( \
                 SELECT local_date AS d FROM monitoring_days \
                 WHERE resting_hr IS NOT NULL OR min_hr IS NOT NULL OR max_hr IS NOT NULL \
                 UNION ALL \
                 SELECT local_date AS d FROM monitoring_hr_samples \
                 UNION ALL \
                 SELECT date(start_time_utc + utc_offset_s, 'unixepoch') AS d FROM activities \
                 WHERE avg_heart_rate IS NOT NULL OR max_heart_rate IS NOT NULL \
             )"
        }
        HealthKind::Steps => {
            "SELECT MIN(d), MAX(d) FROM ( \
                 SELECT local_date AS d FROM monitoring_days \
                 WHERE COALESCE(steps, 0) > 0 OR COALESCE(distance_m, 0.0) > 0.0 \
                 UNION ALL \
                 SELECT local_date AS d FROM monitoring_step_buckets WHERE steps > 0 \
                 UNION ALL \
                 SELECT date(start_time_utc + utc_offset_s, 'unixepoch') AS d FROM activities \
                 WHERE COALESCE(steps, 0) > 0 \
                    OR (sport IN ('running', 'walking', 'hiking', 'trail_running', 'treadmill', 'trail', 'track') \
                        AND COALESCE(distance, 0.0) > 0.0) \
             )"
        }
    };
    let bounds: Option<(Option<String>, Option<String>)> = conn
        .prepare_cached(sql)?
        .query_row([], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?;
    Ok(match bounds {
        Some((Some(min_d), Some(max_d))) => Some((min_d, max_d)),
        _ => None,
    })
}

/// Validates a custom `[start_date, end_date]` range and returns epoch days + normalized strings.
pub(super) fn resolve_custom_bounds(
    start_date: Option<&str>,
    end_date: &str,
) -> Result<(i64, i64, String, String)> {
    let start_str = start_date.ok_or_else(|| {
        Error::InvalidInput("Custom date range requires a start date (YYYY-MM-DD).".into())
    })?;
    parse_local_date(start_str)?;
    parse_local_date(end_date)?;
    let start_days = parse_local_days(start_str)?;
    let end_days = parse_local_days(end_date)?;
    if start_days > end_days {
        return Err(Error::InvalidInput(
            "Start date must be on or before end date.".into(),
        ));
    }
    Ok((
        start_days,
        end_days,
        format_local_date(start_days),
        format_local_date(end_days),
    ))
}

/// Lists every `(YYYY-MM-01, year, month)` from `start_date`'s month through `end_date`'s month.
pub(super) fn month_starts_between(
    start_date: &str,
    end_date: &str,
) -> Result<Vec<(String, i64, u32)>> {
    let (sy, sm, _) = parse_local_date_parts(start_date)?;
    let (ey, em, _) = parse_local_date_parts(end_date)?;
    let total_months = (ey - sy) * 12 + (i32::from(em) - i32::from(sm)) + 1;
    if total_months <= 0 {
        return Ok(Vec::new());
    }
    let first = format!("{sy:04}-{sm:02}-01");
    let mut months = Vec::with_capacity(usize::try_from(total_months).unwrap_or(0));
    for offset in 0..total_months {
        let month_first = shift_months(&first, offset)?;
        let (y, m, _) = parse_local_date_parts(&month_first)?;
        months.push((month_first, i64::from(y), u32::from(m)));
    }
    Ok(months)
}

/// Upper inclusive span threshold (in days) for daily vs weekly vs monthly auto-bucketing.
pub(super) const DAILY_SPAN_MAX_DAYS: i64 = 62;
pub(super) const WEEKLY_SPAN_MAX_DAYS: i64 = 400;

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

pub(super) fn mean_u8(values: &[u8]) -> Option<u8> {
    if values.is_empty() {
        return None;
    }
    let sum: u64 = values.iter().map(|&v| u64::from(v)).sum();
    let len = u64::try_from(values.len()).unwrap_or(1);
    let avg = (sum + len / 2) / len;
    u8::try_from(avg).ok()
}
