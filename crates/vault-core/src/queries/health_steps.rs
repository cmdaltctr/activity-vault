//! All-day and activity-fallback steps queries (ADR-014).

use std::collections::HashMap;

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use ts_rs::TS;

use super::health::{
    HealthDataSource, HealthRange, StepsGrouping, data_source, month_label, short_day_label,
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
    pub start_date: String,
    pub end_date: String,
    #[ts(type = "number")]
    pub total_steps: u64,
    pub total_distance_m: f64,
    pub avg_daily: u32,
    pub avg_weekly: u32,
    pub buckets: Vec<StepsBucket>,
}

/// Returns step counts and distance for `range` ending on `end_date` (`YYYY-MM-DD`).
///
/// Uses `monitoring_days` and `monitoring_step_buckets` when monitoring data exists in the
/// profile; otherwise falls back to summed `activities.steps` and foot-sport
/// `activities.distance`.
///
/// # Errors
/// [`crate::Error::InvalidInput`] when `end_date` is invalid; [`crate::Error::Sqlite`] on
/// query errors.
pub fn get_steps_summary(
    conn: &Connection,
    range: HealthRange,
    end_date: &str,
    grouping: StepsGrouping,
) -> Result<StepsSummary> {
    let end_days = parse_local_days(end_date)?;
    let use_monitoring = has_monitoring_steps(conn)?;
    match range {
        HealthRange::Day1 => steps_day1(conn, end_date, end_days, use_monitoring),
        HealthRange::Days7 => steps_daily_range(conn, end_days - 6, end_days, use_monitoring),
        HealthRange::Weeks4 => steps_daily_range(conn, end_days - 27, end_days, use_monitoring),
        HealthRange::Year1 => match grouping {
            StepsGrouping::Weekly => steps_year_weekly(conn, end_days, end_date, use_monitoring),
            StepsGrouping::Monthly => steps_year_monthly(conn, end_days, end_date, use_monitoring),
            StepsGrouping::Daily => {
                steps_daily_range(conn, end_days - 364, end_days, use_monitoring)
            }
        },
    }
}

fn has_monitoring_steps(conn: &Connection) -> Result<bool> {
    let exists: bool = conn
        .prepare_cached(
            "SELECT EXISTS (SELECT 1 FROM monitoring_days) \
             OR EXISTS (SELECT 1 FROM monitoring_step_buckets)",
        )?
        .query_row([], |r| r.get(0))?;
    Ok(exists)
}

fn steps_day1(
    conn: &Connection,
    date: &str,
    day: i64,
    use_monitoring: bool,
) -> Result<StepsSummary> {
    if use_monitoring {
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
                use_monitoring,
                date.to_owned(),
                date.to_owned(),
                1,
                total_steps,
                total_distance_m,
                buckets,
            ));
        }
        let (steps, distance_m) = day_row.unwrap_or((0, 0.0));
        let buckets = vec![StepsBucket {
            label: short_day_label(day),
            date: date.to_owned(),
            hour_of_day: None,
            steps,
            distance_m,
        }];
        return Ok(build_summary(
            use_monitoring,
            date.to_owned(),
            date.to_owned(),
            1,
            steps,
            distance_m,
            buckets,
        ));
    }

    let by_date = load_daily_steps(conn, date, date, false)?;
    let (steps, distance_m) = by_date.get(date).copied().unwrap_or((0, 0.0));
    let buckets = vec![StepsBucket {
        label: short_day_label(day),
        date: date.to_owned(),
        hour_of_day: None,
        steps,
        distance_m,
    }];
    Ok(build_summary(
        false,
        date.to_owned(),
        date.to_owned(),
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
    use_monitoring: bool,
) -> Result<StepsSummary> {
    let start_date = format_local_date(start_days);
    let end_date = format_local_date(end_days);
    let by_date = load_daily_steps(conn, &start_date, &end_date, use_monitoring)?;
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
        use_monitoring,
        start_date,
        end_date,
        day_count,
        total_steps,
        total_distance_m,
        buckets,
    ))
}

fn steps_year_weekly(
    conn: &Connection,
    end_days: i64,
    end_date: &str,
    use_monitoring: bool,
) -> Result<StepsSummary> {
    let end_monday = monday_of_week(end_days);
    let start_monday = end_monday - 51 * 7;
    let start_date = format_local_date(start_monday);
    let by_date = load_daily_steps(conn, &start_date, end_date, use_monitoring)?;

    let mut by_week: HashMap<i64, (u64, f64)> = HashMap::new();
    for (date, (steps, dist)) in &by_date {
        if let Ok(day) = parse_local_days(date) {
            let entry = by_week.entry(monday_of_week(day)).or_insert((0, 0.0));
            entry.0 += *steps;
            entry.1 += *dist;
        }
    }

    let mut total_steps = 0_u64;
    let mut total_distance_m = 0.0_f64;
    let mut buckets = Vec::with_capacity(52);
    for week_idx in 0..52 {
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
    let day_count = u64::try_from((end_days - start_monday + 1).max(1)).unwrap_or(1);
    Ok(build_summary(
        use_monitoring,
        start_date,
        end_date.to_owned(),
        day_count,
        total_steps,
        total_distance_m,
        buckets,
    ))
}

fn steps_year_monthly(
    conn: &Connection,
    end_days: i64,
    end_date: &str,
    use_monitoring: bool,
) -> Result<StepsSummary> {
    let (end_year, end_month, _) = parse_local_date_parts(end_date)?;
    let end_month_first = format!("{end_year:04}-{end_month:02}-01");
    let start_date = shift_months(&end_month_first, -11)?;
    let start_days = parse_local_days(&start_date)?;
    let by_date = load_daily_steps(conn, &start_date, end_date, use_monitoring)?;

    let mut by_month: HashMap<String, (u64, f64)> = HashMap::new();
    for (date, (steps, dist)) in &by_date {
        let ym = date[..7].to_owned();
        let entry = by_month.entry(ym).or_insert((0, 0.0));
        entry.0 += *steps;
        entry.1 += *dist;
    }

    let mut total_steps = 0_u64;
    let mut total_distance_m = 0.0_f64;
    let mut buckets = Vec::with_capacity(12);
    for offset in 0..12 {
        let month_first = shift_months(&start_date, offset)?;
        let (y, m, _) = parse_local_date_parts(&month_first)?;
        let ym = month_first[..7].to_owned();
        let (steps, distance_m) = by_month.get(&ym).copied().unwrap_or((0, 0.0));
        total_steps += steps;
        total_distance_m += distance_m;
        buckets.push(StepsBucket {
            label: month_label(i64::from(y), u32::from(m)),
            date: month_first,
            hour_of_day: None,
            steps,
            distance_m,
        });
    }
    let day_count = u64::try_from((end_days - start_days + 1).max(1)).unwrap_or(1);
    Ok(build_summary(
        use_monitoring,
        start_date,
        end_date.to_owned(),
        day_count,
        total_steps,
        total_distance_m,
        buckets,
    ))
}

fn load_daily_steps(
    conn: &Connection,
    start_date: &str,
    end_date: &str,
    use_monitoring: bool,
) -> Result<HashMap<String, (u64, f64)>> {
    let sql = if use_monitoring {
        "SELECT local_date, COALESCE(steps, 0), COALESCE(distance_m, 0.0) \
         FROM monitoring_days \
         WHERE local_date >= ?1 AND local_date <= ?2"
    } else {
        "SELECT date(start_time_utc + utc_offset_s, 'unixepoch') AS local_date, \
                COALESCE(SUM(steps), 0), \
                COALESCE(SUM(CASE WHEN sport IN ('running', 'walking', 'hiking', 'trail_running', 'treadmill', 'trail', 'track') \
                                  THEN distance ELSE 0.0 END), 0.0) \
         FROM activities \
         WHERE date(start_time_utc + utc_offset_s, 'unixepoch') >= ?1 \
           AND date(start_time_utc + utc_offset_s, 'unixepoch') <= ?2 \
         GROUP BY local_date"
    };
    let mut stmt = conn.prepare_cached(sql)?;
    let rows = stmt.query_map(params![start_date, end_date], |r| {
        let date: String = r.get(0)?;
        let steps: i64 = r.get(1)?;
        let distance_m: f64 = r.get(2)?;
        Ok((date, (u64::try_from(steps).unwrap_or(0), distance_m)))
    })?;
    let mut map = HashMap::new();
    for row in rows {
        let (date, vals) = row?;
        map.insert(date, vals);
    }
    Ok(map)
}

fn build_summary(
    use_monitoring: bool,
    start_date: String,
    end_date: String,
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
        start_date,
        end_date,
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
