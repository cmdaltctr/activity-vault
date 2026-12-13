//! Saved-route reads and gated route writes for [`AgentVault`] (saved-routes design D6).
//!
//! - Reads (`list_routes`, `get_route`) need a shared profile; geometry, bounds, names and
//!   notes only at "Stats and routes".
//! - Writes and network tools need `agentWriteRoutes` too, and never touch `gpx` or
//!   `activity` routes. They write only `routes.json` (plus clearing `routeId` in
//!   `training-calendar.json` when a route is deleted).
//! - Each write appends a privacy-safe `mcp` audit entry: the operation and a count only.
//!
//! The HTTP call to the router lives in `src-tauri`: it calls [`AgentVault::prepare_plan_route`]
//! for the request body, sends it, parses the reply with
//! [`crate::routes::valhalla::parse_route_response`], then calls
//! [`AgentVault::finish_plan_route`].

use serde::Serialize;
use serde_json::Value;
use uuid::Uuid;

use super::AgentVault;
use super::calendar::now_unix_secs;
use crate::domain::AgentAccess;
use crate::logging::{LogLevel, append_log};
use crate::routes::valhalla::build_route_request;
use crate::routes::{
    AGENT_MAX_ROUTE_POINTS, AgentRouteSummary, HillPreference, PlannedRoute, RouteBounds,
    RoutePointInput, RouteSource, RouteWaypoint, RoutedTrack, SaveRouteInput, SavedRoute,
    build_geometry, clean_route_name, get_route, load_routes, modify_route, plan_preview,
    remove_route, save_route, set_geometry, thin_points, validate_route_notes,
    validate_route_sport,
};
use crate::{Error, Result};

/// Name given to a saved planned route when the agent gives none.
pub const DEFAULT_PLANNED_ROUTE_NAME: &str = "Planned Route";

/// Input of `save_route`: create a `manual` route from explicit points (`id` is `None`;
/// `name`, `sport` and `points` required) or change an agent-modifiable route (any
/// field; new points make it `manual`).
#[derive(Debug, Clone, PartialEq, Default)]
pub struct AgentSaveRouteInput {
    /// Existing `manual` or `routed` route to change.
    pub id: Option<String>,
    /// Watch-safe name.
    pub name: Option<String>,
    /// Route sport.
    pub sport: Option<String>,
    /// Notes, up to 512 characters.
    pub notes: Option<String>,
    /// At least 2 points.
    pub points: Option<Vec<RoutePointInput>>,
}

/// Input of `plan_route`.
#[derive(Debug, Clone, PartialEq)]
pub struct PlanRouteRequest {
    /// 2 to 10 ordered waypoints.
    pub waypoints: Vec<RouteWaypoint>,
    /// Route sport.
    pub sport: String,
    /// Hill preference for the router.
    pub hill_preference: HillPreference,
    /// Save the planned route into `routes.json`.
    pub save: bool,
    /// Existing `manual` or `routed` route to replace (needs `save`).
    pub id: Option<String>,
    /// Name for the saved route.
    pub name: Option<String>,
    /// Notes for the saved route.
    pub notes: Option<String>,
}

/// Result of `plan_route`: never coordinates; `name`, `notes` and `bounds` only at
/// "Stats and routes".
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentPlannedRoute {
    /// ID of the saved route; absent when not saved.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    /// Route name; only at "Stats and routes".
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// Route notes; only at "Stats and routes".
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    /// Route sport.
    pub sport: String,
    /// Always `routed`.
    pub source: RouteSource,
    /// Total distance in metres.
    pub distance_m: f64,
    /// Smoothed ascent in metres, when elevation was available.
    pub ascent_m: Option<f64>,
    /// Smoothed descent in metres, when elevation was available.
    pub descent_m: Option<f64>,
    /// Moving time at the sport's default speed, in seconds.
    pub estimated_time_s: u32,
    /// Number of points (stored points when saved).
    pub point_count: usize,
    /// Whether the router sent usable elevation.
    pub elevation_available: bool,
    /// Route bounds; only at "Stats and routes".
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bounds: Option<RouteBounds>,
}

/// Result of `delete_route`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeletedRouteOutcome {
    /// ID of the deleted route.
    pub deleted_route_id: String,
    /// Number of calendar entries whose route link was cleared.
    pub unlinked_entry_count: usize,
}

impl AgentVault {
    /// Summaries of `profile`'s saved routes: no coordinates or bounds at any level, and
    /// `name` and `notes` only at "Stats and routes".
    ///
    /// # Errors
    /// [`Error::ProfileNotAvailable`] when the profile is off or unknown; then as
    /// [`load_routes`].
    pub fn list_routes(&self, profile: &str) -> Result<Vec<AgentRouteSummary>> {
        let (id, level) = self.require_read(profile)?;
        let with_names = level == AgentAccess::StatsRoutes;
        Ok(load_routes(&self.paths, id)?
            .routes
            .iter()
            .map(|r| AgentRouteSummary::new(r, with_names))
            .collect())
    }

    /// One saved route with bounds and points thinned to [`AGENT_MAX_ROUTE_POINTS`]; only
    /// at "Stats and routes".
    ///
    /// # Errors
    /// [`Error::ProfileNotAvailable`] when the profile is off or unknown;
    /// [`Error::PositionsNotShared`] at "Stats only"; then as [`get_route`].
    pub fn get_route(&self, profile: &str, route_id: &str) -> Result<SavedRoute> {
        let (id, level) = self.require_read(profile)?;
        if level != AgentAccess::StatsRoutes {
            return Err(Error::PositionsNotShared);
        }
        let mut route = get_route(&self.paths, id, route_id)?;
        route.points = thin_points(&route.points, AGENT_MAX_ROUTE_POINTS);
        Ok(route)
    }

    /// Checks that `profile` allows route planning and writes, before any network call
    /// (`search_places`, `plan_route`).
    ///
    /// # Errors
    /// [`Error::ProfileNotAvailable`] when the profile is off, unknown or its folder is
    /// gone; [`Error::RouteWritesNotAllowed`] when route writes are turned off.
    pub fn check_route_write_allowed(&self, profile: &str) -> Result<()> {
        self.require_route_write(profile).map(|_| ())
    }

    /// Creates a `manual` route from explicit points, or changes a `manual` or `routed`
    /// route. Returns the summary (`name` and `notes` only at "Stats and routes").
    ///
    /// # Errors
    /// As [`Self::check_route_write_allowed`]; [`Error::InvalidInput`] for missing or
    /// invalid fields or an owner-imported route; [`Error::NotFound`] for an unknown ID.
    pub fn save_route(
        &self,
        profile: &str,
        input: AgentSaveRouteInput,
    ) -> Result<AgentRouteSummary> {
        let (id, level) = self.require_route_write(profile)?;
        let now = now_unix_secs();
        let saved = match input.id {
            None => {
                let (Some(name), Some(sport), Some(points)) =
                    (input.name, input.sport, input.points)
                else {
                    return Err(Error::InvalidInput(
                        "Give a name, a sport and at least 2 points to create a route.".into(),
                    ));
                };
                let new = SaveRouteInput {
                    id: None,
                    name,
                    sport,
                    notes: input.notes.unwrap_or_default(),
                    source: RouteSource::Manual,
                    waypoints: Vec::new(),
                    points,
                };
                save_route(&self.paths, id, new, now)?
            }
            Some(route_id) => {
                let name = input.name.as_deref().map(clean_route_name).transpose()?;
                if let Some(sport) = &input.sport {
                    validate_route_sport(sport)?;
                }
                if let Some(notes) = &input.notes {
                    validate_route_notes(notes)?;
                }
                let geometry = input.points.as_deref().map(build_geometry).transpose()?;
                modify_route(&self.paths, id, &route_id, now, |route| {
                    protect(route)?;
                    if let Some(name) = name {
                        route.name = name;
                    }
                    if let Some(sport) = input.sport {
                        route.sport = sport;
                    }
                    if let Some(notes) = input.notes {
                        route.notes = notes;
                    }
                    if let Some(geometry) = geometry {
                        set_geometry(route, geometry);
                        route.source = RouteSource::Manual;
                        route.waypoints.clear();
                    }
                    Ok(())
                })?
            }
        };
        self.audit("Saved route", 1);
        Ok(AgentRouteSummary::new(
            &saved,
            level == AgentAccess::StatsRoutes,
        ))
    }

    /// Deletes a `manual` or `routed` route and clears every calendar link to it, even
    /// when workout writes are off.
    ///
    /// # Errors
    /// As [`Self::check_route_write_allowed`]; [`Error::InvalidInput`] for an
    /// owner-imported route; [`Error::NotFound`] for an unknown ID.
    pub fn delete_route(&self, profile: &str, route_id: &str) -> Result<DeletedRouteOutcome> {
        let (id, _) = self.require_route_write(profile)?;
        let unlinked = remove_route(&self.paths, id, route_id, protect)?;
        self.audit(
            &format!("Deleted route (unlinked {unlinked} calendar entries)"),
            unlinked,
        );
        Ok(DeletedRouteOutcome {
            deleted_route_id: route_id.to_owned(),
            unlinked_entry_count: unlinked,
        })
    }

    /// Checks permission and every input of `plan_route` before any network call, and
    /// returns the router request body.
    ///
    /// # Errors
    /// As [`Self::check_route_write_allowed`]; [`Error::InvalidInput`] for invalid
    /// waypoints, sport, name or notes, `id` without `save`, or an owner-imported route;
    /// [`Error::NotFound`] for an unknown `id`.
    pub fn prepare_plan_route(&self, profile: &str, request: &PlanRouteRequest) -> Result<Value> {
        let (id, _) = self.require_route_write(profile)?;
        check_plan_fields(request)?;
        if let Some(route_id) = &request.id {
            protect(&get_route(&self.paths, id, route_id)?)?;
        }
        build_route_request(&request.waypoints, &request.sport, request.hill_preference)
    }

    /// Measures the routed `track` and, when `request.save` is set, saves it as a `routed`
    /// route (replacing `request.id` when given). Permission and the target route are
    /// checked again, as they may have changed during the network call.
    ///
    /// # Errors
    /// As [`Self::prepare_plan_route`]; then as [`save_route`].
    pub fn finish_plan_route(
        &self,
        profile: &str,
        request: PlanRouteRequest,
        track: &RoutedTrack,
    ) -> Result<AgentPlannedRoute> {
        let (id, level) = self.require_route_write(profile)?;
        check_plan_fields(&request)?;
        let preview = plan_preview(track, &request.sport)?;
        let saved = if request.save {
            Some(self.save_planned(id, &request, track)?)
        } else {
            None
        };
        self.audit(
            if saved.is_some() {
                "Planned and saved route"
            } else {
                "Planned route without saving"
            },
            1,
        );
        let with_names = level == AgentAccess::StatsRoutes;
        let (name, notes) = match &saved {
            Some(route) => (Some(route.name.clone()), Some(route.notes.clone())),
            None => (
                request.name.as_deref().map(clean_route_name).transpose()?,
                request.notes.clone(),
            ),
        };
        Ok(planned_outcome(
            saved.as_ref(),
            preview,
            request.sport,
            with_names,
            name,
            notes,
        ))
    }

    fn save_planned(
        &self,
        id: Uuid,
        request: &PlanRouteRequest,
        track: &RoutedTrack,
    ) -> Result<SavedRoute> {
        let now = now_unix_secs();
        let Some(route_id) = &request.id else {
            let input = SaveRouteInput {
                id: None,
                name: request
                    .name
                    .clone()
                    .unwrap_or_else(|| DEFAULT_PLANNED_ROUTE_NAME.to_owned()),
                sport: request.sport.clone(),
                notes: request.notes.clone().unwrap_or_default(),
                source: RouteSource::Routed,
                waypoints: request.waypoints.clone(),
                points: track.points.clone(),
            };
            return save_route(&self.paths, id, input, now);
        };
        let name = request.name.as_deref().map(clean_route_name).transpose()?;
        let geometry = build_geometry(&track.points)?;
        modify_route(&self.paths, id, route_id, now, |route| {
            protect(route)?;
            if let Some(name) = name {
                route.name = name;
            }
            if let Some(notes) = &request.notes {
                route.notes.clone_from(notes);
            }
            route.sport.clone_from(&request.sport);
            route.source = RouteSource::Routed;
            route.waypoints.clone_from(&request.waypoints);
            set_geometry(route, geometry);
            Ok(())
        })
    }

    /// Checks that `profile` is shared, has route writes enabled and still has its folder.
    fn require_route_write(&self, profile: &str) -> Result<(Uuid, AgentAccess)> {
        let (id, record) = self.shared_profile(profile)?;
        if !record.agent_write_routes {
            return Err(Error::RouteWritesNotAllowed);
        }
        if !self.paths.profile_dir(id).is_dir() {
            return Err(Error::ProfileNotAvailable);
        }
        Ok((id, record.agent_access))
    }

    fn audit(&self, message: &str, count: usize) {
        append_log(
            &self.paths.log_file(),
            LogLevel::Info,
            "mcp",
            message,
            Some(serde_json::json!({ "count": count })),
        );
    }
}

/// Refuses owner-imported routes (`gpx`, `activity`).
fn protect(route: &SavedRoute) -> Result<()> {
    if route.source.agent_may_modify() {
        Ok(())
    } else {
        Err(Error::InvalidInput(
            "Owner-imported routes can only be changed in Activity Vault.".into(),
        ))
    }
}

fn check_plan_fields(request: &PlanRouteRequest) -> Result<()> {
    if request.id.is_some() && !request.save {
        return Err(Error::InvalidInput(
            "Set `save` to true to replace an existing route.".into(),
        ));
    }
    if let Some(name) = &request.name {
        clean_route_name(name)?;
    }
    if let Some(notes) = &request.notes {
        validate_route_notes(notes)?;
    }
    crate::routes::valhalla::validate_routing_waypoints(&request.waypoints, &request.sport)
}

fn planned_outcome(
    saved: Option<&SavedRoute>,
    preview: PlannedRoute,
    sport: String,
    with_names: bool,
    name: Option<String>,
    notes: Option<String>,
) -> AgentPlannedRoute {
    AgentPlannedRoute {
        id: saved.map(|r| r.id.clone()),
        name: name.filter(|_| with_names),
        notes: notes.filter(|_| with_names),
        sport,
        source: RouteSource::Routed,
        distance_m: preview.distance_m,
        ascent_m: preview.ascent_m,
        descent_m: preview.descent_m,
        estimated_time_s: preview.estimated_time_s,
        point_count: saved.map_or(preview.points.len(), |r| r.points.len()),
        elevation_available: preview.elevation_available,
        bounds: with_names.then_some(preview.bounds),
    }
}

#[cfg(test)]
#[path = "routes_tests.rs"]
mod tests;
