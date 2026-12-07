//! Lightweight local-date calendar queries over `activities` only (task 2.2, design D6).
//!
//! Privacy: these queries never read or join `streams` and never return GPS coordinates or
//! route bounds. Local dates come strictly from `start_time_utc + utc_offset_s` with
//! SQLite `'unixepoch'` (never `'localtime'`), so results never depend on `TZ`.

use rusqlite::{Connection, named_params};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::period::LocalRange;
use crate::Result;

/// One completed activity summary for calendar Week and Month views.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CalendarActivityRow {
    /// Activity id, for opening `ActivityPage`.
    #[ts(type = "number")]
    pub id: i64,
    /// Local calendar date (`YYYY-MM-DD`) derived from `start_time_utc + utc_offset_s`.
    pub local_date: String,
    /// Start in Unix seconds (UTC).
    #[ts(type = "number")]
    pub start_time_utc: i64,
    /// Local time minus UTC at the start, in seconds.
    pub utc_offset_s: i32,
    /// Sport key (see `ParsedActivity::sport`).
    pub sport: String,
    /// Non-generic FIT sub-sport, for display.
    pub sub_sport: Option<String>,
    /// Distance in metres; `None` when the activity has none.
    pub distance: Option<f64>,
    /// Moving time in seconds.
    pub moving_time: Option<f64>,
    /// Elapsed time in seconds, pauses included.
    pub elapsed_time: Option<f64>,
    /// Energy in kilocalories.
    pub calories: Option<u32>,
}

/// One active local date summary for the calendar Year view.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CalendarYearDay {
    /// Local calendar date (`YYYY-MM-DD`).
    pub local_date: String,
    /// Number of completed activities on this local date (`>= 1`).
    pub activity_count: u32,
    /// Distinct sport keys recorded on this local date, in chronological start-time order.
    pub sports: Vec<String>,
}

const CALENDAR_ACTIVITIES_SQL: &str = "\
    SELECT id, \
           strftime('%Y-%m-%d', start_time_utc + utc_offset_s, 'unixepoch') AS local_date, \
           start_time_utc, utc_offset_s, sport, sub_sport, distance, moving_time, \
           elapsed_time, calories \
    FROM activities \
    WHERE start_time_utc + utc_offset_s >= :start \
      AND start_time_utc + utc_offset_s < :end \
    ORDER BY start_time_utc ASC, id ASC";

const CALENDAR_YEAR_DAYS_SQL: &str = "\
    SELECT strftime('%Y-%m-%d', start_time_utc + utc_offset_s, 'unixepoch') AS local_date, \
           sport \
    FROM activities \
    WHERE start_time_utc + utc_offset_s >= :start \
      AND start_time_utc + utc_offset_s < :end \
    ORDER BY local_date ASC, start_time_utc ASC, id ASC";

/// Lists completed activities whose local date falls in `[start_date, end_date]` (both
/// inclusive, `YYYY-MM-DD`), ordered chronologically (`start_time_utc ASC, id ASC`).
///
/// # Errors
/// [`crate::Error::InvalidInput`] for an invalid date or `start_date > end_date`;
/// [`crate::Error::Sqlite`] when the query fails.
pub fn list_calendar_activities(
    conn: &Connection,
    start_date: &str,
    end_date: &str,
) -> Result<Vec<CalendarActivityRow>> {
    let range = LocalRange::days(start_date, end_date)?;
    let mut stmt = conn.prepare_cached(CALENDAR_ACTIVITIES_SQL)?;
    let rows = stmt.query_map(
        named_params! { ":start": range.start, ":end": range.end },
        |row| {
            Ok(CalendarActivityRow {
                id: row.get(0)?,
                local_date: row.get(1)?,
                start_time_utc: row.get(2)?,
                utc_offset_s: row.get(3)?,
                sport: row.get(4)?,
                sub_sport: row.get(5)?,
                distance: row.get(6)?,
                moving_time: row.get(7)?,
                elapsed_time: row.get(8)?,
                calories: row.get(9)?,
            })
        },
    )?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// Returns one summary per local date in `year` that has at least one completed activity,
/// ordered by `local_date ASC`, with distinct `sports` in chronological start-time order.
///
/// # Errors
/// [`crate::Error::InvalidInput`] for a year outside `1..=9999`;
/// [`crate::Error::Sqlite`] when the query fails.
pub fn get_calendar_year_days(conn: &Connection, year: i32) -> Result<Vec<CalendarYearDay>> {
    let range = LocalRange::year(year)?;
    let mut stmt = conn.prepare_cached(CALENDAR_YEAR_DAYS_SQL)?;
    let rows = stmt.query_map(
        named_params! { ":start": range.start, ":end": range.end },
        |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
    )?;

    let mut days: Vec<CalendarYearDay> = Vec::new();
    for row in rows {
        let (local_date, sport) = row?;
        if let Some(last) = days.last_mut().filter(|d| d.local_date == local_date) {
            last.activity_count = last.activity_count.saturating_add(1);
            if !last.sports.contains(&sport) {
                last.sports.push(sport);
            }
        } else {
            days.push(CalendarYearDay {
                local_date,
                activity_count: 1,
                sports: vec![sport],
            });
        }
    }
    Ok(days)
}

#[cfg(test)]
#[path = "calendar_tests.rs"]
mod tests;
