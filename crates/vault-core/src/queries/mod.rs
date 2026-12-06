//! Read queries shared by the Tauri commands and the MCP server (tasks 6.1 to 6.4, design D11).
//!
//! The app and an agent call the same functions, so they always get the same numbers.
//! SQL for reads lives only here.
//!
//! - [`list_activities`], [`list_sports`], [`list_years`]: the activity list and its filters.
//! - [`get_activity`]: one activity's summary and laps.
//! - [`get_series`]: one activity's samples, thinned and without positions on request.
//! - [`totals`], [`monthly_distance`]: totals per sport by local month, year or date range.
//! - [`agent`]: the same reads for an AI agent, with access checks and the SQL tool.
//!
//! **Local time.** Years, months and dates are the watch's local time:
//! `start_time_utc + utc_offset_s` (design D4). No query reads the Mac's time zone.
//!
//! **Privacy.** Only [`get_series`] with `include_positions` returns positions. Callers
//! must pass `include_positions: false` for an agent at the `stats` access level.

pub mod agent;
mod detail;
mod list;
mod period;
mod series;
mod thin;
mod totals;

#[cfg(test)]
pub(crate) mod test_support;

#[cfg(test)]
mod consistency_tests;

pub use detail::{ActivityDetail, ActivityLap, get_activity};
pub use list::{ActivityFilter, ActivityRow, list_activities, list_sports, list_years};
pub use series::{AGENT_MAX_POINTS, RouteBounds, Series, SeriesOptions, get_series};
pub use totals::{SportMonthlyDistance, SportTotals, TotalsPeriod, monthly_distance, totals};

use rusqlite::Connection;

use crate::{Error, Result};

/// The error for an activity id that is not in the profile.
fn not_found() -> Error {
    Error::NotFound(
        "This activity is not in this profile. It may have been removed by a rebuild.".into(),
    )
}

/// True when activity `id` exists.
fn activity_exists(conn: &Connection, id: i64) -> Result<bool> {
    let found: bool = conn
        .prepare_cached("SELECT EXISTS (SELECT 1 FROM activities WHERE id = ?1)")?
        .query_row([id], |r| r.get(0))?;
    Ok(found)
}
