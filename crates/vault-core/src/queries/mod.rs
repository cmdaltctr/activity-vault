//! Read queries shared by the Tauri commands and the MCP server (tasks 6.1 to 6.4, design D11).
//!
//! The app and an agent call the same functions, so they always get the same numbers.
//! SQL for reads lives only here.
//!
//! - [`list_activities`], [`list_sports`], [`list_years`]: the activity list and its filters.
//! - [`get_activity`]: one activity's summary, laps and the legs of its file.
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
mod calendar;
mod detail;
mod fitness_library;
mod health;
mod health_common;
mod health_steps;
mod hydration;
mod json_range;
mod list;
mod multisport;
pub(crate) mod period;
mod records;
mod records_dynamic;
mod records_yoga;
mod series;
mod sleep;
mod thin;
mod totals;
mod training_fitness;

#[cfg(test)]
pub(crate) mod test_support;

#[cfg(test)]
mod consistency_tests;

pub use calendar::{
    CalendarActivityRow, CalendarYearDay, get_calendar_year_days, list_calendar_activities,
    list_calendar_activities_whole_files,
};
pub use detail::{ActivityDetail, ActivityLap, get_activity};
pub use fitness_library::{
    GearRow, ImportedTrainingPlanRow, ImportedWorkoutRow, WeeklyTrainingReportRow, list_gear,
    list_imported_training_plans, list_imported_workouts, list_weekly_training_reports,
};
pub use health::{
    HealthDataSource, HealthGranularity, HealthRange, HeartRatePoint, HeartRateSummary,
    StepsBucket, StepsGrouping, StepsSummary, get_heart_rate_summary, get_steps_summary,
};
pub use hydration::{HydrationPoint, HydrationSummary, get_hydration_summary};
pub use list::{ActivityFilter, ActivityRow, list_activities, list_sports, list_years};
pub use multisport::{ActivityLeg, MultisportRef};
pub use records::{
    PersonalRecordRow, PersonalRecordTabCounts, PersonalRecordsResponse, RecordPeriod,
    RecordSportGroup, RecordUnit, get_personal_records,
};
pub use records_dynamic::DynamicSportTab;
pub use series::{AGENT_MAX_POINTS, RouteBounds, Series, SeriesOptions, get_series};
pub use sleep::{
    AbnormalHrEventRow, SleepNightDetail, SleepPoint, SleepSummary, get_sleep_summary,
    list_abnormal_hr_events,
};
pub use totals::{SportMonthlyDistance, SportTotals, TotalsPeriod, monthly_distance, totals};
pub use training_fitness::{
    FitnessAgePoint, TrainingFitnessSummary, TrainingLoadPoint, TrainingStatusPoint, Vo2MaxPoint,
    get_training_fitness_summary,
};

use rusqlite::{Connection, OptionalExtension};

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

/// Returns the archived `.FIT` SHA-256 hash for activity `id`.
pub fn activity_file_sha256(conn: &Connection, id: i64) -> Result<String> {
    let sha: Option<String> = conn
        .prepare_cached("SELECT file_sha256 FROM activities WHERE id = ?1")?
        .query_row([id], |r| r.get(0))
        .optional()?;
    sha.ok_or_else(not_found)
}

#[cfg(test)]
mod mod_tests {
    use super::*;
    use crate::queries::test_support::{Seed, insert, new_db};

    #[test]
    fn activity_file_sha256_returns_hash_and_errors_on_missing() {
        let (_dir, conn) = new_db();
        let id = insert(&conn, &Seed::new("running", 1_700_000_000, 0));
        let sha = activity_file_sha256(&conn, id).expect("hash");
        assert_eq!(sha.len(), 64);

        let err = activity_file_sha256(&conn, id + 999).expect_err("missing");
        assert!(matches!(err, Error::NotFound(_)));
    }
}
