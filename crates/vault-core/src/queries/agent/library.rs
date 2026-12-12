//! Fitness-library reads for [`AgentVault`] (gear, imported workouts, training plans and
//! weekly training reports).

use serde::Serialize;

use super::AgentVault;
use crate::hidden_workouts::load_hidden_workouts;
use crate::queries::{
    GearRow, ImportedTrainingPlanRow, ImportedWorkoutRow, WeeklyTrainingReportRow, list_gear,
    list_imported_training_plans, list_imported_workouts, list_weekly_training_reports,
};
use crate::{Error, Result};

/// One section of [`FitnessLibrary`] that a caller may request.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum FitnessLibrarySection {
    /// Shoes, bikes and other gear items.
    Gear,
    /// Imported Garmin Connect workouts (excluding hidden keys).
    ImportedWorkouts,
    /// Imported Garmin Connect training plans and their dated sessions.
    TrainingPlans,
    /// Weekly Garmin Connect training reports.
    WeeklyReports,
}

/// Requested sections of a profile's imported fitness library. Unrequested sections are
/// omitted when serialised to JSON.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FitnessLibrary {
    /// Gear items, when [`FitnessLibrarySection::Gear`] was included.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gear: Option<Vec<GearRow>>,
    /// Imported workouts (with hidden workouts removed), when
    /// [`FitnessLibrarySection::ImportedWorkouts`] was included.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub imported_workouts: Option<Vec<ImportedWorkoutRow>>,
    /// Imported training plans, when [`FitnessLibrarySection::TrainingPlans`] was included.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub training_plans: Option<Vec<ImportedTrainingPlanRow>>,
    /// Weekly training reports, when [`FitnessLibrarySection::WeeklyReports`] was included.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub weekly_reports: Option<Vec<WeeklyTrainingReportRow>>,
}

impl AgentVault {
    /// Reads the requested sections of `profile`'s imported fitness library.
    ///
    /// Pass `include: None` to load all four sections. Passing `Some(&[])` is refused with
    /// [`Error::InvalidInput`]. Imported workouts respect the profile's
    /// `hidden-imported-workouts.json`.
    ///
    /// # Errors
    /// [`Error::ProfileNotAvailable`] when the profile is off or unknown;
    /// [`Error::InvalidInput`] when `include` is empty; then as the underlying library
    /// queries and [`load_hidden_workouts`].
    pub fn fitness_library(
        &self,
        profile: &str,
        include: Option<&[FitnessLibrarySection]>,
    ) -> Result<FitnessLibrary> {
        let (id, level) = self.require_read(profile)?;
        if let Some([]) = include {
            return Err(Error::InvalidInput(
                "Choose at least one fitness library section to include.".into(),
            ));
        }

        let (conn, _) = self.open_for_id(id, level, false)?;
        let want = |section: FitnessLibrarySection| {
            include.is_none_or(|sections| sections.contains(&section))
        };

        let gear = if want(FitnessLibrarySection::Gear) {
            Some(list_gear(&conn)?)
        } else {
            None
        };
        let imported_workouts = if want(FitnessLibrarySection::ImportedWorkouts) {
            let hidden = load_hidden_workouts(&self.paths, id)?;
            Some(list_imported_workouts(&conn, &hidden)?)
        } else {
            None
        };
        let training_plans = if want(FitnessLibrarySection::TrainingPlans) {
            Some(list_imported_training_plans(&conn)?)
        } else {
            None
        };
        let weekly_reports = if want(FitnessLibrarySection::WeeklyReports) {
            Some(list_weekly_training_reports(&conn)?)
        } else {
            None
        };

        Ok(FitnessLibrary {
            gear,
            imported_workouts,
            training_plans,
            weekly_reports,
        })
    }
}
