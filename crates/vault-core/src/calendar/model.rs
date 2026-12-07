//! Data model and validation for profile-scoped training calendars (design D1, D2).
//!
//! Block, duration, target and intensity types match `src/features/transfer/lib/workout.ts`
//! 1-to-1 so saved workout templates pass directly into `encodeWorkout`.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{Error, Result};

/// The `training-calendar.json` format version this app reads and writes.
pub const FORMAT_VERSION: u32 = 1;

/// Seconds between Unix epoch (`1970-01-01 00:00:00 UTC`) and FIT epoch
/// (`1989-12-31 00:00:00 UTC`).
pub const FIT_EPOCH_UNIX_S: i64 = 631_065_600;

/// Maximum expanded FIT `workout_step` messages in a single workout (matches `workout.ts`).
pub const MAX_WORKOUT_STEPS: usize = 20;

/// Maximum trimmed printable ASCII characters in a workout name (matches `name.ts`).
pub const MAX_WORKOUT_NAME_CHARS: usize = 15;

/// Supported Garmin FIT workout sport keys (matches `WorkoutInput['sport']` in `workout.ts`).
pub const VALID_WORKOUT_SPORTS: [&str; 6] = [
    "running", "cycling", "walking", "hiking", "swimming", "generic",
];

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
}

impl Default for TrainingCalendar {
    fn default() -> Self {
        Self {
            version: FORMAT_VERSION,
            templates: Vec::new(),
            entries: Vec::new(),
        }
    }
}

/// Duration of a single workout step (matches `WorkoutDuration` in `workout.ts`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(export)]
pub enum SavedWorkoutDuration {
    /// Fixed duration in seconds (`>= 1`).
    Time {
        /// Step duration in seconds.
        seconds: u32,
    },
    /// Fixed distance in metres (`>= 1`).
    Distance {
        /// Step distance in metres.
        metres: u32,
    },
    /// Open step ended by pressing the lap button.
    Open,
}

/// Intensity target of a workout step (matches `WorkoutTarget` in `workout.ts`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(export)]
pub enum SavedWorkoutTarget {
    /// No target range.
    Open,
    /// Heart-rate zone in beats per minute (`40 <= low_bpm <= high_bpm <= 240`).
    #[serde(rename_all = "camelCase")]
    #[ts(rename_all = "camelCase")]
    HeartRate {
        /// Lower heart-rate bound in beats per minute.
        low_bpm: u16,
        /// Upper heart-rate bound in beats per minute.
        high_bpm: u16,
    },
    /// Pace range in seconds per kilometre (`60 <= fast_seconds_per_km <= slow_seconds_per_km`).
    #[serde(rename_all = "camelCase")]
    #[ts(rename_all = "camelCase")]
    Pace {
        /// Faster pace bound in seconds per kilometre.
        fast_seconds_per_km: u32,
        /// Slower pace bound in seconds per kilometre.
        slow_seconds_per_km: u32,
    },
}

/// Step intensity classification (matches `WorkoutBlock['intensity']` in `workout.ts`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum SavedWorkoutIntensity {
    /// Warm-up phase.
    Warmup,
    /// Main active phase.
    Active,
    /// Recovery or rest phase.
    Rest,
    /// Cool-down phase.
    Cooldown,
}

/// Duration and target for one half (work or rest) of a repeat block.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SavedWorkoutInterval {
    /// Interval duration.
    pub duration: SavedWorkoutDuration,
    /// Interval target.
    pub target: SavedWorkoutTarget,
}

/// One structured block in a saved workout (matches `WorkoutBlock` in `workout.ts`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(export)]
pub enum SavedWorkoutBlock {
    /// Single step (counts as 1 FIT `workout_step` message).
    #[serde(rename_all = "camelCase")]
    #[ts(rename_all = "camelCase")]
    Step {
        /// Optional short display label (trimmed to 15 chars on FIT encode).
        label: String,
        /// Step intensity.
        intensity: SavedWorkoutIntensity,
        /// Step duration.
        duration: SavedWorkoutDuration,
        /// Step target.
        target: SavedWorkoutTarget,
    },
    /// Repeated work + rest block (counts as 3 FIT `workout_step` messages).
    #[serde(rename_all = "camelCase")]
    #[ts(rename_all = "camelCase")]
    Repeat {
        /// Number of repetitions (`>= 1`).
        repeat_count: u16,
        /// Active work interval.
        work: SavedWorkoutInterval,
        /// Rest interval between repetitions.
        rest: SavedWorkoutInterval,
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
    /// Ordered workout blocks matching `WorkoutBlock` in `workout.ts`.
    pub blocks: Vec<SavedWorkoutBlock>,
    /// Stable FIT `file_id.serial_number` (`>= 1`) pairing schedules to this workout.
    pub serial_number: u32,
    /// FIT `file_id.time_created` (seconds since 1989-12-31 00:00:00 UTC), bumped on edit.
    pub time_created: u32,
    /// Last modification time in Unix seconds (UTC).
    #[ts(type = "number")]
    pub updated_at: i64,
}

/// Input for creating or updating a [`SavedWorkoutTemplate`].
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
    /// Ordered workout blocks (1 to 20 expanded FIT steps).
    pub blocks: Vec<SavedWorkoutBlock>,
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
}

/// Input for creating or moving a [`CalendarEntry`].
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
}

/// Total expanded FIT `workout_step` messages (matches `countWorkoutSteps` in `workout.ts`).
#[must_use]
pub fn count_workout_steps(blocks: &[SavedWorkoutBlock]) -> usize {
    blocks
        .iter()
        .map(|block| match block {
            SavedWorkoutBlock::Step { .. } => 1,
            SavedWorkoutBlock::Repeat { .. } => 3,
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
    let name = raw.trim();
    if name.is_empty() {
        return Err(Error::InvalidInput(
            "Enter a workout name of at least 1 character.".into(),
        ));
    }
    if name.chars().count() > MAX_WORKOUT_NAME_CHARS {
        return Err(Error::InvalidInput(format!(
            "Workout name must be at most {MAX_WORKOUT_NAME_CHARS} characters."
        )));
    }
    if !name.bytes().all(|b| (0x20..=0x7E).contains(&b)) {
        return Err(Error::InvalidInput(
            "Workout name must use printable ASCII characters only.".into(),
        ));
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

/// Validates workout blocks: non-empty, within [`MAX_WORKOUT_STEPS`], and valid bounds.
pub(crate) fn validate_blocks(blocks: &[SavedWorkoutBlock]) -> Result<()> {
    if blocks.is_empty() {
        return Err(Error::InvalidInput(
            "Add at least one workout step before saving.".into(),
        ));
    }
    let step_count = count_workout_steps(blocks);
    if step_count > MAX_WORKOUT_STEPS {
        return Err(Error::InvalidInput(format!(
            "A workout can have at most {MAX_WORKOUT_STEPS} FIT steps."
        )));
    }
    for block in blocks {
        match block {
            SavedWorkoutBlock::Step {
                duration, target, ..
            } => {
                validate_duration(duration)?;
                validate_target(target)?;
            }
            SavedWorkoutBlock::Repeat {
                repeat_count,
                work,
                rest,
            } => {
                if *repeat_count == 0 {
                    return Err(Error::InvalidInput(
                        "Repeat count must be at least 1.".into(),
                    ));
                }
                validate_duration(&work.duration)?;
                validate_target(&work.target)?;
                validate_duration(&rest.duration)?;
                validate_target(&rest.target)?;
            }
        }
    }
    Ok(())
}

fn validate_duration(duration: &SavedWorkoutDuration) -> Result<()> {
    match duration {
        SavedWorkoutDuration::Time { seconds } if *seconds == 0 => Err(Error::InvalidInput(
            "Step duration must be at least 1 second.".into(),
        )),
        SavedWorkoutDuration::Distance { metres } if *metres == 0 => Err(Error::InvalidInput(
            "Step distance must be at least 1 metre.".into(),
        )),
        SavedWorkoutDuration::Time { .. }
        | SavedWorkoutDuration::Distance { .. }
        | SavedWorkoutDuration::Open => Ok(()),
    }
}

fn validate_target(target: &SavedWorkoutTarget) -> Result<()> {
    match target {
        SavedWorkoutTarget::Open => Ok(()),
        SavedWorkoutTarget::HeartRate { low_bpm, high_bpm } => {
            if !(40..=240).contains(low_bpm) || !(40..=240).contains(high_bpm) || low_bpm > high_bpm
            {
                return Err(Error::InvalidInput(
                    "Heart-rate target must be between 40 and 240 bpm with low <= high.".into(),
                ));
            }
            Ok(())
        }
        SavedWorkoutTarget::Pace {
            fast_seconds_per_km,
            slow_seconds_per_km,
        } => {
            if *fast_seconds_per_km < 60 || fast_seconds_per_km > slow_seconds_per_km {
                return Err(Error::InvalidInput(
                    "Pace target must be at least 60 s/km with fastest <= slowest.".into(),
                ));
            }
            Ok(())
        }
    }
}

#[cfg(test)]
#[path = "model_tests.rs"]
mod tests;
