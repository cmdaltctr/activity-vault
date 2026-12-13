//! Saved route commands for the open profile, and online "Snap to paths" (task 3.3,
//! saved-routes design D1 to D3). Wrapped by `src/ipc/routes.ts`.

use tauri::State;
use vault_core::routes::{
    HillPreference, PlannedRoute, RouteWaypoint, SaveRouteInput, SavedRoute, SavedRouteSummary,
    UpdateRouteMetadataInput, plan_preview,
};

use super::blocking;
use crate::error::CommandError;
use crate::routes::valhalla::route_waypoints;
use crate::state::SharedState;

/// Saved routes of the open profile, without geometry.
#[tauri::command]
pub async fn list_saved_routes(
    state: State<'_, SharedState>,
) -> Result<Vec<SavedRouteSummary>, CommandError> {
    blocking(&state, |s| s.list_saved_routes()).await
}

/// One saved route of the open profile with its points.
#[tauri::command]
pub async fn get_saved_route(
    state: State<'_, SharedState>,
    route_id: String,
) -> Result<SavedRoute, CommandError> {
    blocking(&state, move |s| s.get_saved_route(&route_id)).await
}

/// Creates a route (no `id`) or replaces an existing one in the open profile.
#[tauri::command]
pub async fn save_saved_route(
    state: State<'_, SharedState>,
    input: SaveRouteInput,
) -> Result<SavedRoute, CommandError> {
    blocking(&state, move |s| s.save_saved_route(input)).await
}

/// Renames a route or changes its sport or notes.
#[tauri::command]
pub async fn update_saved_route_metadata(
    state: State<'_, SharedState>,
    input: UpdateRouteMetadataInput,
) -> Result<SavedRoute, CommandError> {
    blocking(&state, move |s| s.update_saved_route_metadata(input)).await
}

/// Deletes a route and clears its calendar links; returns the number of entries unlinked.
#[tauri::command]
pub async fn delete_saved_route(
    state: State<'_, SharedState>,
    route_id: String,
) -> Result<usize, CommandError> {
    blocking(&state, move |s| s.delete_saved_route(&route_id)).await
}

/// Shows the GPX file dialog in Rust and imports the chosen file. `None` when cancelled.
#[tauri::command]
pub async fn import_gpx_route(
    state: State<'_, SharedState>,
) -> Result<Option<SavedRoute>, CommandError> {
    blocking(&state, |s| s.import_gpx_route()).await
}

/// Saves a recorded activity's GPS track as a route named `name`.
#[tauri::command]
pub async fn save_activity_as_route(
    state: State<'_, SharedState>,
    activity_id: i64,
    name: String,
) -> Result<SavedRoute, CommandError> {
    blocking(&state, move |s| {
        s.save_activity_as_route(activity_id, &name)
    })
    .await
}

/// Snaps 2 to 10 waypoints to OpenStreetMap paths through FOSSGIS Valhalla. Only the
/// waypoints, sport costing and hill preference are sent; the result is not saved.
#[tauri::command]
pub async fn snap_route_to_paths(
    state: State<'_, SharedState>,
    waypoints: Vec<RouteWaypoint>,
    sport: String,
    hill_preference: HillPreference,
) -> Result<PlannedRoute, CommandError> {
    let client = state.map_http_client()?;
    let track = route_waypoints(
        &client,
        &state.valhalla_throttle,
        &state.routing_endpoints.valhalla_route_url,
        &waypoints,
        &sport,
        hill_preference,
    )
    .await?;
    Ok(plan_preview(&track, &sport)?)
}
