//! Query commands on the open profile (task 6.5). Wrapped by `src/ipc/queries.ts`.
//!
//! Every command fails with `invalid_input` ("Open a profile first.") when no profile is
//! open. Series come back as JSON: a 10,000-sample activity is about 1 MB, and the UI
//! can ask for fewer points with `maxPoints`.

use tauri::State;
use vault_core::queries::{
    self, ActivityDetail, ActivityFilter, ActivityRow, HealthRange, HeartRateSummary,
    PersonalRecordsResponse, RecordPeriod, RecordSportGroup, Series, SeriesOptions,
    SportMonthlyDistance, SportTotals, StepsGrouping, StepsSummary, TotalsPeriod,
};

use super::blocking;
use crate::error::CommandError;
use crate::state::SharedState;

/// Activities that match the filter, newest first.
#[tauri::command]
pub async fn list_activities(
    state: State<'_, SharedState>,
    filter: ActivityFilter,
) -> Result<Vec<ActivityRow>, CommandError> {
    blocking(&state, move |s| {
        s.with_open(|conn| queries::list_activities(conn, &filter))
    })
    .await
}

/// The sport keys in the open profile, for the list filter.
#[tauri::command]
pub async fn list_sports(state: State<'_, SharedState>) -> Result<Vec<String>, CommandError> {
    blocking(&state, |s| s.with_open(queries::list_sports)).await
}

/// The local years that have activities, for the list filter.
#[tauri::command]
pub async fn list_years(state: State<'_, SharedState>) -> Result<Vec<i32>, CommandError> {
    blocking(&state, |s| s.with_open(queries::list_years)).await
}

/// One activity's summary and laps.
#[tauri::command]
pub async fn get_activity(
    state: State<'_, SharedState>,
    id: i64,
) -> Result<ActivityDetail, CommandError> {
    blocking(&state, move |s| {
        s.with_open(|conn| queries::get_activity(conn, id))
    })
    .await
}

/// One activity's samples, shaped by `options`.
#[tauri::command]
pub async fn get_activity_series(
    state: State<'_, SharedState>,
    id: i64,
    options: SeriesOptions,
) -> Result<Series, CommandError> {
    blocking(&state, move |s| {
        s.with_open(|conn| queries::get_series(conn, id, options))
    })
    .await
}

/// Totals per sport for a month, a year or a range of local days.
#[tauri::command]
pub async fn get_totals(
    state: State<'_, SharedState>,
    period: TotalsPeriod,
) -> Result<Vec<SportTotals>, CommandError> {
    blocking(&state, move |s| {
        s.with_open(|conn| queries::totals(conn, &period))
    })
    .await
}

/// Distance per sport for each local month of `year`.
#[tauri::command]
pub async fn get_monthly_distance(
    state: State<'_, SharedState>,
    year: i32,
) -> Result<Vec<SportMonthlyDistance>, CommandError> {
    blocking(&state, move |s| {
        s.with_open(|conn| queries::monthly_distance(conn, year))
    })
    .await
}

/// Personal records for `sport_group` in `period` up to `reference_date` (`YYYY-MM-DD`).
#[tauri::command]
pub async fn get_personal_records(
    state: State<'_, SharedState>,
    sport_group: RecordSportGroup,
    period: RecordPeriod,
    reference_date: String,
) -> Result<PersonalRecordsResponse, CommandError> {
    blocking(&state, move |s| {
        s.with_open(|conn| {
            queries::get_personal_records(conn, sport_group, period, &reference_date)
        })
    })
    .await
}

/// Heart-rate summary for `range` ending on `end_date` (`YYYY-MM-DD`).
#[tauri::command]
pub async fn get_heart_rate_summary(
    state: State<'_, SharedState>,
    range: HealthRange,
    end_date: String,
    start_date: Option<String>,
) -> Result<HeartRateSummary, CommandError> {
    blocking(&state, move |s| {
        s.with_open(|conn| {
            queries::get_heart_rate_summary(conn, range, start_date.as_deref(), &end_date)
        })
    })
    .await
}

/// Steps summary for `range` and `grouping` ending on `end_date` (`YYYY-MM-DD`).
#[tauri::command]
pub async fn get_steps_summary(
    state: State<'_, SharedState>,
    range: HealthRange,
    end_date: String,
    grouping: StepsGrouping,
    start_date: Option<String>,
) -> Result<StepsSummary, CommandError> {
    blocking(&state, move |s| {
        s.with_open(|conn| {
            queries::get_steps_summary(conn, range, start_date.as_deref(), &end_date, grouping)
        })
    })
    .await
}
