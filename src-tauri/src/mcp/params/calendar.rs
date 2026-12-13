//! Training-calendar read and workout/schedule write tool inputs with full v2 FIT schemas.

use rmcp::schemars::JsonSchema;
use serde::Deserialize;
use vault_core::calendar::{
    SaveWorkoutTemplateInput, SavedWorkoutBlock, SavedWorkoutDuration, SavedWorkoutStep,
    SavedWorkoutStepType, SavedWorkoutTarget, SetCalendarEntryInput,
};
use vault_core::queries::agent::ScheduleWorkoutAction;

/// Input of `get_training_calendar`.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
pub struct TrainingCalendarInput {
    /// Profile ID from `list_profiles`.
    pub profile_id: String,
    /// First local date to include, `YYYY-MM-DD`. Optional unless `include_activities` is true.
    pub from: Option<String>,
    /// Last local date to include, `YYYY-MM-DD`. Optional unless `include_activities` is true.
    pub to: Option<String>,
    /// When true, also returns completed activities in `[from, to]` (requires both `from` and `to`).
    #[serde(default)]
    pub include_activities: bool,
}

/// Garmin Connect workout step type, written as FIT `intensity`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
#[schemars(crate = "rmcp::schemars")]
pub enum WorkoutStepTypeInput {
    /// Warm up.
    Warmup,
    /// Main work step.
    Active,
    /// Active recovery step.
    Recovery,
    /// Rest step.
    Rest,
    /// Cool down.
    Cooldown,
    /// Other step type.
    Other,
}

impl From<WorkoutStepTypeInput> for SavedWorkoutStepType {
    fn from(value: WorkoutStepTypeInput) -> Self {
        match value {
            WorkoutStepTypeInput::Warmup => Self::Warmup,
            WorkoutStepTypeInput::Active => Self::Active,
            WorkoutStepTypeInput::Recovery => Self::Recovery,
            WorkoutStepTypeInput::Rest => Self::Rest,
            WorkoutStepTypeInput::Cooldown => Self::Cooldown,
            WorkoutStepTypeInput::Other => Self::Other,
        }
    }
}

/// How a workout step ends (watch FIT limits apply).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[schemars(crate = "rmcp::schemars")]
pub enum WorkoutDurationInput {
    /// Fixed time duration: 1 to 86,400 seconds (up to 24 hours).
    Time {
        /// Step duration in seconds (1 to 86,400).
        seconds: u32,
    },
    /// Fixed distance duration: 1 to 1,000,000 metres (up to 1,000 km).
    Distance {
        /// Step distance in metres (1 to 1,000,000).
        metres: u32,
    },
    /// Open step; ends when the watch lap button is pressed.
    Open,
    /// Calorie target: 1 to 9,999 kcal.
    Calories {
        /// Calories in kcal (1 to 9,999).
        kcal: u32,
    },
    /// Ends when heart rate rises above `bpm` (40 to 240 bpm).
    HeartRateAbove {
        /// Heart rate threshold in beats per minute (40 to 240).
        bpm: u16,
    },
    /// Ends when heart rate falls below `bpm` (40 to 240 bpm).
    HeartRateBelow {
        /// Heart rate threshold in beats per minute (40 to 240).
        bpm: u16,
    },
}

impl From<WorkoutDurationInput> for SavedWorkoutDuration {
    fn from(value: WorkoutDurationInput) -> Self {
        match value {
            WorkoutDurationInput::Time { seconds } => Self::Time { seconds },
            WorkoutDurationInput::Distance { metres } => Self::Distance { metres },
            WorkoutDurationInput::Open => Self::Open,
            WorkoutDurationInput::Calories { kcal } => Self::Calories { kcal },
            WorkoutDurationInput::HeartRateAbove { bpm } => Self::HeartRateAbove { bpm },
            WorkoutDurationInput::HeartRateBelow { bpm } => Self::HeartRateBelow { bpm },
        }
    }
}

/// Intensity target of a workout step (watch FIT limits apply).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[schemars(crate = "rmcp::schemars")]
pub enum WorkoutTargetInput {
    /// No target.
    Open,
    /// Pace range in seconds per kilometre: 60 to 3,600 s/km, with `fastSecondsPerKm <= slowSecondsPerKm`.
    #[serde(rename_all = "camelCase")]
    Pace {
        /// Faster pace bound in seconds per kilometre (60 to 3,600, `<= slowSecondsPerKm`).
        fast_seconds_per_km: u32,
        /// Slower pace bound in seconds per kilometre (60 to 3,600, `>= fastSecondsPerKm`).
        slow_seconds_per_km: u32,
    },
    /// Cadence range in spm or rpm: 1 to 300, with `low <= high`.
    Cadence {
        /// Lower cadence bound (1 to 300, `<= high`).
        low: u16,
        /// Upper cadence bound (1 to 300, `>= low`).
        high: u16,
    },
    /// Heart-rate zone 1 to 5 (the watch applies its own zones).
    HeartRateZone {
        /// Zone number (1 to 5).
        zone: u8,
    },
    /// Custom heart-rate range in bpm: 40 to 240 bpm, with `lowBpm <= highBpm`.
    #[serde(rename_all = "camelCase")]
    HeartRate {
        /// Lower heart-rate bound in beats per minute (40 to 240, `<= highBpm`).
        low_bpm: u16,
        /// Upper heart-rate bound in beats per minute (40 to 240, `>= lowBpm`).
        high_bpm: u16,
    },
}

impl From<WorkoutTargetInput> for SavedWorkoutTarget {
    fn from(value: WorkoutTargetInput) -> Self {
        match value {
            WorkoutTargetInput::Open => Self::Open,
            WorkoutTargetInput::Pace {
                fast_seconds_per_km,
                slow_seconds_per_km,
            } => Self::Pace {
                fast_seconds_per_km,
                slow_seconds_per_km,
            },
            WorkoutTargetInput::Cadence { low, high } => Self::Cadence { low, high },
            WorkoutTargetInput::HeartRateZone { zone } => Self::HeartRateZone { zone },
            WorkoutTargetInput::HeartRate { low_bpm, high_bpm } => {
                Self::HeartRate { low_bpm, high_bpm }
            }
        }
    }
}

/// One workout step in a block.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
#[schemars(crate = "rmcp::schemars")]
pub struct WorkoutStepInput {
    /// Step type: `warmup`, `active`, `recovery`, `rest`, `cooldown` or `other`.
    pub step_type: WorkoutStepTypeInput,
    /// Optional step notes, at most 200 characters (defaults to empty).
    #[serde(default)]
    pub notes: String,
    /// How the step ends.
    pub duration: WorkoutDurationInput,
    /// Intensity target for the step.
    pub target: WorkoutTargetInput,
}

impl From<WorkoutStepInput> for SavedWorkoutStep {
    fn from(value: WorkoutStepInput) -> Self {
        Self {
            step_type: value.step_type.into(),
            notes: value.notes,
            duration: value.duration.into(),
            target: value.target.into(),
        }
    }
}

/// A single step or a non-nested repeat of one or more steps.
///
/// Expanded FIT step limit is 20 per workout: a `step` counts as 1 FIT step and a `repeat`
/// counts as `steps.len() + 1` FIT steps.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[schemars(crate = "rmcp::schemars")]
pub enum WorkoutBlockInput {
    /// One step (counts as 1 FIT `workout_step` message).
    Step(WorkoutStepInput),
    /// Repeat of 1 or more steps, 1 to 99 times (counts as `steps.len() + 1` FIT steps).
    #[serde(rename_all = "camelCase")]
    Repeat {
        /// Number of repetitions (1 to 99).
        repeat_count: u16,
        /// Ordered steps in each repetition (at least 1; total workout FIT steps must be <= 20).
        steps: Vec<WorkoutStepInput>,
    },
}

impl From<WorkoutBlockInput> for SavedWorkoutBlock {
    fn from(value: WorkoutBlockInput) -> Self {
        match value {
            WorkoutBlockInput::Step(step) => Self::Step(step.into()),
            WorkoutBlockInput::Repeat {
                repeat_count,
                steps,
            } => Self::Repeat {
                repeat_count,
                steps: steps.into_iter().map(Into::into).collect(),
            },
        }
    }
}

/// Input of `save_workout`. Omit `id` to create; provide `id` to update an existing template.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
pub struct SaveWorkoutInput {
    /// Profile ID from `list_profiles` (must have `canWriteWorkouts: true`).
    pub profile_id: String,
    /// Existing template ID to update in place, or omit to create a new template.
    pub id: Option<String>,
    /// Watch-safe workout name: 1 to 15 trimmed printable ASCII characters.
    pub name: String,
    /// Garmin FIT sport key: `running`, `cycling`, `walking`, `hiking`, `swimming` or `generic`.
    pub sport: String,
    /// Optional workout notes, at most 512 characters (defaults to empty).
    #[serde(default)]
    pub notes: String,
    /// Ordered workout blocks: at least 1 block and at most 20 expanded FIT steps
    /// (a `step` counts as 1; a `repeat` counts as `steps.len() + 1`).
    pub blocks: Vec<WorkoutBlockInput>,
    /// Saved route ID from `list_routes` to set as the workout's default route. New calendar
    /// entries copy it when scheduled without a route choice. An update without `route_id`
    /// or `clear_route` keeps the current route. Do not combine with `clear_route`.
    pub route_id: Option<String>,
    /// Set to true to remove the workout's default route.
    #[serde(default)]
    pub clear_route: bool,
}

impl SaveWorkoutInput {
    /// Converts this MCP input into [`SaveWorkoutTemplateInput`].
    pub fn into_core(self) -> SaveWorkoutTemplateInput {
        SaveWorkoutTemplateInput {
            id: self.id,
            name: self.name,
            sport: self.sport,
            notes: self.notes,
            blocks: self.blocks.into_iter().map(Into::into).collect(),
            route_id: self.route_id,
            clear_route: self.clear_route,
        }
    }
}

/// Input of `delete_workout`.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
pub struct DeleteWorkoutInput {
    /// Profile ID from `list_profiles` (must have `canWriteWorkouts: true`).
    pub profile_id: String,
    /// Saved workout template ID to delete (also removes its scheduled calendar entries).
    pub template_id: String,
}

/// Input of `schedule_workout`: either a single `date` (optionally with `entry_id` to move)
/// or an atomic `dates` list (1 to 60 dates), optionally linked to a saved route.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
pub struct ScheduleWorkoutInput {
    /// Profile ID from `list_profiles` (must have `canWriteWorkouts: true`).
    pub profile_id: String,
    /// Saved workout template ID to schedule.
    pub template_id: String,
    /// Existing calendar entry ID to move or reassign; use only with single `date`, not `dates`.
    pub entry_id: Option<String>,
    /// Single local calendar date (`YYYY-MM-DD`). Do not combine with `dates`.
    pub date: Option<String>,
    /// List of 1 to 60 local calendar dates (`YYYY-MM-DD`) to schedule atomically. Do not combine
    /// with `date` or `entry_id`.
    pub dates: Option<Vec<String>>,
    /// Saved route ID from `list_routes` to link to the new or moved entry (or every entry of
    /// `dates`). New entries without `route_id` or `clear_route` copy the workout's default
    /// route; moving an entry without either keeps its link. Do not combine with
    /// `clear_route`.
    pub route_id: Option<String>,
    /// Set to true to link no route: removes a moved entry's link, and new entries (single
    /// `date` or `dates`) skip the workout's default route.
    #[serde(default)]
    pub clear_route: bool,
}

impl ScheduleWorkoutInput {
    /// Converts this input into a single-entry or atomic-batch [`ScheduleWorkoutAction`].
    ///
    /// # Errors
    /// A plain message when `date`, `entry_id` and `dates` are missing or mixed, or when
    /// `route_id` and `clear_route` are both given.
    pub fn into_action(self) -> Result<ScheduleWorkoutAction, String> {
        if self.route_id.is_some() && self.clear_route {
            return Err("Give either `route_id` or `clear_route: true`, not both.".to_owned());
        }
        match (self.entry_id, self.date, self.dates) {
            (None, None, Some(dates)) => Ok(ScheduleWorkoutAction::Batch {
                template_id: self.template_id,
                dates,
                route_id: self.route_id,
                clear_route: self.clear_route,
            }),
            (id, Some(date), None) => Ok(ScheduleWorkoutAction::Single(SetCalendarEntryInput {
                id,
                template_id: self.template_id,
                date,
                route_id: self.route_id,
                clear_route: self.clear_route,
            })),
            _ => Err(
                "Give either a single `date` (optionally with `entry_id` to move an entry) \
                 or a `dates` list (1 to 60 dates). Do not mix them."
                    .to_owned(),
            ),
        }
    }
}

/// Input of `unschedule_workout`: either one `entry_id` or an atomic `entry_ids` list (1 to 60).
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
pub struct UnscheduleWorkoutInput {
    /// Profile ID from `list_profiles` (must have `canWriteWorkouts: true`).
    pub profile_id: String,
    /// Single calendar entry ID to remove. Do not combine with `entry_ids`.
    pub entry_id: Option<String>,
    /// List of 1 to 60 calendar entry IDs to remove atomically. Do not combine with `entry_id`.
    pub entry_ids: Option<Vec<String>>,
}

impl UnscheduleWorkoutInput {
    /// Converts `entry_id` or `entry_ids` into a list of entry IDs to remove.
    ///
    /// # Errors
    /// A plain message when neither or both fields are set.
    pub fn into_entry_ids(self) -> Result<Vec<String>, String> {
        match (self.entry_id, self.entry_ids) {
            (Some(id), None) => Ok(vec![id]),
            (None, Some(ids)) => Ok(ids),
            _ => Err(
                "Give either `entry_id` or `entry_ids` (1 to 60 entry IDs). Do not mix them."
                    .to_owned(),
            ),
        }
    }
}

#[cfg(test)]
#[path = "calendar_tests.rs"]
mod tests;
