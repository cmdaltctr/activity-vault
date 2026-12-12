//! Read commands for the Garmin Connect JSON data on the open profile (ADR-017, design D5):
//! sleep, abnormal heart rate, training and fitness, hydration, gear, saved workouts,
//! training plans and weekly reports, plus deleting imported workouts from the list
//! (ADR-021). Wrapped by `src/ipc/sleep.ts`, `src/ipc/training-fitness.ts`,
//! `src/ipc/hydration.ts` and `src/ipc/fitness-library.ts`.
//!
//! Every command fails with `invalid_input` ("Open a profile first.") when no profile is
//! open.

use tauri::State;
use vault_core::queries::{
    self, AbnormalHrEventRow, GearRow, HealthRange, HydrationSummary, ImportedTrainingPlanRow,
    ImportedWorkoutRow, SleepSummary, TrainingFitnessSummary, WeeklyTrainingReportRow,
};

use super::blocking;
use crate::error::CommandError;
use crate::state::SharedState;

/// Sleep for `range` ending on `end_date` (`YYYY-MM-DD`).
#[tauri::command]
pub async fn get_sleep_summary(
    state: State<'_, SharedState>,
    range: HealthRange,
    end_date: String,
    start_date: Option<String>,
) -> Result<SleepSummary, CommandError> {
    blocking(&state, move |s| {
        s.with_open(|conn| {
            queries::get_sleep_summary(conn, range, start_date.as_deref(), &end_date)
        })
    })
    .await
}

/// Abnormal heart-rate alerts dated `start_date` to `end_date`.
#[tauri::command]
pub async fn list_abnormal_hr_events(
    state: State<'_, SharedState>,
    start_date: String,
    end_date: String,
) -> Result<Vec<AbnormalHrEventRow>, CommandError> {
    blocking(&state, move |s| {
        s.with_open(|conn| queries::list_abnormal_hr_events(conn, &start_date, &end_date))
    })
    .await
}

/// VO2 Max, fitness age, training status and load for `sport` (all when `null`).
#[tauri::command]
pub async fn get_training_fitness_summary(
    state: State<'_, SharedState>,
    sport: Option<String>,
    range: HealthRange,
    end_date: String,
    start_date: Option<String>,
) -> Result<TrainingFitnessSummary, CommandError> {
    blocking(&state, move |s| {
        s.with_open(|conn| {
            queries::get_training_fitness_summary(
                conn,
                sport.as_deref(),
                range,
                start_date.as_deref(),
                &end_date,
            )
        })
    })
    .await
}

/// Daily hydration for `range` ending on `end_date`.
#[tauri::command]
pub async fn get_hydration_summary(
    state: State<'_, SharedState>,
    range: HealthRange,
    end_date: String,
    start_date: Option<String>,
) -> Result<HydrationSummary, CommandError> {
    blocking(&state, move |s| {
        s.with_open(|conn| {
            queries::get_hydration_summary(conn, range, start_date.as_deref(), &end_date)
        })
    })
    .await
}

/// Every item of gear.
#[tauri::command]
pub async fn list_gear(state: State<'_, SharedState>) -> Result<Vec<GearRow>, CommandError> {
    blocking(&state, move |s| s.with_open(queries::list_gear)).await
}

/// Every saved Garmin Connect workout with its steps, except the ones the owner deleted.
#[tauri::command]
pub async fn list_imported_workouts(
    state: State<'_, SharedState>,
) -> Result<Vec<ImportedWorkoutRow>, CommandError> {
    blocking(&state, |s| s.list_imported_workouts()).await
}

/// Deletes imported workouts from the open profile's list (ADR-021). The archived export
/// is not changed.
#[tauri::command]
pub async fn hide_imported_workouts(
    state: State<'_, SharedState>,
    workout_keys: Vec<String>,
) -> Result<(), CommandError> {
    blocking(&state, move |s| s.hide_imported_workouts(&workout_keys)).await
}

/// Every Garmin Connect training plan with its sessions (hook for `add-training-calendar`).
#[tauri::command]
pub async fn list_imported_training_plans(
    state: State<'_, SharedState>,
) -> Result<Vec<ImportedTrainingPlanRow>, CommandError> {
    blocking(&state, move |s| {
        s.with_open(queries::list_imported_training_plans)
    })
    .await
}

/// Every weekly training report, oldest week first.
#[tauri::command]
pub async fn list_weekly_training_reports(
    state: State<'_, SharedState>,
) -> Result<Vec<WeeklyTrainingReportRow>, CommandError> {
    blocking(&state, move |s| {
        s.with_open(queries::list_weekly_training_reports)
    })
    .await
}
