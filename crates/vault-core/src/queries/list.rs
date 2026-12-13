//! The activity list and its filter values (task 6.1, spec `activity-list`).

use rusqlite::{Connection, named_params};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::multisport::{MultisportRef, multisport_columns, multisport_ref};
use super::period::LocalRange;
use crate::Result;

/// Which activities to list. Every field is optional; the set fields are combined with AND.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ActivityFilter {
    /// Only this sport key (for example `cycling`). All sports when missing.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sport: Option<String>,
    /// Only activities that started in this local calendar year.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub year: Option<i32>,
    /// First local date to include, `YYYY-MM-DD`. The day itself is included.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<String>,
    /// Last local date to include, `YYYY-MM-DD`. The day itself is included.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<String>,
}

impl ActivityFilter {
    /// The local-time range this filter allows.
    pub(super) fn range(&self) -> Result<LocalRange> {
        let days = LocalRange::days_between(self.from.as_deref(), self.to.as_deref())?;
        match self.year {
            Some(year) => Ok(LocalRange::year(year)?.intersect(days)),
            None => Ok(days),
        }
    }
}

/// One row of the activity list. Local start time is `start_time_utc + utc_offset_s`.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ActivityRow {
    /// Activity id, for `get_activity` and `get_series`.
    #[ts(type = "number")]
    pub id: i64,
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
    /// Average heart rate in beats per minute.
    pub avg_heart_rate: Option<u8>,
    /// Ascent in metres.
    pub ascent: Option<f64>,
    /// The multisport activity this row is a leg of; `None` for a single-session file.
    pub multisport: Option<MultisportRef>,
}

const LIST_SQL: &str = concat!(
    "SELECT a.id, a.start_time_utc, a.utc_offset_s, a.sport, a.sub_sport, a.distance, \
            a.moving_time, a.elapsed_time, a.avg_heart_rate, a.ascent, ",
    multisport_columns!(),
    " FROM activities a \
     WHERE (:sport IS NULL OR a.sport = :sport) \
       AND a.start_time_utc + a.utc_offset_s >= :start \
       AND a.start_time_utc + a.utc_offset_s < :end \
     ORDER BY a.start_time_utc DESC, a.id DESC"
);

/// Lists the activities that match `filter`, newest first (by start instant).
///
/// # Errors
/// [`crate::Error::InvalidInput`] for a bad year or date, or a start date after the end
/// date; [`crate::Error::Sqlite`] when the query fails.
pub fn list_activities(conn: &Connection, filter: &ActivityFilter) -> Result<Vec<ActivityRow>> {
    let range = filter.range()?;
    let mut stmt = conn.prepare_cached(LIST_SQL)?;
    let rows = stmt.query_map(
        named_params! {
            ":sport": filter.sport,
            ":start": range.start,
            ":end": range.end,
        },
        |row| {
            Ok(ActivityRow {
                id: row.get(0)?,
                start_time_utc: row.get(1)?,
                utc_offset_s: row.get(2)?,
                sport: row.get(3)?,
                sub_sport: row.get(4)?,
                distance: row.get(5)?,
                moving_time: row.get(6)?,
                elapsed_time: row.get(7)?,
                avg_heart_rate: row.get(8)?,
                ascent: row.get(9)?,
                multisport: multisport_ref(row, 10)?,
            })
        },
    )?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// The sport keys that have at least one activity, in alphabetical order. Never
/// `transition`: a transition is a leg of a multisport activity, not a sport (design D2).
///
/// # Errors
/// [`crate::Error::Sqlite`] when the query fails.
pub fn list_sports(conn: &Connection) -> Result<Vec<String>> {
    let mut stmt = conn.prepare_cached(
        "SELECT DISTINCT sport FROM activities WHERE sport <> 'transition' ORDER BY sport",
    )?;
    let rows = stmt.query_map([], |row| row.get(0))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// The local calendar years that have at least one activity, newest first.
///
/// # Errors
/// [`crate::Error::Sqlite`] when the query fails.
pub fn list_years(conn: &Connection) -> Result<Vec<i32>> {
    // 'unixepoch' without 'localtime' reads the shifted time as UTC: the Mac's zone is unused.
    let mut stmt = conn.prepare_cached(
        "SELECT DISTINCT CAST(strftime('%Y', start_time_utc + utc_offset_s, 'unixepoch') AS INTEGER) \
         AS year FROM activities ORDER BY year DESC",
    )?;
    let rows = stmt.query_map([], |row| row.get(0))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

#[cfg(test)]
#[path = "list_tests.rs"]
mod tests;
