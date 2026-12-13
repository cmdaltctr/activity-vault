//! FOSSGIS Valhalla `/route` request builder and response parser (design D1, TDR-019).
//!
//! Pure functions only: the HTTP call lives in `src-tauri`. Errors are fixed plain
//! messages that never echo the upstream body, which can hold coordinates.

use serde::Deserialize;
use serde_json::{Value, json};

use super::math::{haversine_m, round6};
use super::model::{
    HillPreference, RoutePointInput, RouteWaypoint, usable_altitude, validate_position,
    validate_route_sport,
};
use crate::{Error, Result};

/// Fewest waypoints a routing request takes.
pub const MIN_ROUTING_WAYPOINTS: usize = 2;

/// Most waypoints a routing request takes (FOSSGIS error 150 above 10, TDR-019).
pub const MAX_ROUTING_WAYPOINTS: usize = 10;

/// Distance between elevation samples requested from Valhalla, in metres.
pub const ELEVATION_INTERVAL_M: f64 = 30.0;

/// A snapped route from the router: decoded points (altitudes interpolated when the
/// router sent elevation) and whether elevation was available.
#[derive(Debug, Clone, PartialEq)]
pub struct RoutedTrack {
    /// Decoded shape points of every leg, in order, without repeated leg joins.
    pub points: Vec<RoutePointInput>,
    /// True when at least 2 points got a usable altitude; else every altitude is `None`.
    pub elevation_available: bool,
}

/// Checks a routing request before any network call: 2 to 10 valid waypoints with no two
/// identical neighbours (compared at 6 decimal places), and a supported route sport.
///
/// # Errors
/// [`Error::InvalidInput`] with a plain message.
pub fn validate_routing_waypoints(waypoints: &[RouteWaypoint], sport: &str) -> Result<()> {
    validate_route_sport(sport)?;
    if !(MIN_ROUTING_WAYPOINTS..=MAX_ROUTING_WAYPOINTS).contains(&waypoints.len()) {
        return Err(Error::InvalidInput(
            "Place between 2 and 10 waypoints to snap a route to paths.".into(),
        ));
    }
    waypoints
        .iter()
        .try_for_each(|w| validate_position(w.lat, w.lon))?;
    let same = |a: &RouteWaypoint, b: &RouteWaypoint| {
        round6(a.lat) == round6(b.lat) && round6(a.lon) == round6(b.lon)
    };
    if waypoints.windows(2).any(|w| same(&w[0], &w[1])) {
        return Err(Error::InvalidInput(
            "Two waypoints in a row are at the same place. Move or remove one.".into(),
        ));
    }
    Ok(())
}

/// The JSON body of a Valhalla `/route` request. First and last waypoints are `break`
/// locations, the others `via`. `cycling` uses `bicycle` costing; every other sport uses
/// `pedestrian` (with `max_hiking_difficulty: 3` for `hiking`).
///
/// # Errors
/// As [`validate_routing_waypoints`].
pub fn build_route_request(
    waypoints: &[RouteWaypoint],
    sport: &str,
    hills: HillPreference,
) -> Result<Value> {
    validate_routing_waypoints(waypoints, sport)?;
    let last = waypoints.len() - 1;
    let locations: Vec<Value> = waypoints
        .iter()
        .enumerate()
        .map(|(i, w)| {
            let kind = if i == 0 || i == last { "break" } else { "via" };
            json!({ "lat": round6(w.lat), "lon": round6(w.lon), "type": kind })
        })
        .collect();
    let use_hills = hills.use_hills();
    let (costing, options) = match sport {
        "cycling" => ("bicycle", json!({ "bicycle": { "use_hills": use_hills } })),
        "hiking" => (
            "pedestrian",
            json!({ "pedestrian": {
                "use_hills": use_hills,
                "walkway_factor": 0.9,
                "max_hiking_difficulty": 3
            } }),
        ),
        _ => (
            "pedestrian",
            json!({ "pedestrian": { "use_hills": use_hills, "walkway_factor": 0.9 } }),
        ),
    };
    Ok(json!({
        "locations": locations,
        "costing": costing,
        "costing_options": options,
        "elevation_interval": ELEVATION_INTERVAL_M,
        "units": "kilometers",
        "directions_type": "none",
    }))
}

/// Decodes a Google encoded polyline with 6 decimal places (Valhalla `polyline6`) into
/// `(lat, lon)` pairs.
///
/// # Errors
/// [`Error::Network`] with a fixed message when the text is not a valid polyline.
pub fn decode_polyline6(encoded: &str) -> Result<Vec<(f64, f64)>> {
    let bytes = encoded.as_bytes();
    let mut index = 0;
    let (mut lat, mut lon) = (0_i64, 0_i64);
    let mut out = Vec::new();
    while index < bytes.len() {
        lat = lat
            .checked_add(next_value(bytes, &mut index)?)
            .ok_or_else(unexpected)?;
        lon = lon
            .checked_add(next_value(bytes, &mut index)?)
            .ok_or_else(unexpected)?;
        out.push((lat as f64 / 1e6, lon as f64 / 1e6));
    }
    Ok(out)
}

fn next_value(bytes: &[u8], index: &mut usize) -> Result<i64> {
    let mut result = 0_i64;
    let mut shift = 0_u32;
    loop {
        let byte = *bytes.get(*index).ok_or_else(unexpected)?;
        *index += 1;
        let chunk = i64::from(
            byte.checked_sub(63)
                .filter(|c| *c < 64)
                .ok_or_else(unexpected)?,
        );
        if shift > 58 {
            return Err(unexpected());
        }
        result |= (chunk & 0x1f) << shift;
        shift += 5;
        if chunk < 0x20 {
            break;
        }
    }
    Ok(if result & 1 == 1 {
        !(result >> 1)
    } else {
        result >> 1
    })
}

#[derive(Deserialize)]
struct Response {
    trip: Trip,
}

#[derive(Deserialize)]
struct Trip {
    legs: Vec<Leg>,
}

#[derive(Deserialize)]
struct Leg {
    shape: String,
    #[serde(default)]
    elevation: Option<Vec<Option<f64>>>,
    #[serde(default)]
    elevation_interval: Option<f64>,
}

/// Parses a successful Valhalla `/route` response: decodes every leg's shape, joins legs
/// without repeating the shared vertex, and interpolates each leg's elevation samples
/// onto its vertices by cumulative distance (see [`interpolate_leg`]).
///
/// # Errors
/// [`Error::Network`] with a fixed message for malformed JSON, a bad shape, or fewer than
/// 2 points.
pub fn parse_route_response(body: &str) -> Result<RoutedTrack> {
    let response: Response = serde_json::from_str(body).map_err(|_| unexpected())?;
    let mut points: Vec<RoutePointInput> = Vec::new();
    for leg in response.trip.legs {
        let vertices = decode_polyline6(&leg.shape)?;
        let interval = leg
            .elevation_interval
            .filter(|v| v.is_finite() && *v > 0.0)
            .unwrap_or(ELEVATION_INTERVAL_M);
        let altitudes = interpolate_leg(&vertices, leg.elevation.as_deref(), interval);
        for (i, (&(lat, lon), altitude_m)) in vertices.iter().zip(altitudes).enumerate() {
            let joins_previous = i == 0
                && points
                    .last()
                    .is_some_and(|p| round6(p.lat) == round6(lat) && round6(p.lon) == round6(lon));
            if joins_previous {
                continue;
            }
            validate_position(lat, lon).map_err(|_| unexpected())?;
            points.push(RoutePointInput {
                lat,
                lon,
                altitude_m,
            });
        }
    }
    if points.len() < 2 {
        return Err(unexpected());
    }
    let elevation_available = points.iter().filter(|p| p.altitude_m.is_some()).count() >= 2;
    if !elevation_available {
        points.iter_mut().for_each(|p| p.altitude_m = None);
    }
    Ok(RoutedTrack {
        points,
        elevation_available,
    })
}

/// A vertex this close (metres) to a sample position takes that sample's value.
const ON_SAMPLE_M: f64 = 1e-6;

/// Altitude for each vertex of one leg. Sample `i` sits at `min(i * interval, leg
/// length)`, and the last sample at the leg end. A vertex that sits on a sample takes
/// that sample's value. Any other vertex takes the linear interpolation of the two
/// samples around it. A value is `None` when a sample it needs is missing, the no-data
/// value `-32768`, or outside `-500..=9000` m, and for every vertex when `interval` is
/// not a positive finite number.
#[must_use]
pub fn interpolate_leg(
    vertices: &[(f64, f64)],
    samples: Option<&[Option<f64>]>,
    interval: f64,
) -> Vec<Option<f64>> {
    let mut cumulative = Vec::with_capacity(vertices.len());
    let mut total = 0.0;
    for (i, &(lat, lon)) in vertices.iter().enumerate() {
        if let Some(&(plat, plon)) = i.checked_sub(1).and_then(|j| vertices.get(j)) {
            total += haversine_m(plat, plon, lat, lon);
        }
        cumulative.push(total);
    }
    let Some(samples) = samples.filter(|s| !s.is_empty()) else {
        return vec![None; vertices.len()];
    };
    if !interval.is_finite() || interval <= 0.0 {
        return vec![None; vertices.len()];
    }
    let last = samples.len() - 1;
    let position = |i: usize| {
        if i == last {
            total
        } else {
            (i as f64 * interval).min(total)
        }
    };
    let value = |i: usize| {
        samples
            .get(i)
            .copied()
            .flatten()
            .and_then(|v| usable_altitude(Some(v)))
    };
    cumulative
        .into_iter()
        .map(|d| {
            // Samples before the last sit every `interval`; the last one closes the leg.
            let below = ((d / interval).floor() as usize).min(last.saturating_sub(1));
            let above = (below + 1).min(last);
            let (start, end) = (position(below), position(above));
            if (d - start).abs() < ON_SAMPLE_M {
                return value(below);
            }
            if (d - end).abs() < ON_SAMPLE_M {
                return value(above);
            }
            let (a, b) = (value(below)?, value(above)?);
            if end <= start {
                return Some(a);
            }
            let t = ((d - start) / (end - start)).clamp(0.0, 1.0);
            Some(a + (b - a) * t)
        })
        .collect()
}

/// A fixed plain message for a Valhalla error body, chosen by its numeric `error_code`
/// only. The body itself is never returned or logged.
#[must_use]
pub fn routing_error(body: &str) -> Error {
    let code = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| v.get("error_code").and_then(Value::as_i64));
    let message = match code {
        Some(150) => "The routing service accepts at most 10 waypoints.",
        Some(154) => {
            "This route is too long for the routing service. Place waypoints closer together."
        }
        Some(170 | 171) => {
            "A waypoint is too far from any path. Move the waypoints onto or near paths."
        }
        Some(442 | 443) => "No path connects these waypoints. Try moving them.",
        _ => "The routing service could not plan this route. Try again later.",
    };
    Error::Network(message.into())
}

fn unexpected() -> Error {
    Error::Network("The routing service returned an unexpected response. Try again later.".into())
}

#[cfg(test)]
#[path = "valhalla_tests.rs"]
mod tests;
