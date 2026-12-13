//! Totals per sport by local time (task 6.3, spec `activity-totals`).
//!
//! Months and years come from the local start `start_time_utc + utc_offset_s` (design D4).
//! The SQL uses integer bounds and `strftime(..., 'unixepoch')` without `'localtime'`, so
//! the Mac's time zone never changes a total.
//!
//! Transition legs of multisport activities are left out: a transition is not a sport
//! (design D2). Every other leg counts in its own sport.

use rusqlite::{Connection, named_params};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::period::LocalRange;
use crate::Result;

/// The period to total.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum TotalsPeriod {
    /// One local calendar month; `month` is 1 to 12.
    Month {
        /// Calendar year.
        year: i32,
        /// Month, 1 to 12.
        month: u8,
    },
    /// One local calendar year.
    Year {
        /// Calendar year.
        year: i32,
    },
    /// Local days `from` to `to` (`YYYY-MM-DD`), both included.
    Range {
        /// First day included.
        from: String,
        /// Last day included.
        to: String,
    },
}

impl TotalsPeriod {
    fn range(&self) -> Result<LocalRange> {
        match self {
            Self::Month { year, month } => LocalRange::month(*year, *month),
            Self::Year { year } => LocalRange::year(*year),
            Self::Range { from, to } => LocalRange::days(from, to),
        }
    }
}

/// The totals of one sport in a period.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SportTotals {
    /// Sport key.
    pub sport: String,
    /// Number of activities.
    pub count: u32,
    /// Distance in metres; `None` when no activity in the group has a distance.
    pub distance: Option<f64>,
    /// Moving time in seconds; `None` when no activity in the group has one.
    pub moving_time: Option<f64>,
    /// Ascent in metres; `None` when no activity in the group has one.
    pub ascent: Option<f64>,
}

/// One sport's distance per month of a year, for the stacked bar chart.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SportMonthlyDistance {
    /// Sport key.
    pub sport: String,
    /// Metres per month: 12 entries, January first; 0 for a month without distance.
    pub distance: Vec<f64>,
}

const TOTALS_SQL: &str = "\
    SELECT sport, count(*), sum(distance), sum(moving_time), sum(ascent) \
    FROM activities \
    WHERE sport <> 'transition' \
      AND start_time_utc + utc_offset_s >= :start AND start_time_utc + utc_offset_s < :end \
    GROUP BY sport ORDER BY sport";

const MONTHLY_SQL: &str = "\
    SELECT sport, \
           CAST(strftime('%m', start_time_utc + utc_offset_s, 'unixepoch') AS INTEGER) AS month, \
           sum(distance) \
    FROM activities \
    WHERE distance IS NOT NULL AND sport <> 'transition' \
      AND start_time_utc + utc_offset_s >= :start AND start_time_utc + utc_offset_s < :end \
    GROUP BY sport, month ORDER BY sport, month";

/// Totals per sport for `period`, one row per sport with at least one activity in it,
/// sorted by sport key.
///
/// # Errors
/// [`crate::Error::InvalidInput`] for a bad year, month or date, or a start date after
/// the end date; [`crate::Error::Sqlite`] when the query fails.
pub fn totals(conn: &Connection, period: &TotalsPeriod) -> Result<Vec<SportTotals>> {
    let range = period.range()?;
    let mut stmt = conn.prepare_cached(TOTALS_SQL)?;
    let rows = stmt.query_map(
        named_params! { ":start": range.start, ":end": range.end },
        |r| {
            Ok(SportTotals {
                sport: r.get(0)?,
                count: r.get(1)?,
                distance: r.get(2)?,
                moving_time: r.get(3)?,
                ascent: r.get(4)?,
            })
        },
    )?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// Distance per sport for each local month of `year`. Sports with no distance in the
/// year (yoga, strength) are left out. Sorted by sport key.
///
/// # Errors
/// [`crate::Error::InvalidInput`] for a bad year; [`crate::Error::Sqlite`] when the
/// query fails.
pub fn monthly_distance(conn: &Connection, year: i32) -> Result<Vec<SportMonthlyDistance>> {
    let range = LocalRange::year(year)?;
    let mut stmt = conn.prepare_cached(MONTHLY_SQL)?;
    let rows = stmt.query_map(
        named_params! { ":start": range.start, ":end": range.end },
        |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, u8>(1)?,
                r.get::<_, f64>(2)?,
            ))
        },
    )?;
    let mut result: Vec<SportMonthlyDistance> = Vec::new();
    for row in rows {
        let (sport, month, distance) = row?;
        if result.last().is_none_or(|last| last.sport != sport) {
            result.push(SportMonthlyDistance {
                sport,
                distance: vec![0.0; 12],
            });
        }
        if let Some(slot) = result
            .last_mut()
            .and_then(|last| last.distance.get_mut(usize::from(month).wrapping_sub(1)))
        {
            *slot = distance;
        }
    }
    Ok(result)
}

#[cfg(test)]
#[path = "totals_tests.rs"]
mod tests;
