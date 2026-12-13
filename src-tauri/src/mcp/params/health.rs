//! Health, wellness, personal-records and fitness-library tool inputs.

use rmcp::schemars::JsonSchema;
use serde::Deserialize;
use vault_core::queries::agent::FitnessLibrarySection;
use vault_core::queries::{HealthRange, RecordPeriod, RecordSportGroup, StepsGrouping};

use super::parse_range;

/// Input of `get_sleep_summary`.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
pub struct SleepRangeInput {
    /// Profile ID from `list_profiles`.
    pub profile_id: String,
    /// `day1`, `days7`, `weeks4`, `year1`, `all` or `custom`.
    pub range: String,
    /// First local date, `YYYY-MM-DD`; only for `custom`.
    pub start_date: Option<String>,
    /// Last local date to include, `YYYY-MM-DD`.
    pub end_date: String,
}

impl SleepRangeInput {
    /// The range as a [`HealthRange`].
    ///
    /// # Errors
    /// A plain message when `range` is not one of the six names.
    pub fn parsed_range(&self) -> Result<HealthRange, String> {
        parse_range(&self.range)
    }
}

/// Input of `get_training_fitness`.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
pub struct TrainingFitnessInput {
    /// Profile ID from `list_profiles`.
    pub profile_id: String,
    /// `day1`, `days7`, `weeks4`, `year1`, `all` or `custom`.
    pub range: String,
    /// First local date, `YYYY-MM-DD`; only for `custom`.
    pub start_date: Option<String>,
    /// Last local date to include, `YYYY-MM-DD`.
    pub end_date: String,
    /// A sport key such as `running`; omit for the overall values.
    pub sport: Option<String>,
}

impl TrainingFitnessInput {
    /// The range as a [`HealthRange`].
    ///
    /// # Errors
    /// A plain message when `range` is not one of the six names.
    pub fn parsed_range(&self) -> Result<HealthRange, String> {
        parse_range(&self.range)
    }
}

/// Input of `get_heart_rate_summary`.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
pub struct HeartRateInput {
    /// Profile ID from `list_profiles`.
    pub profile_id: String,
    /// `day1`, `days7`, `weeks4`, `year1`, `all` or `custom`.
    pub range: String,
    /// First local date, `YYYY-MM-DD`; only for `custom`.
    pub start_date: Option<String>,
    /// Last local date to include, `YYYY-MM-DD`.
    pub end_date: String,
}

impl HeartRateInput {
    /// The range as a [`HealthRange`].
    ///
    /// # Errors
    /// A plain message when `range` is not one of the six names.
    pub fn parsed_range(&self) -> Result<HealthRange, String> {
        parse_range(&self.range)
    }
}

/// Input of `list_abnormal_hr_events`.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
pub struct AbnormalHrInput {
    /// Profile ID from `list_profiles`.
    pub profile_id: String,
    /// First local date to include, `YYYY-MM-DD`.
    pub start_date: String,
    /// Last local date to include, `YYYY-MM-DD`.
    pub end_date: String,
}

/// Input of `get_steps_summary`.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
pub struct StepsInput {
    /// Profile ID from `list_profiles`.
    pub profile_id: String,
    /// `day1`, `days7`, `weeks4`, `year1`, `all` or `custom`.
    pub range: String,
    /// First local date, `YYYY-MM-DD`; only for `custom`.
    pub start_date: Option<String>,
    /// Last local date to include, `YYYY-MM-DD`.
    pub end_date: String,
    /// Bucket grouping: `auto` (default), `daily`, `weekly` or `monthly`.
    pub grouping: Option<String>,
}

impl StepsInput {
    /// The range as a [`HealthRange`].
    ///
    /// # Errors
    /// A plain message when `range` is not one of the six names.
    pub fn parsed_range(&self) -> Result<HealthRange, String> {
        parse_range(&self.range)
    }

    /// Resolves `grouping` (or the app default for `range` when omitted or `auto`).
    ///
    /// # Errors
    /// A plain message when `grouping` is not `auto`, `daily`, `weekly` or `monthly`.
    pub fn parsed_grouping(&self, range: HealthRange) -> Result<StepsGrouping, String> {
        let Some(raw) = self.grouping.as_deref() else {
            return Ok(default_steps_grouping(range));
        };
        match raw.trim().to_ascii_lowercase().as_str() {
            "auto" => Ok(default_steps_grouping(range)),
            "daily" => Ok(StepsGrouping::Daily),
            "weekly" => Ok(StepsGrouping::Weekly),
            "monthly" => Ok(StepsGrouping::Monthly),
            _ => Err("Unknown grouping. Use auto, daily, weekly or monthly.".to_owned()),
        }
    }
}

fn default_steps_grouping(range: HealthRange) -> StepsGrouping {
    match range {
        HealthRange::Day1 | HealthRange::Days7 | HealthRange::Weeks4 => StepsGrouping::Daily,
        HealthRange::Year1 | HealthRange::All | HealthRange::Custom => StepsGrouping::Weekly,
    }
}

/// Input of `get_personal_records`.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
pub struct PersonalRecordsInput {
    /// Profile ID from `list_profiles`.
    pub profile_id: String,
    /// Built-in group (`steps`, `running`, `cycling`, `pool_swimming`, `strength`, `yoga`) or any
    /// recorded sport key such as `hiking` or `walking`.
    pub sport_group: String,
    /// Time window: `weeks12`, `months6`, `year1` or `all_time`.
    pub period: String,
    /// End local date of the window, `YYYY-MM-DD`.
    pub reference_date: String,
}

impl PersonalRecordsInput {
    /// Parses `sport_group` into [`RecordSportGroup`].
    ///
    /// # Errors
    /// A plain message when `sport_group` is blank.
    pub fn parsed_sport_group(&self) -> Result<RecordSportGroup, String> {
        let cleaned = self.sport_group.trim().to_ascii_lowercase();
        if cleaned.is_empty() {
            return Err(
                "Choose a sport group, such as steps, running, cycling, pool_swimming, \
                 strength, yoga or a recorded sport key."
                    .to_owned(),
            );
        }
        Ok(match cleaned.as_str() {
            "steps" => RecordSportGroup::Steps,
            "running" => RecordSportGroup::Running,
            "cycling" => RecordSportGroup::Cycling,
            "pool_swimming" => RecordSportGroup::PoolSwimming,
            "strength" => RecordSportGroup::Strength,
            "yoga" => RecordSportGroup::Yoga,
            _ => RecordSportGroup::Sport(cleaned),
        })
    }

    /// Parses `period` into [`RecordPeriod`].
    ///
    /// # Errors
    /// A plain message when `period` is not one of the four names.
    pub fn parsed_period(&self) -> Result<RecordPeriod, String> {
        match self.period.trim().to_ascii_lowercase().as_str() {
            "weeks12" => Ok(RecordPeriod::Weeks12),
            "months6" => Ok(RecordPeriod::Months6),
            "year1" => Ok(RecordPeriod::Year1),
            "all_time" => Ok(RecordPeriod::AllTime),
            _ => Err("Unknown period. Use weeks12, months6, year1 or all_time.".to_owned()),
        }
    }
}

/// Input of `get_hydration_summary`.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
pub struct HydrationInput {
    /// Profile ID from `list_profiles`.
    pub profile_id: String,
    /// `day1`, `days7`, `weeks4`, `year1`, `all` or `custom`.
    pub range: String,
    /// First local date, `YYYY-MM-DD`; only for `custom`.
    pub start_date: Option<String>,
    /// Last local date to include, `YYYY-MM-DD`.
    pub end_date: String,
}

impl HydrationInput {
    /// The range as a [`HealthRange`].
    ///
    /// # Errors
    /// A plain message when `range` is not one of the six names.
    pub fn parsed_range(&self) -> Result<HealthRange, String> {
        parse_range(&self.range)
    }
}

/// Input of `get_fitness_library`.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
pub struct FitnessLibraryInput {
    /// Profile ID from `list_profiles`.
    pub profile_id: String,
    /// Sections to include: `gear`, `imported_workouts`, `training_plans`, `weekly_reports`.
    /// Omit to load all four sections.
    pub include: Option<Vec<String>>,
}

impl FitnessLibraryInput {
    /// Parses `include` into [`FitnessLibrarySection`] values.
    ///
    /// # Errors
    /// A plain message when `include` is empty or contains an unknown section name.
    pub fn parsed_include(&self) -> Result<Option<Vec<FitnessLibrarySection>>, String> {
        let Some(raw) = &self.include else {
            return Ok(None);
        };
        if raw.is_empty() {
            return Err("Choose at least one fitness library section to include.".to_owned());
        }
        let sections = raw
            .iter()
            .map(|item| match item.trim().to_ascii_lowercase().as_str() {
                "gear" => Ok(FitnessLibrarySection::Gear),
                "imported_workouts" => Ok(FitnessLibrarySection::ImportedWorkouts),
                "training_plans" => Ok(FitnessLibrarySection::TrainingPlans),
                "weekly_reports" => Ok(FitnessLibrarySection::WeeklyReports),
                _ => Err(
                    "Unknown fitness library section. Use gear, imported_workouts, \
                     training_plans or weekly_reports."
                        .to_owned(),
                ),
            })
            .collect::<Result<Vec<_>, _>>()?;
        Ok(Some(sections))
    }
}

#[cfg(test)]
#[path = "health_tests.rs"]
mod tests;
