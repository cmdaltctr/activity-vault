//! Profile-scoped training calendar store in `training-calendar.json` (design D1, D2).
//!
//! Stores reusable structured workout templates and dated schedule entries outside
//! `activities.db` so database rebuilds from `archive/` never lose training plans.

mod model;
mod store;
mod v1;

use std::collections::BTreeSet;
use std::path::Path;

use uuid::Uuid;

pub use model::{
    CalendarEntry, FIT_EPOCH_UNIX_S, FORMAT_VERSION, MAX_REPEAT_COUNT, MAX_STEP_NOTES_CHARS,
    MAX_WORKOUT_NAME_CHARS, MAX_WORKOUT_NOTES_CHARS, MAX_WORKOUT_STEPS, SaveWorkoutTemplateInput,
    SavedWorkoutBlock, SavedWorkoutDuration, SavedWorkoutStep, SavedWorkoutStepType,
    SavedWorkoutTarget, SavedWorkoutTemplate, SetCalendarEntryInput, TrainingCalendar,
    VALID_WORKOUT_SPORTS, count_workout_steps,
};

pub(crate) use model::clean_watch_name;

use crate::paths::VaultPaths;
use crate::queries::period::parse_local_date;
use crate::{Error, Result};

/// Maximum dates or entry IDs accepted by one batch calendar call.
pub const MAX_BATCH_CALENDAR_OPS: usize = 60;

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
/// The default route follows the rule on [`SaveWorkoutTemplateInput`] (ADR-025). A new
/// `route_id` is checked against `routes.json` inside the calendar lock, read without the
/// routes lock. Changing only the route bumps `updated_at` but not `time_created`, because
/// the route is not part of the workout FIT file.
///
/// # Errors
/// [`Error::InvalidInput`] when the name, sport, notes or blocks fail validation or both
/// `route_id` and `clear_route` are given; [`Error::NotFound`] when `input.id` or
/// `input.route_id` does not exist; [`Error::Json`] or [`Error::Io`] when reading or saving
/// fails.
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
    check_route_choice(input.route_id.as_deref(), input.clear_route)?;

    let path = paths.training_calendar_file(profile_id);
    store::with_lock(&path, || {
        let mut calendar = store::load(&path)?;
        require_route(paths, profile_id, input.route_id.as_deref())?;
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
                let route_set = input.route_id.is_some() || input.clear_route;
                if route_set && existing.route_id != input.route_id {
                    existing.route_id = input.route_id;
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
                    route_id: input.route_id,
                };
                calendar.templates.push(template.clone());
                template
            }
        };

        store::save(&path, &calendar)?;
        Ok(saved)
    })
}

/// Deletes a saved workout template and every calendar entry referencing it,
/// returning the number of removed calendar entries. The template's FIT serial number is
/// remembered so the next calendar sync removes its old watch schedule entries (ADR-027).
///
/// # Errors
/// [`Error::NotFound`] when no template has `template_id`; [`Error::Json`] or
/// [`Error::Io`] when reading or saving fails.
pub fn delete_workout_template_counting(
    paths: &VaultPaths,
    profile_id: Uuid,
    template_id: &str,
) -> Result<usize> {
    let path = paths.training_calendar_file(profile_id);
    store::with_lock(&path, || {
        let mut calendar = store::load(&path)?;
        let index = calendar
            .templates
            .iter()
            .position(|t| t.id == template_id)
            .ok_or_else(template_not_found)?;
        let deleted = calendar.templates.remove(index);
        calendar.remember_deleted_serial(deleted.serial_number);
        let before = calendar.entries.len();
        calendar.entries.retain(|e| e.template_id != template_id);
        let removed = before - calendar.entries.len();
        store::save(&path, &calendar)?;
        Ok(removed)
    })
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
    delete_workout_template_counting(paths, profile_id, template_id).map(|_| ())
}

/// Creates a new calendar entry or updates/moves an existing entry to a new date or template.
///
/// The route link follows the rule on [`SetCalendarEntryInput`]: a move without
/// `route_id` or `clear_route` keeps the entry's existing link, and a new entry without
/// either copies the template's default route (ADR-025). A new `route_id` is checked
/// against `routes.json` inside the calendar lock, read without the routes lock.
///
/// # Errors
/// [`Error::InvalidInput`] when `input.date` is not a valid `YYYY-MM-DD` date or both
/// `route_id` and `clear_route` are given; [`Error::NotFound`] when `input.template_id`,
/// `input.id` or `input.route_id` does not exist; [`Error::Json`] or [`Error::Io`] when
/// reading or saving fails.
pub fn set_calendar_entry(
    paths: &VaultPaths,
    profile_id: Uuid,
    input: SetCalendarEntryInput,
) -> Result<CalendarEntry> {
    parse_local_date(&input.date)?;
    check_route_choice(input.route_id.as_deref(), input.clear_route)?;

    let path = paths.training_calendar_file(profile_id);
    store::with_lock(&path, || {
        let mut calendar = store::load(&path)?;
        let template = find_template(&calendar, &input.template_id)?;
        let route_id = input.route_id.as_deref();
        // Only a new entry copies the default; a move reads `routes.json` only for a new link.
        let new_route = if input.id.is_none() {
            new_entry_route(paths, profile_id, template, route_id, input.clear_route)?
        } else {
            require_route(paths, profile_id, route_id)?;
            None
        };

        let saved = match input.id {
            Some(id) => {
                let existing = calendar
                    .entries
                    .iter_mut()
                    .find(|e| e.id == id)
                    .ok_or_else(entry_not_found)?;
                existing.template_id = input.template_id;
                existing.date = input.date;
                if input.route_id.is_some() || input.clear_route {
                    existing.route_id = input.route_id;
                }
                existing.clone()
            }
            None => {
                let entry = CalendarEntry {
                    id: Uuid::new_v4().hyphenated().to_string(),
                    template_id: input.template_id,
                    date: input.date,
                    route_id: new_route,
                };
                calendar.entries.push(entry.clone());
                entry
            }
        };

        store::save(&path, &calendar)?;
        Ok(saved)
    })
}

/// Atomically schedules a workout template on 1 to [`MAX_BATCH_CALENDAR_OPS`] dates.
///
/// Every date is validated before locking or writing. If any date is invalid or
/// `template_id` does not exist, nothing is added.
///
/// # Errors
/// [`Error::InvalidInput`] when `dates` is empty, exceeds [`MAX_BATCH_CALENDAR_OPS`] or
/// contains an invalid `YYYY-MM-DD` date; [`Error::NotFound`] when `template_id` does not
/// exist; [`Error::Json`] or [`Error::Io`] when reading or saving fails.
pub fn add_calendar_entries(
    paths: &VaultPaths,
    profile_id: Uuid,
    template_id: &str,
    dates: &[String],
) -> Result<Vec<CalendarEntry>> {
    add_calendar_entries_with_route(paths, profile_id, template_id, dates, None, false)
}

/// [`add_calendar_entries`] with a route choice for every new entry, as in
/// [`set_calendar_entry`]: `route_id` links that saved route, `clear_route` links none, and
/// neither copies the template's default route (ADR-025). The route is checked inside the
/// calendar lock.
///
/// # Errors
/// As [`add_calendar_entries`]; [`Error::InvalidInput`] when both `route_id` and
/// `clear_route` are given; [`Error::NotFound`] when `route_id` does not exist.
pub fn add_calendar_entries_with_route(
    paths: &VaultPaths,
    profile_id: Uuid,
    template_id: &str,
    dates: &[String],
    route_id: Option<&str>,
    clear_route: bool,
) -> Result<Vec<CalendarEntry>> {
    validate_batch_len(dates.len(), "dates")?;
    for date in dates {
        parse_local_date(date)?;
    }
    check_route_choice(route_id, clear_route)?;

    let path = paths.training_calendar_file(profile_id);
    store::with_lock(&path, || {
        let mut calendar = store::load(&path)?;
        let template = find_template(&calendar, template_id)?;
        let new_route = new_entry_route(paths, profile_id, template, route_id, clear_route)?;

        let mut created = Vec::with_capacity(dates.len());
        for date in dates {
            let entry = CalendarEntry {
                id: Uuid::new_v4().hyphenated().to_string(),
                template_id: template_id.to_owned(),
                date: date.clone(),
                route_id: new_route.clone(),
            };
            calendar.entries.push(entry.clone());
            created.push(entry);
        }

        store::save(&path, &calendar)?;
        Ok(created)
    })
}

/// Clears `routeId` on every entry and workout template of the calendar at `path` that
/// links `route_id`, keeping the entries scheduled and the templates saved (ADR-025).
/// Returns how many entries were unlinked; the file is written only when at least one
/// entry or template changed.
///
/// # Errors
/// [`Error::Json`] or [`Error::InvalidInput`] when the calendar cannot be read;
/// [`Error::Io`] when reading or saving fails.
pub fn unlink_route(path: &Path, route_id: &str) -> Result<usize> {
    store::with_lock(path, || {
        let mut calendar = store::load(path)?;
        let entry_links = calendar.entries.iter_mut().map(|e| &mut e.route_id);
        let template_links = calendar.templates.iter_mut().map(|t| &mut t.route_id);
        let unlinked = clear_links(entry_links, route_id);
        let unlinked_templates = clear_links(template_links, route_id);
        if unlinked + unlinked_templates > 0 {
            store::save(path, &calendar)?;
        }
        Ok(unlinked)
    })
}

/// Sets every link equal to `route_id` to `None`, returning how many changed.
fn clear_links<'a>(links: impl Iterator<Item = &'a mut Option<String>>, route_id: &str) -> usize {
    let mut cleared = 0;
    for link in links {
        if link.as_deref() == Some(route_id) {
            *link = None;
            cleared += 1;
        }
    }
    cleared
}

/// Refuses a route to link together with a route clear.
fn check_route_choice(route_id: Option<&str>, clear_route: bool) -> Result<()> {
    if route_id.is_some() && clear_route {
        return Err(Error::InvalidInput(
            "Give either a route to link or clear the route, not both.".into(),
        ));
    }
    Ok(())
}

/// Checks that `route_id` (when given) exists in the profile's `routes.json`.
fn require_route(paths: &VaultPaths, profile_id: Uuid, route_id: Option<&str>) -> Result<()> {
    match route_id {
        Some(id) if !crate::routes::route_exists(paths, profile_id, id)? => Err(Error::NotFound(
            "This saved route does not exist. It may have been deleted.".into(),
        )),
        _ => Ok(()),
    }
}

/// The route link of a new entry of `template` (ADR-025): `route_id` once checked, none
/// when `clear_route`, else a copy of the template's default route if it still exists. A
/// default left dangling by a crash is treated as no route, never as an error.
fn new_entry_route(
    paths: &VaultPaths,
    profile_id: Uuid,
    template: &SavedWorkoutTemplate,
    route_id: Option<&str>,
    clear_route: bool,
) -> Result<Option<String>> {
    if let Some(id) = route_id {
        require_route(paths, profile_id, Some(id))?;
        return Ok(Some(id.to_owned()));
    }
    match template.route_id.as_deref() {
        Some(default) if !clear_route => Ok(crate::routes::route_exists(
            paths, profile_id, default,
        )?
        .then(|| default.to_owned())),
        _ => Ok(None),
    }
}

/// Deletes a scheduled calendar entry by ID.
///
/// # Errors
/// [`Error::NotFound`] when no entry has `entry_id`; [`Error::Json`] or [`Error::Io`]
/// when reading or saving fails.
pub fn delete_calendar_entry(paths: &VaultPaths, profile_id: Uuid, entry_id: &str) -> Result<()> {
    let path = paths.training_calendar_file(profile_id);
    store::with_lock(&path, || {
        let mut calendar = store::load(&path)?;
        let index = calendar
            .entries
            .iter()
            .position(|e| e.id == entry_id)
            .ok_or_else(entry_not_found)?;
        calendar.entries.remove(index);
        store::save(&path, &calendar)?;
        Ok(())
    })
}

/// Atomically deletes 1 to [`MAX_BATCH_CALENDAR_OPS`] scheduled calendar entries by ID,
/// returning the number of removed entries.
///
/// Every ID must exist before any entry is removed. If any ID is missing, nothing is
/// deleted.
///
/// # Errors
/// [`Error::InvalidInput`] when `entry_ids` is empty or exceeds [`MAX_BATCH_CALENDAR_OPS`];
/// [`Error::NotFound`] when any ID does not exist; [`Error::Json`] or [`Error::Io`] when
/// reading or saving fails.
pub fn delete_calendar_entries(
    paths: &VaultPaths,
    profile_id: Uuid,
    entry_ids: &[String],
) -> Result<usize> {
    validate_batch_len(entry_ids.len(), "entry IDs")?;

    let path = paths.training_calendar_file(profile_id);
    store::with_lock(&path, || {
        let mut calendar = store::load(&path)?;
        let ids: BTreeSet<&str> = entry_ids.iter().map(String::as_str).collect();
        let existing: BTreeSet<&str> = calendar.entries.iter().map(|e| e.id.as_str()).collect();
        if ids.iter().any(|id| !existing.contains(id)) {
            return Err(entry_not_found());
        }

        let before = calendar.entries.len();
        calendar.entries.retain(|e| !ids.contains(e.id.as_str()));
        let removed = before - calendar.entries.len();
        store::save(&path, &calendar)?;
        Ok(removed)
    })
}

fn validate_batch_len(len: usize, label: &str) -> Result<()> {
    if len == 0 {
        return Err(Error::InvalidInput(format!(
            "Give at least one item in {label}."
        )));
    }
    if len > MAX_BATCH_CALENDAR_OPS {
        return Err(Error::InvalidInput(format!(
            "At most {MAX_BATCH_CALENDAR_OPS} {label} can be changed in one call."
        )));
    }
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

fn find_template<'a>(
    calendar: &'a TrainingCalendar,
    template_id: &str,
) -> Result<&'a SavedWorkoutTemplate> {
    calendar
        .templates
        .iter()
        .find(|t| t.id == template_id)
        .ok_or_else(template_not_found)
}

fn template_not_found() -> Error {
    Error::NotFound("This workout template does not exist. It may have been deleted.".into())
}

fn entry_not_found() -> Error {
    Error::NotFound("This scheduled workout entry does not exist. It may have been deleted.".into())
}

#[cfg(test)]
#[path = "mod_tests.rs"]
mod tests;
