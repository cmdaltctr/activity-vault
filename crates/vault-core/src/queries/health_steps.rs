//! All-day and activity-fallback steps queries (ADR-014).

use std::collections::HashMap;

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use ts_rs::TS;

use super::health::{HealthDataSource, HealthRange, StepsGrouping};
use super::health_common::{
    DAILY_SPAN_MAX_DAYS, HealthKind, WEEKLY_SPAN_MAX_DAYS, data_source, health_date_bounds,
    list_health_years, month_label, month_starts_between, resolve_custom_bounds, short_day_label,
};
use super::period::{
    format_local_date, monday_of_week, parse_local_date_parts, parse_local_days, shift_months,
};
use crate::Result;

/// One bar on a Steps chart (hourly, daily, weekly or monthly).
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct StepsBucket {
    pub label: String,
    pub date: String,
    pub hour_of_day: Option<u8>,
    #[ts(type = "number")]
    pub steps: u64,
    pub distance_m: f64,
}

/// Steps summary for the selected range and grouping ending on `end_date`.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct StepsSummary {
    pub source: HealthDataSource,
    pub grouping: StepsGrouping,
    pub start_date: String,
    pub end_date: String,
    pub available_years: Vec<i32>,
    #[ts(type = "number")]
    pub total_steps: u64,
    pub total_distance_m: f64,
    pub avg_daily: u32,
    pub avg_weekly: u32,
    pub buckets: Vec<StepsBucket>,
}

/// Returns step counts and distance for `range` ending on `end_date` (`YYYY-MM-DD`).
///
/// Merges `monitoring_days` and `activities` per local date so dates with 24/7 monitoring
/// use monitoring totals while dates without monitoring data fall back to foot activities.
///
/// # Errors
/// [`crate::Error::InvalidInput`] when `start_date` or `end_date` is invalid;
/// [`crate::Error::Sqlite`] on query errors.
pub fn get_steps_summary(
    conn: &Connection,
    range: HealthRange,
    start_date: Option<&str>,
    end_date: &str,
    grouping: StepsGrouping,
) -> Result<StepsSummary> {
    let end_days = parse_local_days(end_date)?;
    let available_years = list_health_years(conn)?;
    match range {
        HealthRange::Day1 => steps_day1(conn, end_date, end_days, available_years),
        HealthRange::Days7 => steps_daily_range(conn, end_days - 6, end_days, available_years),
        HealthRange::Weeks4 => steps_daily_range(conn, end_days - 27, end_days, available_years),
        HealthRange::Year1 => match grouping {
            StepsGrouping::Weekly => {
                let start_monday = monday_of_week(end_days) - 51 * 7;
                steps_weekly_range(conn, start_monday, end_days, end_date, available_years)
            }
            StepsGrouping::Monthly => {
                let (end_year, end_month, _) = parse_local_date_parts(end_date)?;
                let end_month_first = format!("{end_year:04}-{end_month:02}-01");
                let start_date = shift_months(&end_month_first, -11)?;
                steps_monthly_range(conn, &start_date, end_date, available_years)
            }
            StepsGrouping::Daily => {
                steps_daily_range(conn, end_days - 364, end_days, available_years)
            }
        },
        HealthRange::All => steps_all(conn, end_date, grouping, available_years),
        HealthRange::Custom => {
            let (start_days, custom_end_days, start_str, end_str) =
                resolve_custom_bounds(start_date, end_date)?;
            steps_span(
                conn,
                start_days,
                custom_end_days,
                &start_str,
                &end_str,
                grouping,
                available_years,
            )
        }
    }
}

fn steps_all(
    conn: &Connection,
    fallback_end: &str,
    grouping: StepsGrouping,
    available_years: Vec<i32>,
) -> Result<StepsSummary> {
    let Some((min_date, max_date)) = health_date_bounds(conn, HealthKind::Steps)? else {
        return Ok(build_summary(
            false,
            StepsGrouping::Monthly,
            fallback_end.to_owned(),
            fallback_end.to_owned(),
            available_years,
            1,
            0,
            0.0,
            Vec::new(),
        ));
    };
    let start_days = parse_local_days(&min_date)?;
    let end_days = parse_local_days(&max_date)?;
    steps_span(
        conn,
        start_days,
        end_days,
        &min_date,
        &max_date,
        grouping,
        available_years,
    )
}

fn steps_span(
    conn: &Connection,
    start_days: i64,
    end_days: i64,
    start_date: &str,
    end_date: &str,
    grouping: StepsGrouping,
    available_years: Vec<i32>,
) -> Result<StepsSummary> {
    let span = end_days - start_days + 1;
    if span <= 1 {
        return steps_day1(conn, end_date, end_days, available_years);
    }
    if span <= DAILY_SPAN_MAX_DAYS {
        return steps_daily_range(conn, start_days, end_days, available_years);
    }
    if span <= WEEKLY_SPAN_MAX_DAYS && grouping != StepsGrouping::Monthly {
        return steps_weekly_range(conn, start_days, end_days, end_date, available_years);
    }
    steps_monthly_range(conn, start_date, end_date, available_years)
}

fn steps_day1(
    conn: &Connection,
    date: &str,
    day: i64,
    available_years: Vec<i32>,
) -> Result<StepsSummary> {
    let day_row: Option<(u64, f64)> = conn
        .prepare_cached(
            "SELECT COALESCE(steps, 0), COALESCE(distance_m, 0.0) \
             FROM monitoring_days WHERE local_date = ?1",
        )?
        .query_row([date], |r| {
            let s: i64 = r.get(0)?;
            let d: f64 = r.get(1)?;
            Ok((u64::try_from(s).unwrap_or(0), d))
        })
        .optional()?;
    let hourly = load_hourly_buckets(conn, date)?;
    if !hourly.is_empty() {
        let sum_hourly: u64 = hourly.values().sum();
        let total_steps = day_row.map_or(sum_hourly, |(s, _)| s.max(sum_hourly));
        let total_distance_m = day_row.map_or(0.0, |(_, d)| d);
        let buckets = (0_u8..24)
            .map(|hour| {
                let steps = hourly.get(&hour).copied().unwrap_or(0);
                let distance_m = if sum_hourly > 0 {
                    total_distance_m * (steps as f64 / sum_hourly as f64)
                } else {
                    0.0
                };
                StepsBucket {
                    label: format!("{hour:02}:00"),
                    date: date.to_owned(),
                    hour_of_day: Some(hour),
                    steps,
                    distance_m,
                }
            })
            .collect();
        return Ok(build_summary(
            true,
            StepsGrouping::Daily,
            date.to_owned(),
            date.to_owned(),
            available_years,
            1,
            total_steps,
            total_distance_m,
            buckets,
        ));
    }

    let (by_date, used_monitoring) = load_daily_steps(conn, date, date)?;
    let (steps, distance_m) = by_date.get(date).copied().unwrap_or((0, 0.0));
    let buckets = vec![StepsBucket {
        label: short_day_label(day),
        date: date.to_owned(),
        hour_of_day: None,
        steps,
        distance_m,
    }];
    Ok(build_summary(
        used_monitoring,
        StepsGrouping::Daily,
        date.to_owned(),
        date.to_owned(),
        available_years,
        1,
        steps,
        distance_m,
        buckets,
    ))
}

fn load_hourly_buckets(conn: &Connection, date: &str) -> Result<HashMap<u8, u64>> {
    let mut stmt = conn.prepare_cached(
        "SELECT hour_of_day, steps FROM monitoring_step_buckets \
         WHERE local_date = ?1 ORDER BY hour_of_day ASC",
    )?;
    let rows = stmt.query_map([date], |r| {
        let h: u8 = r.get(0)?;
        let s: i64 = r.get(1)?;
        Ok((h, u64::try_from(s).unwrap_or(0)))
    })?;
    let mut map = HashMap::new();
    for row in rows {
        let (hour, steps) = row?;
        map.insert(hour, steps);
    }
    Ok(map)
}

fn steps_daily_range(
    conn: &Connection,
    start_days: i64,
    end_days: i64,
    available_years: Vec<i32>,
) -> Result<StepsSummary> {
    let start_date = format_local_date(start_days);
    let end_date = format_local_date(end_days);
    let (by_date, used_monitoring) = load_daily_steps(conn, &start_date, &end_date)?;
    let mut total_steps = 0_u64;
    let mut total_distance_m = 0.0_f64;
    let mut buckets = Vec::new();
    for day in start_days..=end_days {
        let date = format_local_date(day);
        let (steps, distance_m) = by_date.get(&date).copied().unwrap_or((0, 0.0));
        total_steps += steps;
        total_distance_m += distance_m;
        buckets.push(StepsBucket {
            label: short_day_label(day),
            date,
            hour_of_day: None,
            steps,
            distance_m,
        });
    }
    let day_count = u64::try_from((end_days - start_days + 1).max(1)).unwrap_or(1);
    Ok(build_summary(
        used_monitoring,
        StepsGrouping::Daily,
        start_date,
        end_date,
        available_years,
        day_count,
        total_steps,
        total_distance_m,
        buckets,
    ))
}

/// Loads and totals from the exact `start_days`; only the week buckets start on its Monday,
/// so a range that starts midweek never counts the days before it.
fn steps_weekly_range(
    conn: &Connection,
    start_days: i64,
    end_days: i64,
    end_date: &str,
    available_years: Vec<i32>,
) -> Result<StepsSummary> {
    let start_monday = monday_of_week(start_days);
    let end_monday = monday_of_week(end_days);
    let start_date = format_local_date(start_days);
    let (by_date, used_monitoring) = load_daily_steps(conn, &start_date, end_date)?;

    let mut by_week: HashMap<i64, (u64, f64)> = HashMap::new();
    for (date, (steps, dist)) in &by_date {
        if let Ok(day) = parse_local_days(date) {
            let entry = by_week.entry(monday_of_week(day)).or_insert((0, 0.0));
            entry.0 += *steps;
            entry.1 += *dist;
        }
    }

    let week_count = ((end_monday - start_monday) / 7 + 1).max(1);
    let mut total_steps = 0_u64;
    let mut total_distance_m = 0.0_f64;
    let mut buckets = Vec::with_capacity(usize::try_from(week_count).unwrap_or(0));
    for week_idx in 0..week_count {
        let monday = start_monday + week_idx * 7;
        let (steps, distance_m) = by_week.get(&monday).copied().unwrap_or((0, 0.0));
        total_steps += steps;
        total_distance_m += distance_m;
        buckets.push(StepsBucket {
            label: short_day_label(monday),
            date: format_local_date(monday),
            hour_of_day: None,
            steps,
            distance_m,
        });
    }
    let day_count = u64::try_from((end_days - start_days + 1).max(1)).unwrap_or(1);
    Ok(build_summary(
        used_monitoring,
        StepsGrouping::Weekly,
        start_date,
        end_date.to_owned(),
        available_years,
        day_count,
        total_steps,
        total_distance_m,
        buckets,
    ))
}

fn steps_monthly_range(
    conn: &Connection,
    start_date: &str,
    end_date: &str,
    available_years: Vec<i32>,
) -> Result<StepsSummary> {
    let start_days = parse_local_days(start_date)?;
    let end_days = parse_local_days(end_date)?;
    let (by_date, used_monitoring) = load_daily_steps(conn, start_date, end_date)?;

    let mut by_month: HashMap<String, (u64, f64)> = HashMap::new();
    for (date, (steps, dist)) in &by_date {
        let ym = date[..7].to_owned();
        let entry = by_month.entry(ym).or_insert((0, 0.0));
        entry.0 += *steps;
        entry.1 += *dist;
    }

    let months = month_starts_between(start_date, end_date)?;
    let mut total_steps = 0_u64;
    let mut total_distance_m = 0.0_f64;
    let mut buckets = Vec::with_capacity(months.len());
    for (month_first, y, m) in months {
        let ym = &month_first[..7];
        let (steps, distance_m) = by_month.get(ym).copied().unwrap_or((0, 0.0));
        total_steps += steps;
        total_distance_m += distance_m;
        buckets.push(StepsBucket {
            label: month_label(y, m),
            date: month_first,
            hour_of_day: None,
            steps,
            distance_m,
        });
    }
    let day_count = u64::try_from((end_days - start_days + 1).max(1)).unwrap_or(1);
    Ok(build_summary(
        used_monitoring,
        StepsGrouping::Monthly,
        start_date.to_owned(),
        end_date.to_owned(),
        available_years,
        day_count,
        total_steps,
        total_distance_m,
        buckets,
    ))
}

type DailyStepsMap = HashMap<String, (u64, f64)>;

/// Merges activity steps/distance and monitoring steps/distance per local date so monitoring
/// imports never hide dates that only have recorded activities.
fn load_daily_steps(
    conn: &Connection,
    start_date: &str,
    end_date: &str,
) -> Result<(DailyStepsMap, bool)> {
    let mut map: DailyStepsMap = HashMap::new();
    let mut act_stmt = conn.prepare_cached(
        "SELECT date(start_time_utc + utc_offset_s, 'unixepoch') AS local_date, \
                COALESCE(SUM(steps), 0), \
                COALESCE(SUM(CASE WHEN sport IN ('running', 'walking', 'hiking', 'trail_running', 'treadmill', 'trail', 'track') \
                                  THEN distance ELSE 0.0 END), 0.0) \
         FROM activities \
         WHERE date(start_time_utc + utc_offset_s, 'unixepoch') >= ?1 \
           AND date(start_time_utc + utc_offset_s, 'unixepoch') <= ?2 \
         GROUP BY local_date",
    )?;
    let act_rows = act_stmt.query_map(params![start_date, end_date], |r| {
        let date: String = r.get(0)?;
        let steps: i64 = r.get(1)?;
        let distance_m: f64 = r.get(2)?;
        Ok((date, (u64::try_from(steps).unwrap_or(0), distance_m)))
    })?;
    for row in act_rows {
        let (date, (steps, dist)) = row?;
        if steps > 0 || dist > 0.0 {
            map.insert(date, (steps, dist));
        }
    }

    let mut mon_stmt = conn.prepare_cached(
        "SELECT local_date, COALESCE(steps, 0), COALESCE(distance_m, 0.0) \
         FROM monitoring_days \
         WHERE local_date >= ?1 AND local_date <= ?2 \
           AND (COALESCE(steps, 0) > 0 OR COALESCE(distance_m, 0.0) > 0.0)",
    )?;
    let mon_rows = mon_stmt.query_map(params![start_date, end_date], |r| {
        let date: String = r.get(0)?;
        let steps: i64 = r.get(1)?;
        let distance_m: f64 = r.get(2)?;
        Ok((date, (u64::try_from(steps).unwrap_or(0), distance_m)))
    })?;
    let mut used_monitoring = false;
    for row in mon_rows {
        let (date, (mon_steps, mon_dist)) = row?;
        used_monitoring = true;
        let (act_steps, act_dist) = map.get(&date).copied().unwrap_or((0, 0.0));
        map.insert(date, (mon_steps.max(act_steps), mon_dist.max(act_dist)));
    }
    Ok((map, used_monitoring))
}

#[allow(clippy::too_many_arguments)] // Flat constructor assembling all StepsSummary fields.
fn build_summary(
    use_monitoring: bool,
    grouping: StepsGrouping,
    start_date: String,
    end_date: String,
    available_years: Vec<i32>,
    day_count: u64,
    total_steps: u64,
    total_distance_m: f64,
    buckets: Vec<StepsBucket>,
) -> StepsSummary {
    let has_data = total_steps > 0 || total_distance_m > 0.0;
    let avg_daily = rounded_div_u32(total_steps, day_count);
    let avg_weekly = if day_count < 7 {
        u32::try_from(total_steps).unwrap_or(u32::MAX)
    } else {
        rounded_div_u32(total_steps.saturating_mul(7), day_count)
    };
    StepsSummary {
        source: data_source(use_monitoring, has_data),
        grouping,
        start_date,
        end_date,
        available_years,
        total_steps,
        total_distance_m,
        avg_daily,
        avg_weekly,
        buckets,
    }
}

fn rounded_div_u32(num: u64, den: u64) -> u32 {
    if den == 0 {
        return 0;
    }
    u32::try_from((num + den / 2) / den).unwrap_or(u32::MAX)
}
