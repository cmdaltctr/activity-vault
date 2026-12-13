//! Training calendar query, profile store, and watch schedule sync commands (task 4.1).
//! Wrapped by `src/ipc/calendar.ts`.

use serde::Deserialize;
use tauri::State;
use tauri::ipc::Response;
use vault_core::calendar::{
    CalendarEntry, SaveWorkoutTemplateInput, SavedWorkoutTemplate, SetCalendarEntryInput,
    TrainingCalendar,
};
use vault_core::queries::{self, CalendarActivityRow, CalendarYearDay};
use vault_core::watch::WatchScheduleSupport;
use vault_core::watch::write::{WriteFile, WriteOutcome};

use super::blocking;
use crate::error::CommandError;
use crate::state::SharedState;

/// One encoded `.FIT` file in a training calendar watch sync batch.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleSyncFileInput {
    /// Label recorded in `WrittenFile::original_name`; the file is written under a generated
    /// name, so the label may contain `/` or `\`.
    pub name: String,
    /// Complete `.FIT` file bytes.
    pub bytes: Vec<u8>,
}

/// Completed activities whose local date falls in `[start_date, end_date]` (inclusive), plus
/// every other leg of a multisport file with a leg in that range (design D9).
#[tauri::command]
pub async fn list_calendar_activities(
    state: State<'_, SharedState>,
    start_date: String,
    end_date: String,
) -> Result<Vec<CalendarActivityRow>, CommandError> {
    blocking(&state, move |s| {
        s.with_open(|conn| {
            queries::list_calendar_activities_whole_files(conn, &start_date, &end_date)
        })
    })
    .await
}

/// Active local dates in `year` with activity counts and distinct sport keys.
#[tauri::command]
pub async fn get_calendar_year_days(
    state: State<'_, SharedState>,
    year: i32,
) -> Result<Vec<CalendarYearDay>, CommandError> {
    blocking(&state, move |s| {
        s.with_open(|conn| queries::get_calendar_year_days(conn, year))
    })
    .await
}

/// Loads `training-calendar.json` for the open profile.
#[tauri::command]
pub async fn get_training_calendar(
    state: State<'_, SharedState>,
) -> Result<TrainingCalendar, CommandError> {
    blocking(&state, |s| s.get_training_calendar()).await
}

/// Creates or updates a saved workout template in the open profile.
#[tauri::command]
pub async fn save_workout_template(
    state: State<'_, SharedState>,
    input: SaveWorkoutTemplateInput,
) -> Result<SavedWorkoutTemplate, CommandError> {
    blocking(&state, move |s| s.save_workout_template(input)).await
}

/// Deletes a saved workout template and any calendar entries referencing it.
#[tauri::command]
pub async fn delete_workout_template(
    state: State<'_, SharedState>,
    template_id: String,
) -> Result<(), CommandError> {
    blocking(&state, move |s| s.delete_workout_template(&template_id)).await
}

/// Creates or moves a scheduled calendar entry in the open profile.
#[tauri::command]
pub async fn set_calendar_entry(
    state: State<'_, SharedState>,
    input: SetCalendarEntryInput,
) -> Result<CalendarEntry, CommandError> {
    blocking(&state, move |s| s.set_calendar_entry(input)).await
}

/// Deletes a scheduled calendar entry by ID.
#[tauri::command]
pub async fn delete_calendar_entry(
    state: State<'_, SharedState>,
    entry_id: String,
) -> Result<(), CommandError> {
    blocking(&state, move |s| s.delete_calendar_entry(&entry_id)).await
}

/// Checks whether owned watch `unit_id` is mounted and supports `FIT_TYPE_7` calendar sync.
#[tauri::command]
pub async fn watch_schedule_support(
    state: State<'_, SharedState>,
    unit_id: u32,
) -> Result<WatchScheduleSupport, CommandError> {
    blocking(&state, move |s| s.watch_schedule_support(unit_id)).await
}

/// Reads `GARMIN/SCHEDULE/SCHEDULE.FIT` from owned mounted watch `unit_id` as raw bytes.
/// Returns 0 bytes when the watch has no schedule file.
#[tauri::command]
pub async fn read_watch_schedule(
    state: State<'_, SharedState>,
    unit_id: u32,
) -> Result<Response, CommandError> {
    let bytes = blocking(&state, move |s| s.read_watch_schedule(unit_id)).await?;
    Ok(Response::new(bytes))
}

/// Writes encoded workout and `FIT_TYPE_7` schedule `.FIT` files to `GARMIN/NEWFILES`.
#[tauri::command]
pub async fn sync_training_calendar_to_watch(
    state: State<'_, SharedState>,
    unit_id: u32,
    files: Vec<ScheduleSyncFileInput>,
) -> Result<WriteOutcome, CommandError> {
    let batch_files = files
        .into_iter()
        .map(|file| WriteFile {
            name: file.name,
            bytes: file.bytes,
        })
        .collect();
    blocking(&state, move |s| {
        s.sync_training_calendar_to_watch(unit_id, batch_files)
    })
    .await
}
