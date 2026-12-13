//! Profile commands (task 4.5, spec `profiles`). Wrapped by `src/ipc/profiles.ts`.

use tauri::State;
use vault_core::domain::AgentAccess;
use vault_core::profiles::{Profile, Sex};

use super::{blocking, parse_id};
use crate::error::CommandError;
use crate::state::SharedState;

/// All profiles, in creation order.
#[tauri::command]
pub async fn list_profiles(state: State<'_, SharedState>) -> Result<Vec<Profile>, CommandError> {
    blocking(&state, |s| Ok(s.store.list()?)).await
}

/// Creates a profile with a trimmed name and a palette colour.
#[tauri::command]
pub async fn create_profile(
    state: State<'_, SharedState>,
    name: String,
    colour: String,
) -> Result<Profile, CommandError> {
    blocking(&state, move |s| Ok(s.store.create(&name, &colour)?)).await
}

/// Changes a profile's name and colour. Never touches its data.
#[tauri::command]
pub async fn rename_profile(
    state: State<'_, SharedState>,
    id: String,
    name: String,
    colour: String,
) -> Result<Profile, CommandError> {
    let id = parse_id(&id)?;
    blocking(&state, move |s| Ok(s.store.rename(id, &name, &colour)?)).await
}

/// Sets what an AI agent may read from a profile.
#[tauri::command]
pub async fn set_agent_access(
    state: State<'_, SharedState>,
    id: String,
    level: AgentAccess,
) -> Result<Profile, CommandError> {
    let id = parse_id(&id)?;
    blocking(&state, move |s| Ok(s.store.set_agent_access(id, level)?)).await
}

/// Enables or disables AI workout and training-calendar writes for a profile.
#[tauri::command]
pub async fn set_agent_write_workouts(
    state: State<'_, SharedState>,
    id: String,
    enabled: bool,
) -> Result<Profile, CommandError> {
    let id = parse_id(&id)?;
    blocking(&state, move |s| {
        Ok(s.store.set_agent_write_workouts(id, enabled)?)
    })
    .await
}

/// Enables or disables AI place search, route planning and route writes for a profile.
#[tauri::command]
pub async fn set_agent_write_routes(
    state: State<'_, SharedState>,
    id: String,
    enabled: bool,
) -> Result<Profile, CommandError> {
    let id = parse_id(&id)?;
    blocking(&state, move |s| {
        Ok(s.store.set_agent_write_routes(id, enabled)?)
    })
    .await
}

/// Sets or clears a profile's sex and birth year, which only rate VO2 Max.
#[tauri::command]
pub async fn set_fitness_details(
    state: State<'_, SharedState>,
    id: String,
    sex: Option<Sex>,
    birth_year: Option<u16>,
) -> Result<Profile, CommandError> {
    let id = parse_id(&id)?;
    blocking(&state, move |s| {
        Ok(s.store.set_fitness_details(id, sex, birth_year)?)
    })
    .await
}

/// Opens a profile's database and makes it the open profile.
#[tauri::command]
pub async fn open_profile(
    state: State<'_, SharedState>,
    id: String,
) -> Result<Profile, CommandError> {
    let id = parse_id(&id)?;
    blocking(&state, move |s| s.open_profile(id)).await
}

/// Closes the open profile, if any.
#[tauri::command]
pub async fn close_profile(state: State<'_, SharedState>) -> Result<(), CommandError> {
    blocking(&state, |s| s.close_profile()).await
}

/// Closes the profile if it is open, then moves its folder to the Bin.
#[tauri::command]
pub async fn delete_profile(state: State<'_, SharedState>, id: String) -> Result<(), CommandError> {
    let id = parse_id(&id)?;
    blocking(&state, move |s| s.delete_profile(id, s.bin)).await
}

/// Links a watch to a profile, or updates its model name.
#[tauri::command]
pub async fn link_watch(
    state: State<'_, SharedState>,
    id: String,
    unit_id: u32,
    model: String,
) -> Result<Profile, CommandError> {
    let id = parse_id(&id)?;
    blocking(&state, move |s| {
        Ok(s.store.link_watch(id, unit_id, &model)?)
    })
    .await
}

/// Moves a watch to profile `to`. Refused unless `confirm` is true.
#[tauri::command]
pub async fn move_watch(
    state: State<'_, SharedState>,
    unit_id: u32,
    to: String,
    confirm: bool,
) -> Result<Profile, CommandError> {
    let to = parse_id(&to)?;
    blocking(&state, move |s| {
        Ok(s.store.move_watch(unit_id, to, confirm)?)
    })
    .await
}

/// The ID of the profile that owns a watch, or `None`.
#[tauri::command]
pub async fn owner_of(
    state: State<'_, SharedState>,
    unit_id: u32,
) -> Result<Option<String>, CommandError> {
    blocking(&state, move |s| {
        let owner = s.store.owner_of(unit_id)?;
        Ok(owner.map(|id| id.hyphenated().to_string()))
    })
    .await
}
