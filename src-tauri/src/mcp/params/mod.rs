//! Tool inputs as agents send them, and their conversion to vault-core types.

mod activities;
mod calendar;
mod health;
mod routes;

use vault_core::queries::HealthRange;

pub use activities::{
    ActivityInput, ListActivitiesInput, LogsInput, MonthlyDistanceInput, SqlInput, TotalsInput,
};
pub use calendar::{
    DeleteWorkoutInput, SaveWorkoutInput, ScheduleWorkoutInput, TrainingCalendarInput,
    UnscheduleWorkoutInput,
};
pub use health::{
    AbnormalHrInput, FitnessLibraryInput, HeartRateInput, HydrationInput, PersonalRecordsInput,
    SleepRangeInput, StepsInput, TrainingFitnessInput,
};
pub use routes::{ListRoutesInput, PlanRouteInput, RouteInput, SaveRouteInput, SearchPlacesInput};

/// A range name as a [`HealthRange`], ignoring case and spaces around it.
pub(super) fn parse_range(range: &str) -> Result<HealthRange, String> {
    match range.trim().to_ascii_lowercase().as_str() {
        "day1" => Ok(HealthRange::Day1),
        "days7" => Ok(HealthRange::Days7),
        "weeks4" => Ok(HealthRange::Weeks4),
        "year1" => Ok(HealthRange::Year1),
        "all" => Ok(HealthRange::All),
        "custom" => Ok(HealthRange::Custom),
        _ => Err("Unknown range. Use day1, days7, weeks4, year1, all or custom.".to_owned()),
    }
}

#[cfg(test)]
pub(super) fn property_names<T: rmcp::schemars::JsonSchema>() -> Vec<String> {
    let schema = serde_json::to_value(rmcp::schemars::schema_for!(T)).unwrap();
    let mut names: Vec<String> = schema["properties"]
        .as_object()
        .unwrap()
        .keys()
        .cloned()
        .collect();
    names.sort();
    names
}

/// True when the advertised schema of `T` says it takes no other fields.
#[cfg(test)]
pub(super) fn schema_denies_extra_fields<T: rmcp::schemars::JsonSchema>() -> bool {
    let schema = serde_json::to_value(rmcp::schemars::schema_for!(T)).unwrap();
    schema["additionalProperties"] == serde_json::Value::Bool(false)
}

/// Asserts that `input` is refused because of `field`, with a message that names it and
/// lists the fields the tool takes, so an agent can correct the call.
#[cfg(test)]
pub(super) fn assert_refuses_field<T: serde::de::DeserializeOwned + std::fmt::Debug>(
    input: serde_json::Value,
    field: &str,
) {
    let error = serde_json::from_value::<T>(input).unwrap_err().to_string();
    assert!(
        error.contains(&format!("unknown field `{field}`")) && error.contains("expected"),
        "{error}"
    );
}
