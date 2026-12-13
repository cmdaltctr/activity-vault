//! Saved-route read tools and opt-in place search, route planning and route write tools
//! (task 3.4, saved-routes design D6).
//!
//! Permission comes first: the profile must be shared ("profile not available" otherwise),
//! and the search, plan and write tools need `agentWriteRoutes`. Both are checked on a
//! blocking thread before any HTTP request, so a refused call sends nothing.

use rmcp::handler::server::wrapper::Parameters;
use rmcp::{tool, tool_router};
use vault_core::maps::photon::PlaceMatch;
use vault_core::queries::agent::AgentPlannedRoute;

use super::super::params::{
    ListRoutesInput, PlanRouteInput, RouteInput, SaveRouteInput, SearchPlacesInput,
};
use super::{ToolResult, VaultServer, plain, reply};
use crate::maps::search::search_place_matches;
use crate::routes::valhalla::post_route;

#[tool_router(router = routes_router, vis = "pub(super)")]
impl VaultServer {
    #[tool(
        description = "List a profile's saved routes: id, sport, source (gpx, activity, manual \
        or routed), distanceM, ascentM, descentM, pointCount and updatedAt. name and notes are \
        included only when the profile shares routes (stats_routes). Never returns coordinates."
    )]
    async fn list_routes(&self, Parameters(input): Parameters<ListRoutesInput>) -> ToolResult {
        self.call("list_routes", move |v| {
            plain(v.list_routes(&input.profile_id))
        })
        .await
    }

    #[tool(
        description = "Get one saved route with name, notes, bounds and points thinned to at \
        most 1,000 (lat, lon, distanceM, altitudeM). Only for profiles that share routes \
        (stats_routes)."
    )]
    async fn get_route(&self, Parameters(input): Parameters<RouteInput>) -> ToolResult {
        self.call("get_route", move |v| {
            plain(v.get_route(&input.profile_id, &input.route_id))
        })
        .await
    }

    #[tool(
        description = "Look up public places by name in OpenStreetMap (Photon) to find \
        waypoints for plan_route (requires canWriteRoutes). Sends only the query text. Returns \
        up to 6 matches: name, region, country, lat, lon and bounds (null when unknown)."
    )]
    async fn search_places(&self, Parameters(input): Parameters<SearchPlacesInput>) -> ToolResult {
        reply("search_places", self.search(input).await)
    }

    #[tool(
        description = "Snap 2 to 10 ordered waypoints to OpenStreetMap paths with the FOSSGIS \
        Valhalla router (requires canWriteRoutes). sport: walking, running, hiking, cycling or \
        generic; hill_preference: flat, balanced or hilly. Set save to true to store it as a \
        routed route (name 1-15 printable ASCII chars, default \"Planned Route\"); give id with \
        save to replace a manual or routed route. Sends only the waypoints. Returns id (when \
        saved), sport, source, distanceM, ascentM, descentM, estimatedTimeS, pointCount and \
        elevationAvailable; name, notes and bounds only at stats_routes."
    )]
    async fn plan_route(&self, Parameters(input): Parameters<PlanRouteInput>) -> ToolResult {
        reply("plan_route", self.plan(input).await)
    }

    #[tool(
        description = "Create a manual route from explicit points (name, sport and at least 2 \
        points), or change a manual or routed route by id (any of name, sport, notes, points) \
        (requires canWriteRoutes). Routes the owner imported (gpx, activity) cannot be changed. \
        Returns the route summary; name and notes only at stats_routes."
    )]
    async fn save_route(&self, Parameters(input): Parameters<SaveRouteInput>) -> ToolResult {
        self.call("save_route", move |v| {
            let profile_id = input.profile_id.clone();
            plain(v.save_route(&profile_id, input.into_core()))
        })
        .await
    }

    #[tool(
        description = "Delete a manual or routed saved route and clear its link from any \
        scheduled calendar entries, which stay scheduled (requires canWriteRoutes). Routes the \
        owner imported (gpx, activity) cannot be deleted. Returns deletedRouteId and \
        unlinkedEntryCount."
    )]
    async fn delete_route(&self, Parameters(input): Parameters<RouteInput>) -> ToolResult {
        self.call("delete_route", move |v| {
            plain(v.delete_route(&input.profile_id, &input.route_id))
        })
        .await
    }
}

impl VaultServer {
    /// Checks route permission, then sends only `query` (and `limit=6`) to Photon.
    async fn search(&self, input: SearchPlacesInput) -> Result<Vec<PlaceMatch>, String> {
        let profile_id = input.profile_id;
        self.blocking(move |v| plain(v.check_route_write_allowed(&profile_id)))
            .await?;
        let client = self.net.client()?;
        plain(
            search_place_matches(
                &client,
                &self.net.photon_throttle,
                &self.net.map_endpoints.photon_base_url,
                &input.query,
            )
            .await,
        )
    }

    /// Checks permission and every input, sends the waypoints to Valhalla, then measures
    /// (and, when asked, saves) the routed track.
    async fn plan(&self, input: PlanRouteInput) -> Result<AgentPlannedRoute, String> {
        let profile_id = input.profile_id.clone();
        let request = input.into_core();
        let (profile, prepared) = (profile_id.clone(), request.clone());
        let body = self
            .blocking(move |v| plain(v.prepare_plan_route(&profile, &prepared)))
            .await?;
        let client = self.net.client()?;
        let track = plain(
            post_route(
                &client,
                &self.net.valhalla_throttle,
                &self.net.routing_endpoints.valhalla_route_url,
                &body,
            )
            .await,
        )?;
        self.blocking(move |v| plain(v.finish_plan_route(&profile_id, request, &track)))
            .await
    }
}

#[cfg(test)]
#[path = "routes_tests.rs"]
mod tests;
