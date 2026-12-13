//! Profile-scoped saved routes in `profiles/<uuid>/routes.json` (saved-routes design
//! D1–D4).
//!
//! Routes come from GPX files, recorded activities, straight lines between waypoints,
//! or OpenStreetMap paths snapped by FOSSGIS Valhalla. The file sits outside SQLite, so a
//! database rebuild from `archive/` never loses a route. Every change runs under
//! `routes.lock` and is written atomically (shared [`crate::storage`] helpers).
//!
//! Lock order: `routes.lock` is never held together with `training-calendar.lock`.
//! [`delete_route`] checks the route under the routes lock, unlinks calendar entries under
//! the calendar lock, then removes the route under the routes lock again.

mod gpx;
mod math;
mod model;
mod store;
pub mod valhalla;

use rusqlite::Connection;
use serde::Serialize;
use ts_rs::TS;
use uuid::Uuid;

pub use gpx::{FALLBACK_ROUTE_NAME, MAX_GPX_BYTES, ParsedGpx, parse_gpx, sanitise_route_name};
pub use math::{
    Geometry, ascent_descent, build_geometry, default_speed_mps, estimated_time_s, haversine_m,
    route_sport_for_activity, thin_points,
};
pub use model::{
    AGENT_MAX_ROUTE_POINTS, AgentRouteSummary, FORMAT_VERSION, HillPreference,
    MAX_ROUTE_NAME_CHARS, MAX_ROUTE_NOTES_CHARS, MAX_ROUTE_POINTS, RouteBounds, RoutePoint,
    RoutePointInput, RouteSource, RouteWaypoint, RoutesFile, SaveRouteInput, SavedRoute,
    SavedRouteSummary, UpdateRouteMetadataInput, VALID_ROUTE_SPORTS,
};
pub use valhalla::RoutedTrack;

pub(crate) use model::{
    clean_route_name, validate_position, validate_route_notes, validate_route_sport,
};

use crate::paths::VaultPaths;
use crate::queries::{SeriesOptions, get_activity, get_series};
use crate::{Error, Result};

/// A snapped route ready to preview before saving.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PlannedRoute {
    /// Thinned, rounded points with cumulative distance and altitude.
    pub points: Vec<RoutePoint>,
    /// Total distance in metres.
    pub distance_m: f64,
    /// Smoothed ascent in metres, when elevation was available.
    pub ascent_m: Option<f64>,
    /// Smoothed descent in metres, when elevation was available.
    pub descent_m: Option<f64>,
    /// Smallest box holding every point.
    pub bounds: RouteBounds,
    /// Moving time at the sport's default speed, in seconds.
    pub estimated_time_s: u32,
    /// Whether the router sent usable elevation.
    pub elevation_available: bool,
}

/// Loads every saved route of a profile. A missing file gives an empty list.
///
/// # Errors
/// [`Error::Json`] when `routes.json` is corrupt; [`Error::InvalidInput`] for an
/// unsupported format version; [`Error::Io`] when it cannot be read.
pub fn load_routes(paths: &VaultPaths, profile_id: Uuid) -> Result<RoutesFile> {
    store::load(&paths.routes_file(profile_id))
}

/// Summaries of a profile's saved routes (no geometry), in creation order.
///
/// # Errors
/// As [`load_routes`].
pub fn list_route_summaries(
    paths: &VaultPaths,
    profile_id: Uuid,
) -> Result<Vec<SavedRouteSummary>> {
    Ok(load_routes(paths, profile_id)?
        .routes
        .iter()
        .map(SavedRouteSummary::from)
        .collect())
}

/// One saved route with its geometry.
///
/// # Errors
/// [`Error::NotFound`] for an unknown ID; else as [`load_routes`].
pub fn get_route(paths: &VaultPaths, profile_id: Uuid, route_id: &str) -> Result<SavedRoute> {
    load_routes(paths, profile_id)?
        .routes
        .into_iter()
        .find(|r| r.id == route_id)
        .ok_or_else(route_not_found)
}

/// Whether `route_id` exists, read without taking `routes.lock` (the file is replaced by
/// atomic rename, so the read is consistent). Used inside the calendar lock (design D2).
pub(crate) fn route_exists(paths: &VaultPaths, profile_id: Uuid, route_id: &str) -> Result<bool> {
    Ok(load_routes(paths, profile_id)?
        .routes
        .iter()
        .any(|r| r.id == route_id))
}

/// A validated route without its ID or timestamp.
struct Prepared {
    name: String,
    sport: String,
    notes: String,
    source: RouteSource,
    waypoints: Vec<RouteWaypoint>,
    geometry: Geometry,
}

fn prepare(input: SaveRouteInput) -> Result<Prepared> {
    let name = model::clean_route_name(&input.name)?;
    model::validate_route_sport(&input.sport)?;
    model::validate_route_notes(&input.notes)?;
    model::validate_stored_waypoints(&input.waypoints)?;
    let geometry = build_geometry(&input.points)?;
    Ok(Prepared {
        name,
        sport: input.sport,
        notes: input.notes,
        source: input.source,
        waypoints: input.waypoints,
        geometry,
    })
}

fn apply(route: &mut SavedRoute, prepared: Prepared, now_unix_s: i64) {
    route.name = prepared.name;
    route.sport = prepared.sport;
    route.notes = prepared.notes;
    route.source = prepared.source;
    route.waypoints = prepared.waypoints;
    set_geometry(route, prepared.geometry);
    route.updated_at = now_unix_s;
}

/// Replaces a route's points, distance, climb and bounds with `geometry`.
pub(crate) fn set_geometry(route: &mut SavedRoute, geometry: Geometry) {
    route.points = geometry.points;
    route.distance_m = geometry.distance_m;
    route.ascent_m = geometry.ascent_m;
    route.descent_m = geometry.descent_m;
    route.bounds = geometry.bounds;
}

/// Creates a route (`input.id` is `None`) or replaces an existing route's metadata and
/// geometry. Points are validated, measured on the full track, then thinned to
/// [`MAX_ROUTE_POINTS`] and rounded.
///
/// # Errors
/// [`Error::InvalidInput`] when the name, sport, notes, waypoints or points fail
/// validation (nothing is written); [`Error::NotFound`] when `input.id` is unknown;
/// [`Error::Json`] or [`Error::Io`] when reading or saving fails.
pub fn save_route(
    paths: &VaultPaths,
    profile_id: Uuid,
    input: SaveRouteInput,
    now_unix_s: i64,
) -> Result<SavedRoute> {
    let id = input.id.clone();
    let prepared = prepare(input)?;
    match id {
        Some(id) => modify_route(paths, profile_id, &id, now_unix_s, |route| {
            apply(route, prepared, now_unix_s);
            Ok(())
        }),
        None => insert_route(paths, profile_id, prepared, now_unix_s),
    }
}

fn insert_route(
    paths: &VaultPaths,
    profile_id: Uuid,
    prepared: Prepared,
    now_unix_s: i64,
) -> Result<SavedRoute> {
    let path = paths.routes_file(profile_id);
    store::with_lock(&path, || {
        let mut file = store::load(&path)?;
        let mut route = SavedRoute {
            id: Uuid::new_v4().hyphenated().to_string(),
            name: String::new(),
            sport: String::new(),
            notes: String::new(),
            source: prepared.source,
            distance_m: 0.0,
            ascent_m: None,
            descent_m: None,
            bounds: prepared.geometry.bounds,
            waypoints: Vec::new(),
            points: Vec::new(),
            updated_at: now_unix_s,
        };
        apply(&mut route, prepared, now_unix_s);
        file.routes.push(route.clone());
        store::save(&path, &file)?;
        Ok(route)
    })
}

/// Runs `change` on route `route_id` under `routes.lock`, stamps `updated_at` and saves.
/// When `change` fails nothing is written.
///
/// # Errors
/// [`Error::NotFound`] for an unknown ID; any error from `change`; [`Error::Json`] or
/// [`Error::Io`] when reading or saving fails.
pub(crate) fn modify_route(
    paths: &VaultPaths,
    profile_id: Uuid,
    route_id: &str,
    now_unix_s: i64,
    change: impl FnOnce(&mut SavedRoute) -> Result<()>,
) -> Result<SavedRoute> {
    let path = paths.routes_file(profile_id);
    store::with_lock(&path, || {
        let mut file = store::load(&path)?;
        let route = file
            .routes
            .iter_mut()
            .find(|r| r.id == route_id)
            .ok_or_else(route_not_found)?;
        change(route)?;
        route.updated_at = now_unix_s;
        let saved = route.clone();
        store::save(&path, &file)?;
        Ok(saved)
    })
}

/// Renames a route or changes its sport or notes; the geometry stays as it is.
///
/// # Errors
/// [`Error::InvalidInput`] when the name, sport or notes fail validation;
/// [`Error::NotFound`] for an unknown ID; [`Error::Json`] or [`Error::Io`] when reading or
/// saving fails.
pub fn update_route_metadata(
    paths: &VaultPaths,
    profile_id: Uuid,
    input: UpdateRouteMetadataInput,
    now_unix_s: i64,
) -> Result<SavedRoute> {
    let name = model::clean_route_name(&input.name)?;
    model::validate_route_sport(&input.sport)?;
    model::validate_route_notes(&input.notes)?;
    modify_route(paths, profile_id, &input.id, now_unix_s, |route| {
        route.name = name;
        route.sport = input.sport;
        route.notes = input.notes;
        Ok(())
    })
}

/// Clears `routeId` on every calendar entry that links a route, then deletes the route.
/// Returns how many calendar entries were unlinked; the entries stay scheduled.
///
/// # Errors
/// [`Error::NotFound`] for an unknown ID; [`Error::Json`] or [`Error::Io`] when reading
/// or saving either file fails. When the calendar cannot be unlinked, nothing has
/// changed, so the delete can simply be tried again.
pub fn delete_route(paths: &VaultPaths, profile_id: Uuid, route_id: &str) -> Result<usize> {
    remove_route(paths, profile_id, route_id, |_| Ok(()))
}

/// [`delete_route`] with a `guard` run on the route under `routes.lock`, before the
/// calendar is touched and again just before removal.
///
/// The calendar is unlinked first, so a failed unlink leaves the route and every link as
/// they were. A crash after the unlink leaves the route with no links; a link made to it
/// in between is left dangling once it is gone, which readers treat as no route. The two
/// locks are taken one after the other, never together.
pub(crate) fn remove_route(
    paths: &VaultPaths,
    profile_id: Uuid,
    route_id: &str,
    guard: impl Fn(&SavedRoute) -> Result<()>,
) -> Result<usize> {
    let path = paths.routes_file(profile_id);
    let guarded_index = |file: &RoutesFile| -> Result<usize> {
        let index = file
            .routes
            .iter()
            .position(|r| r.id == route_id)
            .ok_or_else(route_not_found)?;
        if let Some(route) = file.routes.get(index) {
            guard(route)?;
        }
        Ok(index)
    };
    // An unknown or refused route never touches the calendar.
    store::with_lock(&path, || guarded_index(&store::load(&path)?).map(drop))?;
    let unlinked =
        crate::calendar::unlink_route(&paths.training_calendar_file(profile_id), route_id)?;
    store::with_lock(&path, || {
        let mut file = store::load(&path)?;
        let index = guarded_index(&file)?;
        file.routes.remove(index);
        store::save(&path, &file)
    })?;
    Ok(unlinked)
}

/// Imports a GPX file's track (or route) as a new `gpx` route named from the file.
///
/// # Errors
/// As [`parse_gpx`] and [`save_route`].
pub fn import_gpx_route(
    paths: &VaultPaths,
    profile_id: Uuid,
    bytes: &[u8],
    file_stem: Option<&str>,
    now_unix_s: i64,
) -> Result<SavedRoute> {
    let parsed = parse_gpx(bytes, file_stem)?;
    let input = SaveRouteInput {
        id: None,
        name: parsed.name,
        sport: parsed.sport.to_owned(),
        notes: String::new(),
        source: RouteSource::Gpx,
        waypoints: Vec::new(),
        points: parsed.points,
    };
    save_route(paths, profile_id, input, now_unix_s)
}

/// Saves a recorded activity's GPS track as a new `activity` route named `name`. The
/// sport maps through its family (else `generic`). Reads `conn` only: the archive and
/// database stay unchanged.
///
/// # Errors
/// [`Error::NotFound`] for an unknown activity; [`Error::InvalidInput`] when the activity
/// has fewer than 2 GPS positions or the name is invalid; else as [`save_route`].
pub fn save_activity_route(
    paths: &VaultPaths,
    conn: &Connection,
    profile_id: Uuid,
    activity_id: i64,
    name: &str,
    now_unix_s: i64,
) -> Result<SavedRoute> {
    let detail = get_activity(conn, activity_id)?;
    let options = SeriesOptions {
        max_points: None,
        include_positions: true,
    };
    let series = get_series(conn, activity_id, options)?;
    let (lats, lons) = (
        series.lat.unwrap_or_default(),
        series.lon.unwrap_or_default(),
    );
    let points: Vec<RoutePointInput> = lats
        .iter()
        .zip(&lons)
        .zip(
            series
                .altitude
                .iter()
                .copied()
                .chain(std::iter::repeat(None)),
        )
        .filter_map(|((lat, lon), altitude_m)| {
            Some(RoutePointInput {
                lat: (*lat)?,
                lon: (*lon)?,
                altitude_m,
            })
        })
        .collect();
    if points.len() < 2 {
        return Err(Error::InvalidInput(
            "This activity has no GPS track to save as a route.".into(),
        ));
    }
    let input = SaveRouteInput {
        id: None,
        name: name.to_owned(),
        sport: route_sport_for_activity(&detail.sport).to_owned(),
        notes: String::new(),
        source: RouteSource::Activity,
        waypoints: Vec::new(),
        points,
    };
    save_route(paths, profile_id, input, now_unix_s)
}

/// Measures a snapped route for preview: thinned points, distance, climb, bounds and
/// estimated time at the sport's default speed. Nothing is saved.
///
/// # Errors
/// [`Error::InvalidInput`] for an unsupported sport or an invalid track.
pub fn plan_preview(track: &RoutedTrack, sport: &str) -> Result<PlannedRoute> {
    model::validate_route_sport(sport)?;
    let geometry = build_geometry(&track.points)?;
    Ok(PlannedRoute {
        estimated_time_s: estimated_time_s(geometry.distance_m, sport),
        elevation_available: track.elevation_available && geometry.ascent_m.is_some(),
        points: geometry.points,
        distance_m: geometry.distance_m,
        ascent_m: geometry.ascent_m,
        descent_m: geometry.descent_m,
        bounds: geometry.bounds,
    })
}

fn route_not_found() -> Error {
    Error::NotFound("This saved route does not exist. It may have been deleted.".into())
}

#[cfg(test)]
#[path = "mod_tests.rs"]
mod tests;
