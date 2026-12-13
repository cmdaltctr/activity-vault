//! Data model and validation for profile-scoped training calendars (design D1, D2).
//!
//! Step, block, duration and target types match `src/features/transfer/lib/workout.ts`
//! 1-to-1 so saved workout templates pass directly into `encodeWorkout`.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{Error, Result};

/// The `training-calendar.json` format version this app reads and writes.
pub const FORMAT_VERSION: u32 = 2;

/// Seconds between Unix epoch (`1970-01-01 00:00:00 UTC`) and FIT epoch
/// (`1989-12-31 00:00:00 UTC`).
pub const FIT_EPOCH_UNIX_S: i64 = 631_065_600;

/// Maximum expanded FIT `workout_step` messages in a single workout (matches `workout.ts`).
pub const MAX_WORKOUT_STEPS: usize = 20;

/// Maximum characters in one step's notes.
pub const MAX_STEP_NOTES_CHARS: usize = 200;

/// Maximum characters in a workout's notes.
pub const MAX_WORKOUT_NOTES_CHARS: usize = 512;

/// Maximum repetitions of one repeat block.
pub const MAX_REPEAT_COUNT: u16 = 99;

/// Maximum trimmed printable ASCII characters in a workout name (matches `name.ts`).
pub const MAX_WORKOUT_NAME_CHARS: usize = 15;

/// Supported Garmin FIT workout sport keys (matches `WorkoutInput['sport']` in `workout.ts`).
pub const VALID_WORKOUT_SPORTS: [&str; 6] = [
    "running", "cycling", "walking", "hiking", "swimming", "generic",
];

/// Maximum serial numbers of deleted templates one calendar remembers (ADR-027).
pub const MAX_DELETED_SERIAL_NUMBERS: usize = 200;

/// The whole `training-calendar.json` file for one profile.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct TrainingCalendar {
    /// [`FORMAT_VERSION`] when this app wrote the file.
    pub version: u32,
    /// Saved reusable workout templates for this profile.
    pub templates: Vec<SavedWorkoutTemplate>,
    /// Calendar dates pinned to saved workout templates.
    pub entries: Vec<CalendarEntry>,
    /// FIT serial numbers of deleted templates, oldest first, at most
    /// [`MAX_DELETED_SERIAL_NUMBERS`] (ADR-027). Calendar sync removes the watch schedule
    /// entries this app wrote for them. Absent in files written before this field existed.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub deleted_serial_numbers: Vec<u32>,
}

impl Default for TrainingCalendar {
    fn default() -> Self {
        Self {
            version: FORMAT_VERSION,
            templates: Vec::new(),
            entries: Vec::new(),
            deleted_serial_numbers: Vec::new(),
        }
    }
}

impl TrainingCalendar {
    /// Remembers the serial number of a deleted template once, dropping the oldest serials
    /// beyond [`MAX_DELETED_SERIAL_NUMBERS`].
    pub(crate) fn remember_deleted_serial(&mut self, serial_number: u32) {
        if !self.deleted_serial_numbers.contains(&serial_number) {
            self.deleted_serial_numbers.push(serial_number);
        }
        let excess = self
            .deleted_serial_numbers
            .len()
            .saturating_sub(MAX_DELETED_SERIAL_NUMBERS);
        self.deleted_serial_numbers.drain(..excess);
    }
}

/// Garmin Connect step type, written as FIT `intensity` (matches `WorkoutStepType` in `workout.ts`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum SavedWorkoutStepType {
    /// Warm up.
    Warmup,
    /// Main work, labelled by sport (for example Run).
    Active,
    /// Recover.
    Recovery,
    /// Rest.
    Rest,
    /// Cool down.
    Cooldown,
    /// Other.
    Other,
}

/// How a workout step ends (matches `WorkoutDuration` in `workout.ts`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(export)]
pub enum SavedWorkoutDuration {
    /// Fixed time, 1 to 86,400 seconds.
    Time {
        /// Step duration in seconds.
        seconds: u32,
    },
    /// Fixed distance, 1 to 1,000,000 metres.
    Distance {
        /// Step distance in metres.
        metres: u32,
    },
    /// Ends when the lap button is pressed.
    Open,
    /// Ends after 1 to 9,999 kcal.
    Calories {
        /// Calories in kcal.
        kcal: u32,
    },
    /// Ends when heart rate rises above 40 to 240 bpm.
    HeartRateAbove {
        /// Heart rate in beats per minute.
        bpm: u16,
    },
    /// Ends when heart rate falls below 40 to 240 bpm.
    HeartRateBelow {
        /// Heart rate in beats per minute.
        bpm: u16,
    },
}

/// Intensity target of a workout step (matches `WorkoutTarget` in `workout.ts`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(export)]
pub enum SavedWorkoutTarget {
    /// No target.
    Open,
    /// Pace range in seconds per km (`60 <= fast <= slow <= 3600`).
    #[serde(rename_all = "camelCase")]
    #[ts(rename_all = "camelCase")]
    Pace {
        /// Faster pace bound in seconds per kilometre.
        fast_seconds_per_km: u32,
        /// Slower pace bound in seconds per kilometre.
        slow_seconds_per_km: u32,
    },
    /// Cadence range in spm or rpm as entered (`1 <= low <= high <= 300`).
    Cadence {
        /// Lower cadence bound.
        low: u16,
        /// Upper cadence bound.
        high: u16,
    },
    /// Heart-rate zone 1 to 5; the watch applies its own zones.
    HeartRateZone {
        /// Zone number.
        zone: u8,
    },
    /// Custom heart-rate range in bpm (`40 <= low <= high <= 240`).
    #[serde(rename_all = "camelCase")]
    #[ts(rename_all = "camelCase")]
    HeartRate {
        /// Lower heart-rate bound in beats per minute.
        low_bpm: u16,
        /// Upper heart-rate bound in beats per minute.
        high_bpm: u16,
    },
}

/// One workout step (matches `WorkoutStep` in `workout.ts`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SavedWorkoutStep {
    /// Step type.
    pub step_type: SavedWorkoutStepType,
    /// Step notes, up to 200 characters.
    pub notes: String,
    /// How the step ends.
    pub duration: SavedWorkoutDuration,
    /// Intensity target.
    pub target: SavedWorkoutTarget,
}

/// A step, or a repeat of one or more steps, never nested (matches `WorkoutBlock` in `workout.ts`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(export)]
pub enum SavedWorkoutBlock {
    /// One step (1 FIT `workout_step` message).
    Step(SavedWorkoutStep),
    /// Steps repeated 1 to 99 times (the steps plus 1 FIT `workout_step` messages).
    #[serde(rename_all = "camelCase")]
    #[ts(rename_all = "camelCase")]
    Repeat {
        /// Number of repetitions.
        repeat_count: u16,
        /// Steps in each repetition (at least 1).
        steps: Vec<SavedWorkoutStep>,
    },
}

/// One reusable structured workout template saved in `training-calendar.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SavedWorkoutTemplate {
    /// Unique template ID (UUID text).
    pub id: String,
    /// Trimmed watch-safe name (1 to 15 printable ASCII characters).
    pub name: String,
    /// Garmin FIT sport key (`running`, `cycling`, `walking`, `hiking`, `swimming`, `generic`).
    pub sport: String,
    /// Workout notes, up to 512 characters (empty for version 1 templates).
    #[serde(default)]
    pub notes: String,
    /// Ordered workout blocks matching `WorkoutBlock` in `workout.ts`.
    pub blocks: Vec<SavedWorkoutBlock>,
    /// Stable FIT `file_id.serial_number` (`>= 1`) pairing schedules to this workout.
    pub serial_number: u32,
    /// FIT `file_id.time_created` (seconds since 1989-12-31 00:00:00 UTC), bumped on edit.
    pub time_created: u32,
    /// Last modification time in Unix seconds (UTC).
    #[ts(type = "number")]
    pub updated_at: i64,
    /// Default saved route ID in `routes.json`, if any (ADR-025). New calendar entries of
    /// this workout copy it when they are scheduled without a route choice. Deleting the
    /// route clears it; readers treat an unknown ID (after a crash) as no route.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub route_id: Option<String>,
}

/// Input for creating or updating a [`SavedWorkoutTemplate`].
///
/// Route rule (ADR-025, the same as [`SetCalendarEntryInput`]): `route_id: None,
/// clear_route: false` keeps the template's route on an update and sets none on create;
/// `route_id: Some(id)` sets `id` (it must exist in `routes.json`); `clear_route: true`
/// removes it; both together are refused.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SaveWorkoutTemplateInput {
    /// Existing template ID to update, or `None` to create a new template.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    /// Workout name (trimmed, 1 to 15 printable ASCII characters).
    pub name: String,
    /// Garmin FIT sport key.
    pub sport: String,
    /// Workout notes, up to 512 characters.
    #[serde(default)]
    pub notes: String,
    /// Ordered workout blocks (1 to 20 FIT steps).
    pub blocks: Vec<SavedWorkoutBlock>,
    /// Saved route ID to set as the workout's default route.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub route_id: Option<String>,
    /// Remove the workout's default route.
    #[serde(default)]
    pub clear_route: bool,
}

/// One scheduled workout pinned onto a local calendar date.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CalendarEntry {
    /// Unique entry ID (UUID text).
    pub id: String,
    /// Referenced [`SavedWorkoutTemplate::id`].
    pub template_id: String,
    /// Local calendar date (`YYYY-MM-DD`).
    pub date: String,
    /// Linked saved route ID in `routes.json`, if any. May dangle after a crash between
    /// deleting a route and unlinking it; readers treat an unknown ID as no link.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub route_id: Option<String>,
}

/// Input for creating or moving a [`CalendarEntry`].
///
/// Route link rule (design D5, ADR-025): `route_id: None, clear_route: false` keeps the
/// existing link on a move and, on create, copies the workout template's default route when
/// that route still exists; `route_id: Some(id)` links `id` (it must exist in `routes.json`);
/// `clear_route: true` removes the link (on create: no link, the default is not copied);
/// both together are refused.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SetCalendarEntryInput {
    /// Existing entry ID to update/move, or `None` to create a new entry.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    /// Referenced [`SavedWorkoutTemplate::id`].
    pub template_id: String,
    /// Local calendar date (`YYYY-MM-DD`).
    pub date: String,
    /// Saved route ID to link.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub route_id: Option<String>,
    /// Remove the entry's route link.
    #[serde(default)]
    pub clear_route: bool,
}

/// Total FIT `workout_step` messages: a step is 1, a repeat is its steps plus 1
/// (matches `countWorkoutSteps` in `workout.ts`).
#[must_use]
pub fn count_workout_steps(blocks: &[SavedWorkoutBlock]) -> usize {
    blocks
        .iter()
        .map(|block| match block {
            SavedWorkoutBlock::Step(_) => 1,
            SavedWorkoutBlock::Repeat { steps, .. } => steps.len() + 1,
        })
        .sum()
}

/// Converts Unix seconds (UTC) into FIT epoch seconds (`>= 1`).
#[must_use]
pub(crate) fn unix_to_fit_seconds(unix_s: i64) -> u32 {
    let delta = unix_s.saturating_sub(FIT_EPOCH_UNIX_S);
    u32::try_from(delta.clamp(1, i64::from(u32::MAX))).unwrap_or(1)
}

/// Validates and trims a watch-safe workout name (1 to 15 printable ASCII characters).
pub(crate) fn clean_workout_name(raw: &str) -> Result<String> {
    clean_watch_name(raw, "Workout")
}

/// Validates and trims a watch-safe name (1 to 15 printable ASCII characters) shared by
/// workouts and saved routes. `label` is the capitalised noun used in messages.
pub(crate) fn clean_watch_name(raw: &str, label: &str) -> Result<String> {
    let name = raw.trim();
    if name.is_empty() {
        return Err(Error::InvalidInput(format!(
            "Enter a {} name of at least 1 character.",
            label.to_lowercase()
        )));
    }
    if name.chars().count() > MAX_WORKOUT_NAME_CHARS {
        return Err(Error::InvalidInput(format!(
            "{label} name must be at most {MAX_WORKOUT_NAME_CHARS} characters."
        )));
    }
    if !name.bytes().all(|b| (0x20..=0x7E).contains(&b)) {
        return Err(Error::InvalidInput(format!(
            "{label} name must use printable ASCII characters only."
        )));
    }
    Ok(name.to_owned())
}

/// Validates that `sport` is one of [`VALID_WORKOUT_SPORTS`].
pub(crate) fn validate_sport(sport: &str) -> Result<()> {
    if VALID_WORKOUT_SPORTS.contains(&sport) {
        Ok(())
    } else {
        Err(Error::InvalidInput(
            "Choose a supported workout sport.".into(),
        ))
    }
}

/// Validates workout notes: at most [`MAX_WORKOUT_NOTES_CHARS`] characters.
pub(crate) fn validate_workout_notes(notes: &str) -> Result<()> {
    check(
        notes.chars().count() <= MAX_WORKOUT_NOTES_CHARS,
        "Workout notes must be at most 512 characters.",
    )
}

/// Validates workout blocks: 1 to [`MAX_WORKOUT_STEPS`] FIT steps and every design D1 bound.
pub(crate) fn validate_blocks(blocks: &[SavedWorkoutBlock]) -> Result<()> {
    if blocks.is_empty() {
        return Err(Error::InvalidInput(
            "Add at least one workout step before saving.".into(),
        ));
    }
    if count_workout_steps(blocks) > MAX_WORKOUT_STEPS {
        return Err(Error::InvalidInput(format!(
            "A workout can have at most {MAX_WORKOUT_STEPS} FIT steps."
        )));
    }
    blocks.iter().try_for_each(|block| match block {
        SavedWorkoutBlock::Step(step) => validate_step(step),
        SavedWorkoutBlock::Repeat {
            repeat_count,
            steps,
        } => {
            check(
                (1..=MAX_REPEAT_COUNT).contains(repeat_count),
                "Repeat count must be between 1 and 99.",
            )?;
            check(!steps.is_empty(), "A repeat needs at least one step.")?;
            steps.iter().try_for_each(validate_step)
        }
    })
}

/// Heart-rate bounds shared by heart-rate durations and custom heart-rate targets.
const HEART_RATE_BPM: std::ops::RangeInclusive<u16> = 40..=240;

fn check(ok: bool, message: &str) -> Result<()> {
    if ok {
        Ok(())
    } else {
        Err(Error::InvalidInput(message.into()))
    }
}

fn validate_step(step: &SavedWorkoutStep) -> Result<()> {
    check(
        step.notes.chars().count() <= MAX_STEP_NOTES_CHARS,
        "Step notes must be at most 200 characters.",
    )?;
    validate_duration(&step.duration)?;
    validate_target(&step.target)
}

fn validate_duration(duration: &SavedWorkoutDuration) -> Result<()> {
    match duration {
        SavedWorkoutDuration::Time { seconds } => check(
            (1..=86_400).contains(seconds),
            "Step time must be between 1 second and 24 hours.",
        ),
        SavedWorkoutDuration::Distance { metres } => check(
            (1..=1_000_000).contains(metres),
            "Step distance must be between 1 m and 1,000 km.",
        ),
        SavedWorkoutDuration::Open => Ok(()),
        SavedWorkoutDuration::Calories { kcal } => check(
            (1..=9_999).contains(kcal),
            "Step calories must be between 1 and 9,999 kcal.",
        ),
        SavedWorkoutDuration::HeartRateAbove { bpm }
        | SavedWorkoutDuration::HeartRateBelow { bpm } => check(
            HEART_RATE_BPM.contains(bpm),
            "Step heart rate must be between 40 and 240 bpm.",
        ),
    }
}

fn validate_target(target: &SavedWorkoutTarget) -> Result<()> {
    match target {
        SavedWorkoutTarget::Open => Ok(()),
        SavedWorkoutTarget::Pace {
            fast_seconds_per_km: fast,
            slow_seconds_per_km: slow,
        } => check(
            60 <= *fast && fast <= slow && *slow <= 3_600,
            "Pace target must be between 1:00 and 60:00 per km, fast pace first.",
        ),
        SavedWorkoutTarget::Cadence { low, high } => check(
            1 <= *low && low <= high && *high <= 300,
            "Cadence target must be between 1 and 300, low value first.",
        ),
        SavedWorkoutTarget::HeartRateZone { zone } => check(
            (1..=5).contains(zone),
            "Heart rate zone must be between 1 and 5.",
        ),
        SavedWorkoutTarget::HeartRate { low_bpm, high_bpm } => check(
            HEART_RATE_BPM.contains(low_bpm)
                && low_bpm <= high_bpm
                && HEART_RATE_BPM.contains(high_bpm),
            "Heart rate target must be between 40 and 240 bpm, low value first.",
        ),
    }
}

#[cfg(test)]
#[path = "model_tests.rs"]
mod tests;
