//! Training calendar store and watch schedule sync state operations (task 4.1, design D1, D4, D5).
//!
//! All methods block on profile JSON or watch volume I/O and are invoked via `spawn_blocking`.
//! No lock is held across `.await`, and diagnostic logs record only file counts (never paths,
//! names or serial numbers).

use std::time::{SystemTime, UNIX_EPOCH};

use vault_core::calendar::{
    self, CalendarEntry, SaveWorkoutTemplateInput, SavedWorkoutTemplate, SetCalendarEntryInput,
    TrainingCalendar,
};
use vault_core::logging::LogLevel;
use vault_core::watch::write::{WriteBatch, WriteFile, WriteKind, WriteOutcome, write_to_newfiles};
use vault_core::watch::{
    MountedWatch, WatchScheduleSupport, find_watches, read_watch_schedule, watch_schedule_support,
};
use vault_core::{Error, Uuid};

use super::AppState;
use crate::error::CommandError;

impl AppState {
    /// Loads `training-calendar.json` for the open profile.
    pub fn get_training_calendar(&self) -> Result<TrainingCalendar, CommandError> {
        let profile_id = open_profile_id(self)?;
        Ok(calendar::load_calendar(&self.paths, profile_id)?)
    }

    /// Creates or updates a saved workout template in the open profile's training calendar.
    pub fn save_workout_template(
        &self,
        input: SaveWorkoutTemplateInput,
    ) -> Result<SavedWorkoutTemplate, CommandError> {
        let profile_id = open_profile_id(self)?;
        Ok(calendar::save_workout_template(
            &self.paths,
            profile_id,
            input,
            now_unix_seconds(),
        )?)
    }

    /// Deletes a saved workout template and all calendar entries referencing it.
    pub fn delete_workout_template(&self, template_id: &str) -> Result<(), CommandError> {
        let profile_id = open_profile_id(self)?;
        Ok(calendar::delete_workout_template(
            &self.paths,
            profile_id,
            template_id,
        )?)
    }

    /// Creates or moves a scheduled calendar entry in the open profile.
    pub fn set_calendar_entry(
        &self,
        input: SetCalendarEntryInput,
    ) -> Result<CalendarEntry, CommandError> {
        let profile_id = open_profile_id(self)?;
        Ok(calendar::set_calendar_entry(
            &self.paths,
            profile_id,
            input,
        )?)
    }

    /// Deletes a scheduled calendar entry from the open profile.
    pub fn delete_calendar_entry(&self, entry_id: &str) -> Result<(), CommandError> {
        let profile_id = open_profile_id(self)?;
        Ok(calendar::delete_calendar_entry(
            &self.paths,
            profile_id,
            entry_id,
        )?)
    }

    /// Checks whether owned watch `unit_id` is mounted and declares `FIT_TYPE_7` schedule support.
    ///
    /// Returns `supported: false` with a plain-English reason when the watch is not connected.
    pub fn watch_schedule_support(
        &self,
        unit_id: u32,
    ) -> Result<WatchScheduleSupport, CommandError> {
        let profile_id = open_profile_id(self)?;
        ensure_owns_watch(self, profile_id, unit_id)?;
        let Some(watch) = find_mounted_watch(self, unit_id)? else {
            return Ok(WatchScheduleSupport {
                supported: false,
                reason: Some("Watch is not connected.".into()),
                has_existing_schedule: false,
            });
        };
        Ok(watch_schedule_support(&watch.volume)?)
    }

    /// Reads `GARMIN/SCHEDULE/SCHEDULE.FIT` from owned mounted watch `unit_id` read-only.
    /// Returns an empty vector when the watch has no schedule file.
    pub fn read_watch_schedule(&self, unit_id: u32) -> Result<Vec<u8>, CommandError> {
        let profile_id = open_profile_id(self)?;
        ensure_owns_watch(self, profile_id, unit_id)?;
        let watch = mounted_watch(self, unit_id)?;
        Ok(read_watch_schedule(&watch.volume)?.unwrap_or_default())
    }

    /// Writes a training calendar batch (workouts + `FIT_TYPE_7` schedule) into `GARMIN/NEWFILES`.
    ///
    /// Enforces `UpdateGuard`, watch ownership, per-watch job serialisation, and `FIT_TYPE_7`
    /// capability verification before writing any byte.
    pub fn sync_training_calendar_to_watch(
        &self,
        unit_id: u32,
        files: Vec<WriteFile>,
    ) -> Result<WriteOutcome, CommandError> {
        let _work = self.guard.start_work()?;
        let profile_id = open_profile_id(self)?;
        ensure_owns_watch(self, profile_id, unit_id)?;
        let _lease = self.watch_queue.acquire(unit_id)?;
        let watch = mounted_watch(self, unit_id)?;
        let support = watch_schedule_support(&watch.volume)?;
        if !support.supported {
            return Err(Error::InvalidInput(support.reason.unwrap_or_else(|| {
                "This watch does not declare FIT_TYPE_7 training calendar support in GarminDevice.xml."
                    .into()
            }))
            .into());
        }
        let outcome = write_to_newfiles(
            &watch.volume,
            &WriteBatch {
                kind: WriteKind::Schedule,
                files,
            },
        )?;
        self.log(
            LogLevel::Info,
            "watch",
            "Training calendar synced to watch",
            Some(serde_json::json!({ "files": outcome.written.len() })),
        );
        Ok(outcome)
    }
}

pub(super) fn open_profile_id(state: &AppState) -> Result<Uuid, CommandError> {
    let sessions = state.lock_sessions()?;
    let open = sessions.open.as_ref().ok_or_else(super::no_open_profile)?;
    Ok(open.id)
}

fn ensure_owns_watch(state: &AppState, profile_id: Uuid, unit_id: u32) -> Result<(), CommandError> {
    let profile = state.store.get(profile_id)?;
    if profile.watches.iter().any(|w| w.unit_id == unit_id) {
        return Ok(());
    }
    Err(Error::InvalidInput(
        "Link this watch to the profile before backing up or writing to it.".into(),
    )
    .into())
}

fn find_mounted_watch(
    state: &AppState,
    unit_id: u32,
) -> Result<Option<MountedWatch>, CommandError> {
    Ok(find_watches(&state.volumes_root)?
        .into_iter()
        .find(|w| w.unit_id == unit_id))
}

fn mounted_watch(state: &AppState, unit_id: u32) -> Result<MountedWatch, CommandError> {
    find_mounted_watch(state, unit_id)?
        .ok_or_else(|| Error::NotFound("Plug in your watch and try again.".into()).into())
}

pub(super) fn now_unix_seconds() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_secs()).unwrap_or(i64::MAX))
}
