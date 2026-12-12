//! Health, wellness, personal-records and monthly-distance reads for [`AgentVault`].
//!
//! None of these queries return GPS positions or device serial numbers, so every shared
//! access level (`stats` and `stats_routes`) may call them.

use super::AgentVault;
use crate::Result;
use crate::queries::{
    AbnormalHrEventRow, HealthRange, HeartRateSummary, HydrationSummary, PersonalRecordsResponse,
    RecordPeriod, RecordSportGroup, SleepSummary, SportMonthlyDistance, StepsGrouping,
    StepsSummary, TrainingFitnessSummary, get_heart_rate_summary, get_hydration_summary,
    get_personal_records, get_sleep_summary, get_steps_summary, get_training_fitness_summary,
    list_abnormal_hr_events, monthly_distance,
};

impl AgentVault {
    /// Sleep for `range` ending on `end_date`, the same numbers as the app's Sleep page.
    /// Sleep holds no positions, so every shared level sees it.
    ///
    /// # Errors
    /// See the module docs; then as [`get_sleep_summary`].
    pub fn sleep_summary(
        &self,
        profile: &str,
        range: HealthRange,
        start_date: Option<&str>,
        end_date: &str,
    ) -> Result<SleepSummary> {
        let (_, _, conn, _) = self.open(profile, false)?;
        get_sleep_summary(&conn, range, start_date, end_date)
    }

    /// VO2 Max, fitness age, training status and load for `range` ending on `end_date`,
    /// the same numbers as the app's Training & Fitness page. Holds no positions.
    ///
    /// # Errors
    /// See the module docs; then as [`get_training_fitness_summary`].
    pub fn training_fitness(
        &self,
        profile: &str,
        sport: Option<&str>,
        range: HealthRange,
        start_date: Option<&str>,
        end_date: &str,
    ) -> Result<TrainingFitnessSummary> {
        let (_, _, conn, _) = self.open(profile, false)?;
        get_training_fitness_summary(&conn, sport, range, start_date, end_date)
    }

    /// Heart-rate summary for `range` ending on `end_date`, the same numbers as the app's
    /// Heart Rate page. Holds no positions.
    ///
    /// # Errors
    /// See the module docs; then as [`get_heart_rate_summary`].
    pub fn heart_rate_summary(
        &self,
        profile: &str,
        range: HealthRange,
        start_date: Option<&str>,
        end_date: &str,
    ) -> Result<HeartRateSummary> {
        let (_, _, conn, _) = self.open(profile, false)?;
        get_heart_rate_summary(&conn, range, start_date, end_date)
    }

    /// Abnormal heart-rate alerts dated `start_date` to `end_date` (inclusive), oldest
    /// first. Never returns device serial numbers.
    ///
    /// # Errors
    /// See the module docs; then as [`list_abnormal_hr_events`].
    pub fn abnormal_hr_events(
        &self,
        profile: &str,
        start_date: &str,
        end_date: &str,
    ) -> Result<Vec<AbnormalHrEventRow>> {
        let (_, _, conn, _) = self.open(profile, false)?;
        list_abnormal_hr_events(&conn, start_date, end_date)
    }

    /// Step counts and distance for `range` ending on `end_date`, the same numbers as the
    /// app's Steps page. Holds no positions.
    ///
    /// # Errors
    /// See the module docs; then as [`get_steps_summary`].
    pub fn steps_summary(
        &self,
        profile: &str,
        range: HealthRange,
        start_date: Option<&str>,
        end_date: &str,
        grouping: StepsGrouping,
    ) -> Result<StepsSummary> {
        let (_, _, conn, _) = self.open(profile, false)?;
        get_steps_summary(&conn, range, start_date, end_date, grouping)
    }

    /// Personal records for `sport_group` within `period` ending on `reference_date`,
    /// including achieved counts and dynamic `extra_tabs`. Holds no positions.
    ///
    /// # Errors
    /// See the module docs; then as [`get_personal_records`].
    pub fn personal_records(
        &self,
        profile: &str,
        sport_group: RecordSportGroup,
        period: RecordPeriod,
        reference_date: &str,
    ) -> Result<PersonalRecordsResponse> {
        let (_, _, conn, _) = self.open(profile, false)?;
        get_personal_records(&conn, sport_group, period, reference_date)
    }

    /// Daily hydration for `range` ending on `end_date`, the same numbers as the app's
    /// Hydration view. Holds no positions.
    ///
    /// # Errors
    /// See the module docs; then as [`get_hydration_summary`].
    pub fn hydration_summary(
        &self,
        profile: &str,
        range: HealthRange,
        start_date: Option<&str>,
        end_date: &str,
    ) -> Result<HydrationSummary> {
        let (_, _, conn, _) = self.open(profile, false)?;
        get_hydration_summary(&conn, range, start_date, end_date)
    }

    /// Monthly distance per sport for `year` in local watch time. Sports without distance
    /// in `year` are omitted. Holds no positions.
    ///
    /// # Errors
    /// See the module docs; then as [`monthly_distance`].
    pub fn monthly_distance(&self, profile: &str, year: i32) -> Result<Vec<SportMonthlyDistance>> {
        let (_, _, conn, _) = self.open(profile, false)?;
        monthly_distance(&conn, year)
    }
}
