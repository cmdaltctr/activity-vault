//! Data model and validation for profile-scoped saved routes (design D2).
//!
//! `routes.json` sits next to `training-calendar.json` in the profile folder, outside
//! SQLite, so rebuilding `activities.db` never loses a saved route.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

pub use crate::queries::RouteBounds;
use crate::{Error, Result};

/// The `routes.json` format version this app reads and writes.
pub const FORMAT_VERSION: u32 = 1;

/// Most points stored for one route; longer tracks are thinned evenly.
pub const MAX_ROUTE_POINTS: usize = 5_000;

/// Most points an MCP agent receives from `get_route`.
pub const AGENT_MAX_ROUTE_POINTS: usize = 1_000;

/// Maximum trimmed printable ASCII characters in a route name (watch-safe).
pub const MAX_ROUTE_NAME_CHARS: usize = 15;

/// Maximum characters in a route's notes.
pub const MAX_ROUTE_NOTES_CHARS: usize = 512;

/// Most stored builder control points (waypoints) for one route.
pub const MAX_STORED_WAYPOINTS: usize = 200;

/// Supported outdoor route sports (`swimming` is not a course sport).
pub const VALID_ROUTE_SPORTS: [&str; 5] = ["walking", "running", "hiking", "cycling", "generic"];

/// Lowest and highest altitude in metres accepted from GPX files or the router.
pub const ALTITUDE_RANGE_M: std::ops::RangeInclusive<f64> = -500.0..=9_000.0;

/// The whole `routes.json` file for one profile.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RoutesFile {
    /// [`FORMAT_VERSION`] when this app wrote the file.
    pub version: u32,
    /// Saved routes, in creation order.
    pub routes: Vec<SavedRoute>,
}

impl Default for RoutesFile {
    fn default() -> Self {
        Self {
            version: FORMAT_VERSION,
            routes: Vec::new(),
        }
    }
}

/// Where a saved route came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum RouteSource {
    /// Imported by the owner from a `.gpx` file.
    Gpx,
    /// Saved by the owner from a recorded activity.
    Activity,
    /// Built from straight lines between waypoints, or explicit points from an agent.
    Manual,
    /// Snapped to OpenStreetMap paths by the routing service.
    Routed,
}

impl RouteSource {
    /// Whether an MCP agent may change or delete a route from this source. Owner-imported
    /// routes (`gpx`, `activity`) can only be changed in the app.
    #[must_use]
    pub fn agent_may_modify(self) -> bool {
        matches!(self, Self::Manual | Self::Routed)
    }
}

/// How much the router should avoid or seek hills.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum HillPreference {
    /// Avoid hills where possible (`use_hills: 0.0`).
    Flat,
    /// No preference (`use_hills: 0.5`).
    Balanced,
    /// Prefer hills (`use_hills: 1.0`).
    Hilly,
}

impl HillPreference {
    /// The Valhalla `use_hills` costing value.
    #[must_use]
    pub fn use_hills(self) -> f64 {
        match self {
            Self::Flat => 0.0,
            Self::Balanced => 0.5,
            Self::Hilly => 1.0,
        }
    }
}

/// One stored route point (6 decimal degrees, 0.1 m distance and altitude).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RoutePoint {
    /// Latitude in degrees.
    pub lat: f64,
    /// Longitude in degrees.
    pub lon: f64,
    /// Cumulative distance from the start in metres.
    pub distance_m: f64,
    /// Altitude in metres, when known.
    #[serde(default)]
    pub altitude_m: Option<f64>,
}

/// One input point: a position and an optional altitude. Distances are computed.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RoutePointInput {
    /// Latitude in degrees, `-90` to `90`.
    pub lat: f64,
    /// Longitude in degrees, `-180` to `180`.
    pub lon: f64,
    /// Altitude in metres; values outside `-500` to `9000` are dropped.
    #[serde(default)]
    pub altitude_m: Option<f64>,
}

/// A builder control point placed on the map.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RouteWaypoint {
    /// Latitude in degrees, `-90` to `90`.
    pub lat: f64,
    /// Longitude in degrees, `-180` to `180`.
    pub lon: f64,
}

/// One saved route in `routes.json`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SavedRoute {
    /// Unique route ID (UUID text).
    pub id: String,
    /// Trimmed watch-safe name (1 to 15 printable ASCII characters).
    pub name: String,
    /// One of [`VALID_ROUTE_SPORTS`].
    pub sport: String,
    /// Notes, up to 512 characters.
    #[serde(default)]
    pub notes: String,
    /// Where the route came from.
    pub source: RouteSource,
    /// Total distance in metres, measured on the full track before thinning.
    pub distance_m: f64,
    /// Smoothed total ascent in metres, when the track has altitudes.
    pub ascent_m: Option<f64>,
    /// Smoothed total descent in metres, when the track has altitudes.
    pub descent_m: Option<f64>,
    /// Smallest box holding every point.
    pub bounds: RouteBounds,
    /// Builder control points; empty for GPX and activity imports.
    #[serde(default)]
    pub waypoints: Vec<RouteWaypoint>,
    /// The route geometry, at most [`MAX_ROUTE_POINTS`] points.
    pub points: Vec<RoutePoint>,
    /// Last modification time in Unix seconds (UTC).
    #[ts(type = "number")]
    pub updated_at: i64,
}

/// A saved route without its geometry, for the app's route list.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SavedRouteSummary {
    /// Route ID.
    pub id: String,
    /// Route name.
    pub name: String,
    /// Route sport.
    pub sport: String,
    /// Route notes.
    pub notes: String,
    /// Where the route came from.
    pub source: RouteSource,
    /// Total distance in metres.
    pub distance_m: f64,
    /// Smoothed total ascent in metres.
    pub ascent_m: Option<f64>,
    /// Smoothed total descent in metres.
    pub descent_m: Option<f64>,
    /// Number of stored points.
    pub point_count: usize,
    /// Last modification time in Unix seconds (UTC).
    #[ts(type = "number")]
    pub updated_at: i64,
}

impl From<&SavedRoute> for SavedRouteSummary {
    fn from(route: &SavedRoute) -> Self {
        Self {
            id: route.id.clone(),
            name: route.name.clone(),
            sport: route.sport.clone(),
            notes: route.notes.clone(),
            source: route.source,
            distance_m: route.distance_m,
            ascent_m: route.ascent_m,
            descent_m: route.descent_m,
            point_count: route.points.len(),
            updated_at: route.updated_at,
        }
    }
}

/// A saved route summary for an MCP agent: never coordinates or bounds, and `name` and
/// `notes` only at "Stats and routes" (they can name places).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentRouteSummary {
    /// Route ID.
    pub id: String,
    /// Route name; only at "Stats and routes".
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// Route notes; only at "Stats and routes".
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    /// Route sport.
    pub sport: String,
    /// Where the route came from.
    pub source: RouteSource,
    /// Total distance in metres.
    pub distance_m: f64,
    /// Smoothed total ascent in metres.
    pub ascent_m: Option<f64>,
    /// Smoothed total descent in metres.
    pub descent_m: Option<f64>,
    /// Number of stored points.
    pub point_count: usize,
    /// Last modification time in Unix seconds (UTC).
    pub updated_at: i64,
}

impl AgentRouteSummary {
    /// The summary of `route`, with `name` and `notes` only when `with_names` is true.
    #[must_use]
    pub fn new(route: &SavedRoute, with_names: bool) -> Self {
        Self {
            id: route.id.clone(),
            name: with_names.then(|| route.name.clone()),
            notes: with_names.then(|| route.notes.clone()),
            sport: route.sport.clone(),
            source: route.source,
            distance_m: route.distance_m,
            ascent_m: route.ascent_m,
            descent_m: route.descent_m,
            point_count: route.points.len(),
            updated_at: route.updated_at,
        }
    }
}

/// Input for creating a route, or replacing an existing route's metadata and geometry.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SaveRouteInput {
    /// Existing route ID to replace, or `None` to create a new route.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    /// Route name (trimmed, 1 to 15 printable ASCII characters).
    pub name: String,
    /// One of [`VALID_ROUTE_SPORTS`].
    pub sport: String,
    /// Notes, up to 512 characters.
    #[serde(default)]
    pub notes: String,
    /// Where the route came from.
    pub source: RouteSource,
    /// Builder control points (may be empty).
    #[serde(default)]
    pub waypoints: Vec<RouteWaypoint>,
    /// At least 2 points; thinned to [`MAX_ROUTE_POINTS`].
    pub points: Vec<RoutePointInput>,
}

/// Input for renaming a route or changing its sport or notes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UpdateRouteMetadataInput {
    /// Route ID.
    pub id: String,
    /// New name (trimmed, 1 to 15 printable ASCII characters).
    pub name: String,
    /// New sport, one of [`VALID_ROUTE_SPORTS`].
    pub sport: String,
    /// New notes, up to 512 characters.
    #[serde(default)]
    pub notes: String,
}

/// Validates and trims a watch-safe route name (1 to 15 printable ASCII characters).
pub(crate) fn clean_route_name(raw: &str) -> Result<String> {
    crate::calendar::clean_watch_name(raw, "Route")
}

/// Validates that `sport` is one of [`VALID_ROUTE_SPORTS`].
pub(crate) fn validate_route_sport(sport: &str) -> Result<()> {
    check(
        VALID_ROUTE_SPORTS.contains(&sport),
        "Choose a route sport: walking, running, hiking, cycling or generic.",
    )
}

/// Validates route notes: at most [`MAX_ROUTE_NOTES_CHARS`] characters.
pub(crate) fn validate_route_notes(notes: &str) -> Result<()> {
    check(
        notes.chars().count() <= MAX_ROUTE_NOTES_CHARS,
        "Route notes must be at most 512 characters.",
    )
}

/// Validates one WGS84 position: finite, latitude `-90..=90`, longitude `-180..=180`.
pub(crate) fn validate_position(lat: f64, lon: f64) -> Result<()> {
    check(
        (-90.0..=90.0).contains(&lat) && (-180.0..=180.0).contains(&lon),
        "Every route point needs a latitude from -90 to 90 and a longitude from -180 to 180.",
    )
}

/// Validates stored builder control points: valid positions, at most
/// [`MAX_STORED_WAYPOINTS`].
pub(crate) fn validate_stored_waypoints(waypoints: &[RouteWaypoint]) -> Result<()> {
    check(
        waypoints.len() <= MAX_STORED_WAYPOINTS,
        "A route can keep at most 200 waypoints.",
    )?;
    waypoints
        .iter()
        .try_for_each(|w| validate_position(w.lat, w.lon))
}

/// The altitude when it is finite and inside [`ALTITUDE_RANGE_M`], else `None`.
#[must_use]
pub(crate) fn usable_altitude(value: Option<f64>) -> Option<f64> {
    value.filter(|v| ALTITUDE_RANGE_M.contains(v))
}

pub(crate) fn check(ok: bool, message: &str) -> Result<()> {
    if ok {
        Ok(())
    } else {
        Err(Error::InvalidInput(message.into()))
    }
}

#[cfg(test)]
#[path = "model_tests.rs"]
pub(crate) mod tests;
