//! Profile-scoped training calendar store in `training-calendar.json` (design D1, D2).
//!
//! Stores reusable structured workout templates and dated schedule entries outside
//! `activities.db` so database rebuilds from `archive/` never lose training plans.

mod model;
mod store;
mod v1;

use uuid::Uuid;

pub use model::{
    CalendarEntry, FIT_EPOCH_UNIX_S, FORMAT_VERSION, MAX_REPEAT_COUNT, MAX_STEP_NOTES_CHARS,
    MAX_WORKOUT_NAME_CHARS, MAX_WORKOUT_NOTES_CHARS, MAX_WORKOUT_STEPS, SaveWorkoutTemplateInput,
    SavedWorkoutBlock, SavedWorkoutDuration, SavedWorkoutStep, SavedWorkoutStepType,
    SavedWorkoutTarget, SavedWorkoutTemplate, SetCalendarEntryInput, TrainingCalendar,
    VALID_WORKOUT_SPORTS, count_workout_steps,
};

use crate::paths::VaultPaths;
use crate::queries::period::parse_local_date;
use crate::{Error, Result};

/// Loads the profile's training calendar. Returns an empty calendar if none exists yet.
/// A format version 1 file is converted in memory and stays version 1 on disk until the
/// next save (design D3).
///
/// # Errors
/// [`Error::Json`] when the file is corrupt; [`Error::InvalidInput`] for an unsupported
/// format version; [`Error::Io`] when the file cannot be read.
pub fn load_calendar(paths: &VaultPaths, profile_id: Uuid) -> Result<TrainingCalendar> {
    store::load(&paths.training_calendar_file(profile_id))
}

/// Creates or updates a saved workout template in the profile's training calendar.
///
/// New templates receive a unique UUID and a FIT `serial_number >= 1`. Updating an
/// existing template whose `name`, `sport`, `notes` or `blocks` changed bumps `time_created` to
/// `max(fit_now, prev_time_created.saturating_add(1))` so Garmin watch firmware ingests
/// the revised steps.
///
/// # Errors
/// [`Error::InvalidInput`] when the name, sport, notes or blocks fail validation;
/// [`Error::NotFound`] when `input.id` does not match an existing template;
/// [`Error::Json`] or [`Error::Io`] when reading or saving fails.
pub fn save_workout_template(
    paths: &VaultPaths,
    profile_id: Uuid,
    input: SaveWorkoutTemplateInput,
    now_unix_s: i64,
) -> Result<SavedWorkoutTemplate> {
    let name = model::clean_workout_name(&input.name)?;
    model::validate_sport(&input.sport)?;
    model::validate_workout_notes(&input.notes)?;
    model::validate_blocks(&input.blocks)?;

    let path = paths.training_calendar_file(profile_id);
    let mut calendar = store::load(&path)?;
    let fit_now = model::unix_to_fit_seconds(now_unix_s);

    let saved = match input.id {
        Some(id) => {
            let existing = calendar
                .templates
                .iter_mut()
                .find(|t| t.id == id)
                .ok_or_else(template_not_found)?;
            let changed = existing.name != name
                || existing.sport != input.sport
                || existing.notes != input.notes
                || existing.blocks != input.blocks;
            if changed {
                existing.name = name;
                existing.sport = input.sport;
                existing.notes = input.notes;
                existing.blocks = input.blocks;
                existing.time_created = fit_now.max(existing.time_created.saturating_add(1));
                existing.updated_at = now_unix_s;
            }
            existing.clone()
        }
        None => {
            let id = Uuid::new_v4();
            let serial_number = next_serial_number(id, &calendar.templates);
            let template = SavedWorkoutTemplate {
                id: id.hyphenated().to_string(),
                name,
                sport: input.sport,
                notes: input.notes,
                blocks: input.blocks,
                serial_number,
                time_created: fit_now,
                updated_at: now_unix_s,
            };
            calendar.templates.push(template.clone());
            template
        }
    };

    store::save(&path, &calendar)?;
    Ok(saved)
}

/// Deletes a saved workout template and every calendar entry referencing it.
///
/// # Errors
/// [`Error::NotFound`] when no template has `template_id`; [`Error::Json`] or
/// [`Error::Io`] when reading or saving fails.
pub fn delete_workout_template(
    paths: &VaultPaths,
    profile_id: Uuid,
    template_id: &str,
) -> Result<()> {
    let path = paths.training_calendar_file(profile_id);
    let mut calendar = store::load(&path)?;
    let index = calendar
        .templates
        .iter()
        .position(|t| t.id == template_id)
        .ok_or_else(template_not_found)?;
    calendar.templates.remove(index);
    calendar.entries.retain(|e| e.template_id != template_id);
    store::save(&path, &calendar)?;
    Ok(())
}

/// Creates a new calendar entry or updates/moves an existing entry to a new date or template.
///
/// # Errors
/// [`Error::InvalidInput`] when `input.date` is not a valid `YYYY-MM-DD` date;
/// [`Error::NotFound`] when `input.template_id` or `input.id` does not exist;
/// [`Error::Json`] or [`Error::Io`] when reading or saving fails.
pub fn set_calendar_entry(
    paths: &VaultPaths,
    profile_id: Uuid,
    input: SetCalendarEntryInput,
) -> Result<CalendarEntry> {
    parse_local_date(&input.date)?;

    let path = paths.training_calendar_file(profile_id);
    let mut calendar = store::load(&path)?;
    if !calendar.templates.iter().any(|t| t.id == input.template_id) {
        return Err(template_not_found());
    }

    let saved = match input.id {
        Some(id) => {
            let existing = calendar
                .entries
                .iter_mut()
                .find(|e| e.id == id)
                .ok_or_else(entry_not_found)?;
            existing.template_id = input.template_id;
            existing.date = input.date;
            existing.clone()
        }
        None => {
            let entry = CalendarEntry {
                id: Uuid::new_v4().hyphenated().to_string(),
                template_id: input.template_id,
                date: input.date,
            };
            calendar.entries.push(entry.clone());
            entry
        }
    };

    store::save(&path, &calendar)?;
    Ok(saved)
}

/// Deletes a scheduled calendar entry by ID.
///
/// # Errors
/// [`Error::NotFound`] when no entry has `entry_id`; [`Error::Json`] or [`Error::Io`]
/// when reading or saving fails.
pub fn delete_calendar_entry(paths: &VaultPaths, profile_id: Uuid, entry_id: &str) -> Result<()> {
    let path = paths.training_calendar_file(profile_id);
    let mut calendar = store::load(&path)?;
    let index = calendar
        .entries
        .iter()
        .position(|e| e.id == entry_id)
        .ok_or_else(entry_not_found)?;
    calendar.entries.remove(index);
    store::save(&path, &calendar)?;
    Ok(())
}

/// Derives a unique FIT `serial_number >= 1` from the template UUID.
fn next_serial_number(id: Uuid, existing: &[SavedWorkoutTemplate]) -> u32 {
    let bytes = id.as_bytes();
    let mut serial = u32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]).max(1);
    while existing.iter().any(|t| t.serial_number == serial) {
        serial = serial.wrapping_add(1).max(1);
    }
    serial
}

fn template_not_found() -> Error {
    Error::NotFound("This workout template does not exist. It may have been deleted.".into())
}

fn entry_not_found() -> Error {
    Error::NotFound("This scheduled workout entry does not exist. It may have been deleted.".into())
}
