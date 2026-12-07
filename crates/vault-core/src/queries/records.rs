//! Personal records queries across sport groups and time windows (ADR-014).

use std::collections::HashMap;

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::period::{format_local_date, monday_of_week, parse_local_days, shift_months};
pub use super::records_dynamic::RecordSportGroup;
use super::records_dynamic::{
    DynamicSportTab, compute_dynamic_sport_records, list_dynamic_record_tabs,
};
use super::records_yoga::compute_yoga_records;
use crate::Result;

/// Time window filter on the Personal Records page.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum RecordPeriod {
    Weeks12,
    Months6,
    Year1,
    AllTime,
}

/// Display unit for [`PersonalRecordRow::value`].
///
/// Distance and elevation values are returned in SI metres (`distance_km` is formatted as km
/// by the UI, `distance_m` and `elevation_m` as whole metres); `duration` is in seconds;
/// `steps` is a plain count (steps or streak days).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum RecordUnit {
    Duration,
    DistanceKm,
    DistanceM,
    ElevationM,
    Steps,
    Calories,
    Days,
    Sessions,
}

/// Achieved canonical record counts per tab for the selected period.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PersonalRecordTabCounts {
    pub steps: u32,
    pub running: u32,
    pub cycling: u32,
    pub pool_swimming: u32,
    pub strength: u32,
    pub yoga: u32,
}

/// One canonical personal-record row. Unachieved categories have `value: None`.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PersonalRecordRow {
    pub category: String,
    pub label: String,
    pub value: Option<f64>,
    pub unit: RecordUnit,
    pub pace_speed_mps: Option<f64>,
    #[ts(type = "number | null")]
    pub activity_id: Option<i64>,
    pub activity_sport: Option<String>,
    pub local_date: Option<String>,
}

/// Response for the Personal Records page: tab badges plus the selected tab's rows.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PersonalRecordsResponse {
    pub tab_counts: PersonalRecordTabCounts,
    /// Auto-discovered tabs for recorded sports outside the built-in groups.
    pub extra_tabs: Vec<DynamicSportTab>,
    pub records: Vec<PersonalRecordRow>,
}

#[derive(Clone, Copy)]
struct CategorySpec {
    category: &'static str,
    label: &'static str,
    unit: RecordUnit,
    lower_wins: bool,
}

const RUNNING_CATEGORIES: &[CategorySpec] = &[
    CategorySpec {
        category: "1k",
        label: "1 km",
        unit: RecordUnit::Duration,
        lower_wins: true,
    },
    CategorySpec {
        category: "1mi",
        label: "1 mi",
        unit: RecordUnit::Duration,
        lower_wins: true,
    },
    CategorySpec {
        category: "5k",
        label: "5K",
        unit: RecordUnit::Duration,
        lower_wins: true,
    },
    CategorySpec {
        category: "10k",
        label: "10K",
        unit: RecordUnit::Duration,
        lower_wins: true,
    },
    CategorySpec {
        category: "half_marathon",
        label: "Half Marathon",
        unit: RecordUnit::Duration,
        lower_wins: true,
    },
    CategorySpec {
        category: "marathon",
        label: "Marathon",
        unit: RecordUnit::Duration,
        lower_wins: true,
    },
    CategorySpec {
        category: "longest_run",
        label: "Longest Run",
        unit: RecordUnit::DistanceKm,
        lower_wins: false,
    },
];

const CYCLING_CATEGORIES: &[CategorySpec] = &[
    CategorySpec {
        category: "40k",
        label: "40 km",
        unit: RecordUnit::Duration,
        lower_wins: true,
    },
    CategorySpec {
        category: "longest_ride",
        label: "Longest Ride",
        unit: RecordUnit::DistanceKm,
        lower_wins: false,
    },
    CategorySpec {
        category: "biggest_climb",
        label: "Biggest Climb",
        unit: RecordUnit::ElevationM,
        lower_wins: false,
    },
];

const SWIM_CATEGORIES: &[CategorySpec] = &[
    CategorySpec {
        category: "100m",
        label: "100 m",
        unit: RecordUnit::Duration,
        lower_wins: true,
    },
    CategorySpec {
        category: "400m",
        label: "400 m",
        unit: RecordUnit::Duration,
        lower_wins: true,
    },
    CategorySpec {
        category: "750m",
        label: "750 m",
        unit: RecordUnit::Duration,
        lower_wins: true,
    },
    CategorySpec {
        category: "1000m",
        label: "1,000 m",
        unit: RecordUnit::Duration,
        lower_wins: true,
    },
    CategorySpec {
        category: "1500m",
        label: "1,500 m",
        unit: RecordUnit::Duration,
        lower_wins: true,
    },
    CategorySpec {
        category: "longest_swim",
        label: "Longest Swim",
        unit: RecordUnit::DistanceM,
        lower_wins: false,
    },
];

const STRENGTH_CATEGORIES: &[CategorySpec] = &[CategorySpec {
    category: "longest_session",
    label: "Longest Session",
    unit: RecordUnit::Duration,
    lower_wins: false,
}];

pub(super) struct DateWindow {
    pub(super) start: Option<String>,
    pub(super) end: Option<String>,
}

/// Returns personal records for `sport_group` within `period` ending on `reference_date`
/// (`YYYY-MM-DD`), alongside achieved record counts for every tab.
///
/// # Errors
/// [`crate::Error::InvalidInput`] when `reference_date` is not a valid `YYYY-MM-DD` date;
/// [`crate::Error::Sqlite`] when a query fails.
pub fn get_personal_records(
    conn: &Connection,
    sport_group: RecordSportGroup,
    period: RecordPeriod,
    reference_date: &str,
) -> Result<PersonalRecordsResponse> {
    let window = period_window(period, reference_date)?;
    let steps_rows = compute_step_records(conn, &window)?;
    let running_rows = query_effort_group(conn, "running", RUNNING_CATEGORIES, &window)?;
    let cycling_rows = query_effort_group(conn, "cycling", CYCLING_CATEGORIES, &window)?;
    let swim_rows = query_effort_group(conn, "pool_swimming", SWIM_CATEGORIES, &window)?;
    let strength_rows = query_effort_group(conn, "strength", STRENGTH_CATEGORIES, &window)?;
    let yoga_rows = compute_yoga_records(conn, &window)?;

    let tab_counts = PersonalRecordTabCounts {
        steps: achieved_count(&steps_rows),
        running: achieved_count(&running_rows),
        cycling: achieved_count(&cycling_rows),
        pool_swimming: achieved_count(&swim_rows),
        strength: achieved_count(&strength_rows),
        yoga: achieved_count(&yoga_rows),
    };
    let extra_tabs = list_dynamic_record_tabs(conn, &window)?;
    let records = match sport_group {
        RecordSportGroup::Steps => steps_rows,
        RecordSportGroup::Running => running_rows,
        RecordSportGroup::Cycling => cycling_rows,
        RecordSportGroup::PoolSwimming => swim_rows,
        RecordSportGroup::Strength => strength_rows,
        RecordSportGroup::Yoga => yoga_rows,
        RecordSportGroup::Sport(ref sport) => compute_dynamic_sport_records(conn, sport, &window)?,
    };
    Ok(PersonalRecordsResponse {
        tab_counts,
        extra_tabs,
        records,
    })
}

fn achieved_count(rows: &[PersonalRecordRow]) -> u32 {
    u32::try_from(rows.iter().filter(|row| row.value.is_some()).count()).unwrap_or(u32::MAX)
}

fn period_window(period: RecordPeriod, reference_date: &str) -> Result<DateWindow> {
    let ref_days = parse_local_days(reference_date)?;
    let start = match period {
        RecordPeriod::Weeks12 => Some(format_local_date(ref_days - 84)),
        RecordPeriod::Months6 => Some(shift_months(reference_date, -6)?),
        RecordPeriod::Year1 => Some(shift_months(reference_date, -12)?),
        RecordPeriod::AllTime => None,
    };
    let end = match period {
        RecordPeriod::AllTime => None,
        _ => Some(reference_date.to_owned()),
    };
    Ok(DateWindow { start, end })
}

fn query_effort_group(
    conn: &Connection,
    sport_group: &str,
    specs: &[CategorySpec],
    window: &DateWindow,
) -> Result<Vec<PersonalRecordRow>> {
    let mut rows = Vec::with_capacity(specs.len());
    for spec in specs {
        let best = query_best_effort(conn, sport_group, *spec, window)?;
        rows.push(best);
    }
    Ok(rows)
}

const BEST_EFFORT_ASC_SQL: &str = "\
    SELECT e.value, e.duration_s, e.distance_m, a.id, a.sport, \
           date(a.start_time_utc + a.utc_offset_s, 'unixepoch') AS local_date \
    FROM activity_efforts e \
    JOIN activities a ON a.id = e.activity_id \
    WHERE e.sport_group = ?1 AND e.category = ?2 \
      AND (?3 IS NULL OR date(a.start_time_utc + a.utc_offset_s, 'unixepoch') >= ?3) \
      AND (?4 IS NULL OR date(a.start_time_utc + a.utc_offset_s, 'unixepoch') <= ?4) \
    ORDER BY e.value ASC, a.start_time_utc DESC \
    LIMIT 1";

const BEST_EFFORT_DESC_SQL: &str = "\
    SELECT e.value, e.duration_s, e.distance_m, a.id, a.sport, \
           date(a.start_time_utc + a.utc_offset_s, 'unixepoch') AS local_date \
    FROM activity_efforts e \
    JOIN activities a ON a.id = e.activity_id \
    WHERE e.sport_group = ?1 AND e.category = ?2 \
      AND (?3 IS NULL OR date(a.start_time_utc + a.utc_offset_s, 'unixepoch') >= ?3) \
      AND (?4 IS NULL OR date(a.start_time_utc + a.utc_offset_s, 'unixepoch') <= ?4) \
    ORDER BY e.value DESC, a.start_time_utc DESC \
    LIMIT 1";

fn query_best_effort(
    conn: &Connection,
    sport_group: &str,
    spec: CategorySpec,
    window: &DateWindow,
) -> Result<PersonalRecordRow> {
    let sql = if spec.lower_wins {
        BEST_EFFORT_ASC_SQL
    } else {
        BEST_EFFORT_DESC_SQL
    };
    let found = conn
        .prepare_cached(sql)?
        .query_row(
            params![sport_group, spec.category, window.start, window.end],
            |r| {
                let value: f64 = r.get(0)?;
                let duration_s: Option<f64> = r.get(1)?;
                let distance_m: Option<f64> = r.get(2)?;
                let activity_id: i64 = r.get(3)?;
                let activity_sport: String = r.get(4)?;
                let local_date: String = r.get(5)?;
                Ok((
                    value,
                    duration_s,
                    distance_m,
                    activity_id,
                    activity_sport,
                    local_date,
                ))
            },
        )
        .optional()?;
    Ok(match found {
        Some((value, duration_s, distance_m, activity_id, activity_sport, local_date)) => {
            let pace_speed_mps = match (distance_m, duration_s) {
                (Some(dist), Some(dur)) if dist > 0.0 && dur > 0.0 => Some(dist / dur),
                _ => None,
            };
            PersonalRecordRow {
                category: spec.category.into(),
                label: spec.label.into(),
                value: Some(value),
                unit: spec.unit,
                pace_speed_mps,
                activity_id: Some(activity_id),
                activity_sport: Some(activity_sport),
                local_date: Some(local_date),
            }
        }
        None => PersonalRecordRow {
            category: spec.category.into(),
            label: spec.label.into(),
            value: None,
            unit: spec.unit,
            pace_speed_mps: None,
            activity_id: None,
            activity_sport: None,
            local_date: None,
        },
    })
}

fn compute_step_records(conn: &Connection, window: &DateWindow) -> Result<Vec<PersonalRecordRow>> {
    let daily = load_daily_steps(conn, window)?;
    let best_day = daily
        .iter()
        .max_by(|a, b| a.1.cmp(&b.1).then_with(|| a.0.cmp(&b.0)))
        .map(|(date, steps)| (*steps as f64, date.clone()));

    let best_week = best_grouped_sum(&daily, |date| {
        parse_local_days(date)
            .map(|d| format_local_date(monday_of_week(d)))
            .unwrap_or_else(|_| date.to_owned())
    });
    let best_month = best_grouped_sum(&daily, |date| format!("{}-01", &date[..7]));
    let best_streak = longest_step_streak(&daily);

    Ok(vec![
        step_row("most_steps_day", "Most Steps in a Day", best_day),
        step_row("most_steps_week", "Most Steps in a Week", best_week),
        step_row("most_steps_month", "Most Steps in a Month", best_month),
        step_row("longest_streak", "Longest Step Streak (Days)", best_streak),
    ])
}

fn step_row(category: &str, label: &str, best: Option<(f64, String)>) -> PersonalRecordRow {
    PersonalRecordRow {
        category: category.into(),
        label: label.into(),
        value: best.as_ref().map(|(v, _)| *v),
        unit: RecordUnit::Steps,
        pace_speed_mps: None,
        activity_id: None,
        activity_sport: None,
        local_date: best.map(|(_, date)| date),
    }
}

fn load_daily_steps(conn: &Connection, window: &DateWindow) -> Result<Vec<(String, u64)>> {
    // Merge monitoring_days and activities per local date using MAX so monitoring imports
    // never hide dates that only have activity steps, and same-day steps never double-count.
    let mut stmt = conn.prepare_cached(
        "SELECT local_date, MAX(steps) AS steps FROM ( \
             SELECT local_date, steps \
             FROM monitoring_days \
             WHERE steps IS NOT NULL AND steps > 0 \
               AND (?1 IS NULL OR local_date >= ?1) \
               AND (?2 IS NULL OR local_date <= ?2) \
             UNION ALL \
             SELECT date(start_time_utc + utc_offset_s, 'unixepoch') AS local_date, SUM(steps) AS steps \
             FROM activities \
             WHERE steps IS NOT NULL AND steps > 0 \
               AND (?1 IS NULL OR date(start_time_utc + utc_offset_s, 'unixepoch') >= ?1) \
               AND (?2 IS NULL OR date(start_time_utc + utc_offset_s, 'unixepoch') <= ?2) \
             GROUP BY local_date \
         ) \
         GROUP BY local_date \
         ORDER BY local_date ASC",
    )?;
    let rows = stmt.query_map(params![window.start, window.end], |r| {
        let date: String = r.get(0)?;
        let steps: i64 = r.get(1)?;
        Ok((date, u64::try_from(steps).unwrap_or(0)))
    })?;
    let mut out = Vec::new();
    for row in rows {
        let (date, steps) = row?;
        if steps > 0 {
            out.push((date, steps));
        }
    }
    Ok(out)
}

pub(super) fn best_grouped_sum(
    daily: &[(String, u64)],
    key_fn: impl Fn(&str) -> String,
) -> Option<(f64, String)> {
    let mut totals: HashMap<String, u64> = HashMap::new();
    for (date, steps) in daily {
        *totals.entry(key_fn(date)).or_insert(0) += steps;
    }
    totals
        .into_iter()
        .max_by(|a, b| a.1.cmp(&b.1).then_with(|| a.0.cmp(&b.0)))
        .map(|(key, total)| (total as f64, key))
}

pub(super) fn longest_step_streak(daily: &[(String, u64)]) -> Option<(f64, String)> {
    let mut best_len: u64 = 0;
    let mut best_end: Option<String> = None;
    let mut cur_len: u64 = 0;
    let mut prev_day: Option<i64> = None;

    for (date, steps) in daily {
        if *steps == 0 {
            continue;
        }
        let Ok(day) = parse_local_days(date) else {
            continue;
        };
        cur_len = match prev_day {
            Some(prev) if day == prev + 1 => cur_len + 1,
            Some(prev) if day == prev => cur_len,
            _ => 1,
        };
        prev_day = Some(day);
        if cur_len >= best_len {
            best_len = cur_len;
            best_end = Some(date.clone());
        }
    }
    best_end.map(|date| (best_len as f64, date))
}

#[cfg(test)]
#[path = "records_tests.rs"]
mod tests;
