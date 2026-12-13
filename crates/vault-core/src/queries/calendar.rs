//! Lightweight local-date calendar queries over `activities` only (task 2.2, design D6).
//!
//! Privacy: these queries never read or join `streams` and never return GPS coordinates or
//! route bounds. Local dates come strictly from `start_time_utc + utc_offset_s` with
//! SQLite `'unixepoch'` (never `'localtime'`), so results never depend on `TZ`.

use rusqlite::{Connection, Row, named_params};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::multisport::{MultisportRef, multisport_columns, multisport_ref};
use super::period::LocalRange;
use crate::Result;

/// One completed activity summary for calendar Week and Month views. Every leg of a
/// multisport file is its own row, transitions included; `multisport` links them.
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
    /// The multisport activity this row is a leg of; `None` for a single-session file.
    pub multisport: Option<MultisportRef>,
}

/// One active local date summary for the calendar Year view.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CalendarYearDay {
    /// Local calendar date (`YYYY-MM-DD`).
    pub local_date: String,
    /// Number of completed activities on this local date (`>= 1`): each single-session
    /// activity counts once, and a multisport file counts once for its legs on this date,
    /// as the month view shows one chip for it. Transition legs never count.
    pub activity_count: u32,
    /// Distinct sport keys recorded on this local date, in chronological start-time order.
    /// Never `transition`.
    pub sports: Vec<String>,
}

/// The columns [`read_row`] reads, for a query over `activities a`.
macro_rules! calendar_columns {
    () => {
        concat!(
            "SELECT a.id, \
                    strftime('%Y-%m-%d', a.start_time_utc + a.utc_offset_s, 'unixepoch'), \
                    a.start_time_utc, a.utc_offset_s, a.sport, a.sub_sport, a.distance, \
                    a.moving_time, a.elapsed_time, a.calories, ",
            multisport_columns!(),
            " FROM activities a "
        )
    };
}

/// Rows whose own local date is in `[:start, :end)`.
const CALENDAR_ACTIVITIES_SQL: &str = concat!(
    calendar_columns!(),
    "WHERE a.start_time_utc + a.utc_offset_s >= :start \
       AND a.start_time_utc + a.utc_offset_s < :end \
     ORDER BY a.start_time_utc ASC, a.id ASC"
);

/// Every row of a file with at least one row whose local date is in `[:start, :end)`: the
/// rows in the range, plus the other legs of a multisport file (a single-session file has
/// one row). One scan of `a`, so no row comes twice.
const CALENDAR_WHOLE_FILES_SQL: &str = concat!(
    calendar_columns!(),
    "WHERE a.file_sha256 IN ( \
         SELECT s.file_sha256 FROM activities s \
         WHERE s.start_time_utc + s.utc_offset_s >= :start \
           AND s.start_time_utc + s.utc_offset_s < :end) \
     ORDER BY a.start_time_utc ASC, a.id ASC"
);

/// Transition legs are left out of the year view: they are not a sport (design D2). The
/// third column is the file hash of a multisport leg, `NULL` for a single-session activity.
const CALENDAR_YEAR_DAYS_SQL: &str = "\
    SELECT strftime('%Y-%m-%d', start_time_utc + utc_offset_s, 'unixepoch') AS local_date, \
           sport, CASE WHEN multisport IS NULL THEN NULL ELSE file_sha256 END \
    FROM activities \
    WHERE sport <> 'transition' \
      AND start_time_utc + utc_offset_s >= :start \
      AND start_time_utc + utc_offset_s < :end \
    ORDER BY local_date ASC, start_time_utc ASC, id ASC";

/// Lists completed activities whose own local date falls in `[start_date, end_date]` (both
/// inclusive, `YYYY-MM-DD`), ordered chronologically (`start_time_utc ASC, id ASC`). Every
/// leg is a row, transitions included, so a multisport file that crosses the range edge
/// gives only its legs inside the range. The MCP `get_training_calendar` tool uses this
/// (agents sum the rows); the GUI uses [`list_calendar_activities_whole_files`].
///
/// # Errors
/// [`crate::Error::InvalidInput`] for an invalid date or `start_date > end_date`;
/// [`crate::Error::Sqlite`] when the query fails.
pub fn list_calendar_activities(
    conn: &Connection,
    start_date: &str,
    end_date: &str,
) -> Result<Vec<CalendarActivityRow>> {
    query_rows(conn, CALENDAR_ACTIVITIES_SQL, start_date, end_date)
}

/// Lists the same rows as [`list_calendar_activities`], plus every other leg of each
/// multisport file that has a leg in the range, so the GUI always gets all legs of a file
/// it shows (design D9). Same order, no duplicates; each row keeps its own `local_date`, so
/// a sibling leg's date can be outside the range.
///
/// # Errors
/// As [`list_calendar_activities`].
pub fn list_calendar_activities_whole_files(
    conn: &Connection,
    start_date: &str,
    end_date: &str,
) -> Result<Vec<CalendarActivityRow>> {
    query_rows(conn, CALENDAR_WHOLE_FILES_SQL, start_date, end_date)
}

fn query_rows(
    conn: &Connection,
    sql: &str,
    start_date: &str,
    end_date: &str,
) -> Result<Vec<CalendarActivityRow>> {
    let range = LocalRange::days(start_date, end_date)?;
    let mut stmt = conn.prepare_cached(sql)?;
    let rows = stmt.query_map(
        named_params! { ":start": range.start, ":end": range.end },
        read_row,
    )?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// Reads the columns of `calendar_columns!`.
fn read_row(row: &Row<'_>) -> rusqlite::Result<CalendarActivityRow> {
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
        multisport: multisport_ref(row, 10)?,
    })
}

/// Returns one summary per local date in `year` that has at least one completed activity,
/// ordered by `local_date ASC`, with distinct `sports` in chronological start-time order.
/// A multisport file counts once per local date its legs fall on (design D9). Transition
/// legs are neither counted nor listed, as in the totals (design D2).
///
/// # Errors
/// [`crate::Error::InvalidInput`] for a year outside `1..=9999`;
/// [`crate::Error::Sqlite`] when the query fails.
pub fn get_calendar_year_days(conn: &Connection, year: i32) -> Result<Vec<CalendarYearDay>> {
    let range = LocalRange::year(year)?;
    let mut stmt = conn.prepare_cached(CALENDAR_YEAR_DAYS_SQL)?;
    let rows = stmt.query_map(
        named_params! { ":start": range.start, ":end": range.end },
        |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
            ))
        },
    )?;

    let mut days: Vec<CalendarYearDay> = Vec::new();
    // Multisport files already counted on the last day in `days`.
    let mut files_counted: Vec<String> = Vec::new();
    for row in rows {
        let (local_date, sport, file) = row?;
        if days.last().is_none_or(|d| d.local_date != local_date) {
            files_counted.clear();
            days.push(CalendarYearDay {
                local_date,
                activity_count: 0,
                sports: Vec::new(),
            });
        }
        let Some(day) = days.last_mut() else {
            continue;
        };
        let counted = file.is_some_and(|sha| {
            let seen = files_counted.contains(&sha);
            if !seen {
                files_counted.push(sha);
            }
            seen
        });
        if !counted {
            day.activity_count = day.activity_count.saturating_add(1);
        }
        if !day.sports.contains(&sport) {
            day.sports.push(sport);
        }
    }
    Ok(days)
}

#[cfg(test)]
#[path = "calendar_tests.rs"]
mod tests;
