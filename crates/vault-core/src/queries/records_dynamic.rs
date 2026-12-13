//! Dynamic personal records for any recorded sport outside the built-in groups.
//!
//! Any sport present in `activities` that is not covered by Running, Cycling, Pool Swimming,
//! Strength, or Yoga (such as Hiking, Walking, Rowing, or Skiing) automatically gets a
//! Personal Records tab with universal records computed directly from `activities`.

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use ts_rs::TS;

use super::period::{format_local_date, monday_of_week, parse_local_days};
use super::records::{DateWindow, PersonalRecordRow, RecordUnit, best_grouped_sum};
use crate::Result;

/// Sport-group tabs on the Personal Records page: built-in specialised groups plus any
/// other sport key present in `activities` (for example `"hiking"`, `"walking"`).
#[derive(Debug, Clone, PartialEq, Eq, TS)]
#[ts(export, type = "string")]
pub enum RecordSportGroup {
    Steps,
    Running,
    Cycling,
    PoolSwimming,
    Strength,
    Yoga,
    /// Any other recorded `activities.sport` key discovered automatically.
    Sport(String),
}

impl RecordSportGroup {
    fn as_str(&self) -> &str {
        match self {
            Self::Steps => "steps",
            Self::Running => "running",
            Self::Cycling => "cycling",
            Self::PoolSwimming => "pool_swimming",
            Self::Strength => "strength",
            Self::Yoga => "yoga",
            Self::Sport(sport) => sport.as_str(),
        }
    }
}

impl Serialize for RecordSportGroup {
    fn serialize<S: Serializer>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error> {
        serializer.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for RecordSportGroup {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> std::result::Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        Ok(match value.as_str() {
            "steps" => Self::Steps,
            "running" => Self::Running,
            "cycling" => Self::Cycling,
            "pool_swimming" => Self::PoolSwimming,
            "strength" => Self::Strength,
            "yoga" => Self::Yoga,
            _ => Self::Sport(value),
        })
    }
}

/// Summary of one auto-discovered sport tab on the Personal Records page.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DynamicSportTab {
    /// Normalised sport key from `activities.sport` (for example `"hiking"`, `"walking"`).
    pub sport: String,
    /// Number of achieved records for this sport in the selected time period.
    pub achieved_count: u32,
}

const BUILTIN_SPORTS: &[&str] = &[
    "running",
    "trail_running",
    "treadmill",
    "track",
    "street",
    "trail",
    "cycling",
    "road",
    "mountain",
    "gravel_cycling",
    "indoor_cycling",
    "cyclocross",
    "bmx",
    "track_cycling",
    "hand_cycling",
    "e_bike_fitness",
    "lap_swimming",
    "strength_training",
    "yoga",
    "pilates",
    "flexibility_training",
];

/// Transition legs of multisport activities are not a sport and get no tab (design D2).
/// Every record query below also leaves them out, so asking for the `transition` group by
/// name returns rows with no value.
const DISTINCT_SPORTS_SQL: &str = "\
    SELECT DISTINCT sport FROM activities WHERE sport <> 'transition' ORDER BY sport ASC";

const LONGEST_DISTANCE_SQL: &str = "\
    SELECT distance, COALESCE(timer_time, moving_time, elapsed_time) AS dur, id, sport, \
           date(start_time_utc + utc_offset_s, 'unixepoch') AS local_date \
    FROM activities \
    WHERE sport = ?1 AND sport <> 'transition' AND distance IS NOT NULL AND distance > 0 \
      AND (?2 IS NULL OR date(start_time_utc + utc_offset_s, 'unixepoch') >= ?2) \
      AND (?3 IS NULL OR date(start_time_utc + utc_offset_s, 'unixepoch') <= ?3) \
    ORDER BY distance DESC, start_time_utc DESC \
    LIMIT 1";

const BIGGEST_CLIMB_SQL: &str = "\
    SELECT ascent, id, sport, \
           date(start_time_utc + utc_offset_s, 'unixepoch') AS local_date \
    FROM activities \
    WHERE sport = ?1 AND sport <> 'transition' AND ascent IS NOT NULL AND ascent > 0 \
      AND (?2 IS NULL OR date(start_time_utc + utc_offset_s, 'unixepoch') >= ?2) \
      AND (?3 IS NULL OR date(start_time_utc + utc_offset_s, 'unixepoch') <= ?3) \
    ORDER BY ascent DESC, start_time_utc DESC \
    LIMIT 1";

const LONGEST_SESSION_SQL: &str = "\
    SELECT COALESCE(timer_time, moving_time, elapsed_time) AS dur, id, sport, \
           date(start_time_utc + utc_offset_s, 'unixepoch') AS local_date \
    FROM activities \
    WHERE sport = ?1 AND sport <> 'transition' \
      AND COALESCE(timer_time, moving_time, elapsed_time) > 0 \
      AND (?2 IS NULL OR date(start_time_utc + utc_offset_s, 'unixepoch') >= ?2) \
      AND (?3 IS NULL OR date(start_time_utc + utc_offset_s, 'unixepoch') <= ?3) \
    ORDER BY dur DESC, start_time_utc DESC \
    LIMIT 1";

const MOST_CALORIES_SQL: &str = "\
    SELECT CAST(calories AS REAL) AS kcal, id, sport, \
           date(start_time_utc + utc_offset_s, 'unixepoch') AS local_date \
    FROM activities \
    WHERE sport = ?1 AND sport <> 'transition' AND calories IS NOT NULL AND calories > 0 \
      AND (?2 IS NULL OR date(start_time_utc + utc_offset_s, 'unixepoch') >= ?2) \
      AND (?3 IS NULL OR date(start_time_utc + utc_offset_s, 'unixepoch') <= ?3) \
    ORDER BY calories DESC, start_time_utc DESC \
    LIMIT 1";

const DAILY_COUNTS_SQL: &str = "\
    SELECT date(start_time_utc + utc_offset_s, 'unixepoch') AS local_date, COUNT(*) \
    FROM activities \
    WHERE sport = ?1 AND sport <> 'transition' \
      AND (?2 IS NULL OR date(start_time_utc + utc_offset_s, 'unixepoch') >= ?2) \
      AND (?3 IS NULL OR date(start_time_utc + utc_offset_s, 'unixepoch') <= ?3) \
    GROUP BY local_date \
    ORDER BY local_date ASC";

/// Returns `true` when `sport` is already covered by one of the specialised built-in tabs.
pub(super) fn is_builtin_record_sport(sport: &str) -> bool {
    BUILTIN_SPORTS.contains(&sport) || sport.contains("cycling")
}

/// Discovers every distinct non-built-in sport recorded in `activities` and computes its
/// achieved record count inside `window`.
pub(super) fn list_dynamic_record_tabs(
    conn: &Connection,
    window: &DateWindow,
) -> Result<Vec<DynamicSportTab>> {
    let mut stmt = conn.prepare_cached(DISTINCT_SPORTS_SQL)?;
    let sports = stmt
        .query_map([], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut tabs = Vec::new();
    for sport in sports {
        if is_builtin_record_sport(&sport) {
            continue;
        }
        let rows = compute_dynamic_sport_records(conn, &sport, window)?;
        let achieved_count =
            u32::try_from(rows.iter().filter(|row| row.value.is_some()).count()).unwrap_or(0);
        tabs.push(DynamicSportTab {
            sport,
            achieved_count,
        });
    }
    Ok(tabs)
}

/// Computes the five universal personal-record categories for one recorded sport.
pub(super) fn compute_dynamic_sport_records(
    conn: &Connection,
    sport: &str,
    window: &DateWindow,
) -> Result<Vec<PersonalRecordRow>> {
    let distance_label = distance_category_label(sport);
    let longest_distance = query_distance_record(conn, sport, distance_label, window)?;
    let biggest_climb = query_scalar_record(
        conn,
        BIGGEST_CLIMB_SQL,
        sport,
        "biggest_climb",
        "Biggest Climb",
        RecordUnit::ElevationM,
        window,
    )?;
    let longest_session = query_scalar_record(
        conn,
        LONGEST_SESSION_SQL,
        sport,
        "longest_session",
        "Longest Session",
        RecordUnit::Duration,
        window,
    )?;
    let most_calories = query_scalar_record(
        conn,
        MOST_CALORIES_SQL,
        sport,
        "most_calories",
        "Most Calories",
        RecordUnit::Calories,
        window,
    )?;
    let daily = load_sport_daily_counts(conn, sport, window)?;
    let best_week = best_grouped_sum(&daily, |date| {
        parse_local_days(date).map_or_else(
            |_| date.to_owned(),
            |days| format_local_date(monday_of_week(days)),
        )
    });
    let active_week = PersonalRecordRow {
        category: "most_active_week".into(),
        label: "Most Active Week".into(),
        value: best_week.as_ref().map(|(v, _)| *v),
        unit: RecordUnit::Sessions,
        pace_speed_mps: None,
        activity_id: None,
        activity_sport: None,
        local_date: best_week.map(|(_, date)| date),
    };

    Ok(vec![
        longest_distance,
        biggest_climb,
        longest_session,
        most_calories,
        active_week,
    ])
}

fn distance_category_label(sport: &str) -> &'static str {
    match sport {
        "hiking" => "Longest Hike",
        "walking" | "indoor_walking" | "casual_walking" | "speed_walking" => "Longest Walk",
        _ => "Longest Distance",
    }
}

fn query_distance_record(
    conn: &Connection,
    sport: &str,
    label: &str,
    window: &DateWindow,
) -> Result<PersonalRecordRow> {
    let found = conn
        .prepare_cached(LONGEST_DISTANCE_SQL)?
        .query_row(params![sport, window.start, window.end], |r| {
            Ok((
                r.get::<_, f64>(0)?,
                r.get::<_, Option<f64>>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
            ))
        })
        .optional()?;
    Ok(match found {
        Some((distance, duration, activity_id, activity_sport, local_date)) => {
            let pace_speed_mps = duration
                .filter(|&d| d > 0.0 && distance > 0.0)
                .map(|d| distance / d);
            PersonalRecordRow {
                category: "longest_distance".into(),
                label: label.into(),
                value: Some(distance),
                unit: RecordUnit::DistanceKm,
                pace_speed_mps,
                activity_id: Some(activity_id),
                activity_sport: Some(activity_sport),
                local_date: Some(local_date),
            }
        }
        None => empty_row("longest_distance", label, RecordUnit::DistanceKm),
    })
}

fn query_scalar_record(
    conn: &Connection,
    sql: &str,
    sport: &str,
    category: &str,
    label: &str,
    unit: RecordUnit,
    window: &DateWindow,
) -> Result<PersonalRecordRow> {
    let found = conn
        .prepare_cached(sql)?
        .query_row(params![sport, window.start, window.end], |r| {
            Ok((
                r.get::<_, f64>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
            ))
        })
        .optional()?;
    Ok(match found {
        Some((value, activity_id, activity_sport, local_date)) => PersonalRecordRow {
            category: category.into(),
            label: label.into(),
            value: Some(value),
            unit,
            pace_speed_mps: None,
            activity_id: Some(activity_id),
            activity_sport: Some(activity_sport),
            local_date: Some(local_date),
        },
        None => empty_row(category, label, unit),
    })
}

fn load_sport_daily_counts(
    conn: &Connection,
    sport: &str,
    window: &DateWindow,
) -> Result<Vec<(String, u64)>> {
    let mut stmt = conn.prepare_cached(DAILY_COUNTS_SQL)?;
    let rows = stmt.query_map(params![sport, window.start, window.end], |r| {
        let date: String = r.get(0)?;
        let count: i64 = r.get(1)?;
        Ok((date, u64::try_from(count).unwrap_or(0)))
    })?;
    let mut out = Vec::new();
    for row in rows {
        let (date, count) = row?;
        if count > 0 {
            out.push((date, count));
        }
    }
    Ok(out)
}

fn empty_row(category: &str, label: &str, unit: RecordUnit) -> PersonalRecordRow {
    PersonalRecordRow {
        category: category.into(),
        label: label.into(),
        value: None,
        unit,
        pace_speed_mps: None,
        activity_id: None,
        activity_sport: None,
        local_date: None,
    }
}

#[cfg(test)]
#[path = "records_dynamic_tests.rs"]
mod tests;
