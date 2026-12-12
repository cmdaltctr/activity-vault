//! Health, wellness, personal-records and fitness-library tool inputs.

use rmcp::schemars::JsonSchema;
use serde::Deserialize;
use vault_core::queries::agent::FitnessLibrarySection;
use vault_core::queries::{HealthRange, RecordPeriod, RecordSportGroup, StepsGrouping};

use super::parse_range;

/// Input of `get_sleep_summary`.
#[derive(Debug, Deserialize, JsonSchema)]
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
mod tests {
    use super::*;
    use crate::mcp::params::property_names;

    fn range_input(range: &str) -> TrainingFitnessInput {
        TrainingFitnessInput {
            profile_id: String::new(),
            range: range.into(),
            start_date: None,
            end_date: "2024-03-02".into(),
            sport: None,
        }
    }

    fn steps_input(grouping: Option<&str>) -> StepsInput {
        StepsInput {
            profile_id: String::new(),
            range: "days7".into(),
            start_date: None,
            end_date: "2024-03-02".into(),
            grouping: grouping.map(str::to_owned),
        }
    }

    #[test]
    fn only_the_training_tool_offers_a_sport() {
        assert_eq!(
            property_names::<SleepRangeInput>(),
            ["end_date", "profile_id", "range", "start_date"]
        );
        assert_eq!(
            property_names::<TrainingFitnessInput>(),
            ["end_date", "profile_id", "range", "sport", "start_date"]
        );
        assert_eq!(
            property_names::<HeartRateInput>(),
            ["end_date", "profile_id", "range", "start_date"]
        );
        assert_eq!(
            property_names::<AbnormalHrInput>(),
            ["end_date", "profile_id", "start_date"]
        );
        assert_eq!(
            property_names::<StepsInput>(),
            ["end_date", "grouping", "profile_id", "range", "start_date"]
        );
        assert_eq!(
            property_names::<PersonalRecordsInput>(),
            ["period", "profile_id", "reference_date", "sport_group"]
        );
        assert_eq!(
            property_names::<HydrationInput>(),
            ["end_date", "profile_id", "range", "start_date"]
        );
        assert_eq!(
            property_names::<FitnessLibraryInput>(),
            ["include", "profile_id"]
        );
    }

    #[test]
    fn range_input_names_each_health_range() {
        for (name, range) in [
            ("day1", HealthRange::Day1),
            ("days7", HealthRange::Days7),
            ("weeks4", HealthRange::Weeks4),
            ("year1", HealthRange::Year1),
            ("all", HealthRange::All),
            (" Custom ", HealthRange::Custom),
        ] {
            assert_eq!(range_input(name).parsed_range(), Ok(range));
        }
        let error = range_input("week").parsed_range().unwrap_err();
        assert!(error.starts_with("Unknown range"), "{error}");
        let sleep = SleepRangeInput {
            profile_id: String::new(),
            range: "Year1".into(),
            start_date: None,
            end_date: "2024-03-02".into(),
        };
        assert_eq!(sleep.parsed_range(), Ok(HealthRange::Year1));
    }

    #[test]
    fn steps_grouping_resolves_auto_explicit_and_errors() {
        for (range, expected) in [
            (HealthRange::Day1, StepsGrouping::Daily),
            (HealthRange::Days7, StepsGrouping::Daily),
            (HealthRange::Weeks4, StepsGrouping::Daily),
            (HealthRange::Year1, StepsGrouping::Weekly),
            (HealthRange::All, StepsGrouping::Weekly),
            (HealthRange::Custom, StepsGrouping::Weekly),
        ] {
            assert_eq!(steps_input(None).parsed_grouping(range), Ok(expected));
            assert_eq!(
                steps_input(Some(" Auto ")).parsed_grouping(range),
                Ok(expected)
            );
        }
        assert_eq!(
            steps_input(Some("daily")).parsed_grouping(HealthRange::Year1),
            Ok(StepsGrouping::Daily)
        );
        assert_eq!(
            steps_input(Some("WEEKLY")).parsed_grouping(HealthRange::Days7),
            Ok(StepsGrouping::Weekly)
        );
        assert_eq!(
            steps_input(Some("monthly")).parsed_grouping(HealthRange::Days7),
            Ok(StepsGrouping::Monthly)
        );
        assert_eq!(
            steps_input(Some("hourly")).parsed_grouping(HealthRange::Days7),
            Err("Unknown grouping. Use auto, daily, weekly or monthly.".to_owned())
        );
    }

    #[test]
    fn personal_records_parses_builtin_dynamic_and_periods() {
        let make = |sport_group: &str, period: &str| PersonalRecordsInput {
            profile_id: String::new(),
            sport_group: sport_group.into(),
            period: period.into(),
            reference_date: "2026-06-01".into(),
        };
        for (raw, expected) in [
            ("steps", RecordSportGroup::Steps),
            ("Running", RecordSportGroup::Running),
            ("cycling", RecordSportGroup::Cycling),
            ("pool_swimming", RecordSportGroup::PoolSwimming),
            ("strength", RecordSportGroup::Strength),
            ("yoga", RecordSportGroup::Yoga),
            (" Hiking ", RecordSportGroup::Sport("hiking".into())),
        ] {
            assert_eq!(make(raw, "year1").parsed_sport_group(), Ok(expected));
        }
        assert!(make("   ", "year1").parsed_sport_group().is_err());

        for (raw, expected) in [
            ("weeks12", RecordPeriod::Weeks12),
            ("months6", RecordPeriod::Months6),
            ("YEAR1", RecordPeriod::Year1),
            (" all_time ", RecordPeriod::AllTime),
        ] {
            assert_eq!(make("running", raw).parsed_period(), Ok(expected));
        }
        assert_eq!(
            make("running", "month1").parsed_period(),
            Err("Unknown period. Use weeks12, months6, year1 or all_time.".to_owned())
        );
    }

    #[test]
    fn fitness_library_include_parses_sections_and_rejects_empty_or_unknown() {
        let all = FitnessLibraryInput {
            profile_id: String::new(),
            include: None,
        };
        assert_eq!(all.parsed_include(), Ok(None));

        let selected = FitnessLibraryInput {
            profile_id: String::new(),
            include: Some(vec![
                "gear".into(),
                " Imported_Workouts ".into(),
                "training_plans".into(),
                "weekly_reports".into(),
            ]),
        };
        assert_eq!(
            selected.parsed_include(),
            Ok(Some(vec![
                FitnessLibrarySection::Gear,
                FitnessLibrarySection::ImportedWorkouts,
                FitnessLibrarySection::TrainingPlans,
                FitnessLibrarySection::WeeklyReports,
            ]))
        );

        let empty = FitnessLibraryInput {
            profile_id: String::new(),
            include: Some(vec![]),
        };
        assert_eq!(
            empty.parsed_include(),
            Err("Choose at least one fitness library section to include.".to_owned())
        );

        let unknown = FitnessLibraryInput {
            profile_id: String::new(),
            include: Some(vec!["shoes".into()]),
        };
        assert!(
            unknown
                .parsed_include()
                .unwrap_err()
                .starts_with("Unknown fitness library section")
        );
    }
}
