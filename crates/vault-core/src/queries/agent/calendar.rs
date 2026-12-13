//! Training-calendar reads and gated workout/schedule writes for [`AgentVault`].
//!
//! Writes only ever touch `training-calendar.json` (never `activities.db`, `archive/` or
//! any watch) and append a privacy-safe audit entry under target `"mcp"`. Audit entries
//! never record profile IDs, profile names, workout names, notes, dates, template IDs,
//! entry IDs or file paths.

use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;

use super::AgentVault;
use crate::calendar::{
    CalendarEntry, SaveWorkoutTemplateInput, SavedWorkoutTemplate, SetCalendarEntryInput,
    add_calendar_entries_with_route, delete_calendar_entries, delete_workout_template_counting,
    load_calendar, save_workout_template, set_calendar_entry,
};
use crate::logging::{LogLevel, append_log};
use crate::queries::period::parse_local_days;
use crate::queries::{CalendarActivityRow, list_calendar_activities};
use crate::{Error, Result};

/// A profile's saved workout templates, matching calendar entries and optional completed
/// activities for the requested date window.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrainingCalendarView {
    /// Reusable workout templates saved in `training-calendar.json`.
    pub templates: Vec<SavedWorkoutTemplate>,
    /// Scheduled entries within the requested `[from, to]` window (or all entries).
    pub entries: Vec<CalendarEntry>,
    /// Completed activities in `[from, to]`, included only when `include_activities` is true.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub activities: Option<Vec<CalendarActivityRow>>,
}

/// Result of deleting a workout template and any calendar entries referencing it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeletedWorkoutOutcome {
    /// ID of the deleted workout template.
    pub deleted_template_id: String,
    /// Number of scheduled calendar entries removed alongside the template.
    pub removed_entry_count: usize,
}

/// Result of unscheduling one or more calendar entries.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnscheduledOutcome {
    /// Number of scheduled calendar entries removed.
    pub removed_entry_count: usize,
}

/// Input action for [`AgentVault::schedule_workout`]: either a single create/move or an
/// atomic batch of dates for one template.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ScheduleWorkoutAction {
    /// Create one entry (`id: None`) or move/reassign an existing entry (`id: Some(...)`).
    Single(SetCalendarEntryInput),
    /// Atomically schedule one template across 1 to 60 dates.
    Batch {
        /// Referenced [`SavedWorkoutTemplate::id`].
        template_id: String,
        /// Local calendar dates (`YYYY-MM-DD`).
        dates: Vec<String>,
        /// Saved route ID to link on every new entry; it must exist in `routes.json`.
        route_id: Option<String>,
        /// Link no route, instead of copying the template's default route (ADR-025).
        clear_route: bool,
    },
}

impl AgentVault {
    /// Reads `profile`'s training calendar templates, filtered entries, and (when
    /// `include_activities` is true) completed activities in `[from, to]`.
    ///
    /// When `include_activities` is false, `activities.db` is never opened, so a shared
    /// profile with no imported activities still returns its calendar.
    ///
    /// # Errors
    /// [`Error::ProfileNotAvailable`] when the profile is off or unknown;
    /// [`Error::InvalidInput`] for an invalid date, `from > to`, or `include_activities`
    /// without both `from` and `to`; then as [`load_calendar`] and
    /// [`list_calendar_activities`].
    pub fn training_calendar(
        &self,
        profile: &str,
        from: Option<&str>,
        to: Option<&str>,
        include_activities: bool,
    ) -> Result<TrainingCalendarView> {
        let (id, level) = self.require_read(profile)?;
        let from_days = from.map(parse_local_days).transpose()?;
        let to_days = to.map(parse_local_days).transpose()?;
        if let (Some(start), Some(end)) = (from_days, to_days)
            && start > end
        {
            return Err(Error::InvalidInput(
                "Start date must be on or before end date.".into(),
            ));
        }
        let activity_range = if include_activities {
            match (from, to) {
                (Some(start), Some(end)) => Some((start, end)),
                _ => {
                    return Err(Error::InvalidInput(
                        "Give both `from` and `to` dates when `include_activities` is true.".into(),
                    ));
                }
            }
        } else {
            None
        };

        let calendar = load_calendar(&self.paths, id)?;
        let entries = calendar
            .entries
            .into_iter()
            .filter(|e| {
                from.is_none_or(|f| e.date.as_str() >= f) && to.is_none_or(|t| e.date.as_str() <= t)
            })
            .collect();

        let activities = match activity_range {
            Some((start, end)) => {
                let (conn, _) = self.open_for_id(id, level, false)?;
                Some(list_calendar_activities(&conn, start, end)?)
            }
            None => None,
        };

        Ok(TrainingCalendarView {
            templates: calendar.templates,
            entries,
            activities,
        })
    }

    /// Creates or updates a saved workout template in `profile`'s training calendar.
    ///
    /// # Errors
    /// [`Error::ProfileNotAvailable`] when the profile is off or unknown;
    /// [`Error::WritesNotAllowed`] when workout writes are turned off; then as
    /// [`save_workout_template`].
    pub fn save_workout(
        &self,
        profile: &str,
        input: SaveWorkoutTemplateInput,
    ) -> Result<SavedWorkoutTemplate> {
        let id = self.require_write(profile)?;
        let saved = save_workout_template(&self.paths, id, input, now_unix_secs())?;
        append_log(
            &self.paths.log_file(),
            LogLevel::Info,
            "mcp",
            "Saved workout template",
            None,
        );
        Ok(saved)
    }

    /// Deletes a saved workout template and every calendar entry referencing it.
    ///
    /// # Errors
    /// [`Error::ProfileNotAvailable`] when the profile is off or unknown;
    /// [`Error::WritesNotAllowed`] when workout writes are turned off; then as
    /// [`delete_workout_template_counting`].
    pub fn delete_workout(
        &self,
        profile: &str,
        template_id: &str,
    ) -> Result<DeletedWorkoutOutcome> {
        let id = self.require_write(profile)?;
        let removed = delete_workout_template_counting(&self.paths, id, template_id)?;
        append_log(
            &self.paths.log_file(),
            LogLevel::Info,
            "mcp",
            &format!("Deleted workout template (removed {removed} entries)"),
            Some(serde_json::json!({ "removedEntries": removed })),
        );
        Ok(DeletedWorkoutOutcome {
            deleted_template_id: template_id.to_owned(),
            removed_entry_count: removed,
        })
    }

    /// Schedules one workout entry (create or move) or atomically schedules a template
    /// across multiple dates.
    ///
    /// # Errors
    /// [`Error::ProfileNotAvailable`] when the profile is off or unknown;
    /// [`Error::WritesNotAllowed`] when workout writes are turned off; then as
    /// [`set_calendar_entry`] or [`add_calendar_entries_with_route`] (an unknown `route_id`
    /// is refused with [`Error::NotFound`] before anything is written).
    pub fn schedule_workout(
        &self,
        profile: &str,
        action: ScheduleWorkoutAction,
    ) -> Result<Vec<CalendarEntry>> {
        let id = self.require_write(profile)?;
        let (entries, message) = match action {
            ScheduleWorkoutAction::Single(input) => {
                let entry = set_calendar_entry(&self.paths, id, input)?;
                (vec![entry], "Scheduled 1 calendar entry".to_owned())
            }
            ScheduleWorkoutAction::Batch {
                template_id,
                dates,
                route_id,
                clear_route,
            } => {
                let entries = add_calendar_entries_with_route(
                    &self.paths,
                    id,
                    &template_id,
                    &dates,
                    route_id.as_deref(),
                    clear_route,
                )?;
                let message = format!("Scheduled {} calendar entries", entries.len());
                (entries, message)
            }
        };
        append_log(
            &self.paths.log_file(),
            LogLevel::Info,
            "mcp",
            &message,
            Some(serde_json::json!({ "count": entries.len() })),
        );
        Ok(entries)
    }

    /// Atomically removes one or more scheduled calendar entries by ID.
    ///
    /// # Errors
    /// [`Error::ProfileNotAvailable`] when the profile is off or unknown;
    /// [`Error::WritesNotAllowed`] when workout writes are turned off; then as
    /// [`delete_calendar_entries`].
    pub fn unschedule_workout(
        &self,
        profile: &str,
        entry_ids: &[String],
    ) -> Result<UnscheduledOutcome> {
        let id = self.require_write(profile)?;
        let removed = delete_calendar_entries(&self.paths, id, entry_ids)?;
        append_log(
            &self.paths.log_file(),
            LogLevel::Info,
            "mcp",
            &format!("Unscheduled {removed} calendar entries"),
            Some(serde_json::json!({ "count": removed })),
        );
        Ok(UnscheduledOutcome {
            removed_entry_count: removed,
        })
    }
}

pub(super) fn now_unix_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_secs()).unwrap_or(i64::MAX))
}
