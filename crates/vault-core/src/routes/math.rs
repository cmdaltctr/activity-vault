//! Route geometry maths: distance, smoothed climb, bounds, thinning and rounding
//! (design D2, D4).

use super::model::{
    MAX_ROUTE_POINTS, RouteBounds, RoutePoint, RoutePointInput, usable_altitude, validate_position,
};
use crate::{Error, Result};

/// Mean Earth radius in metres (IUGG).
pub const EARTH_RADIUS_M: f64 = 6_371_008.8;

/// Altitude change in metres that must build up before it counts as climb or descent.
pub const CLIMB_DEAD_BAND_M: f64 = 3.0;

/// Great-circle distance in metres between two positions in degrees.
#[must_use]
pub fn haversine_m(lat1: f64, lon1: f64, lat2: f64, lon2: f64) -> f64 {
    let (phi1, phi2) = (lat1.to_radians(), lat2.to_radians());
    let d_phi = (lat2 - lat1).to_radians();
    let d_lambda = (lon2 - lon1).to_radians();
    let a = (d_phi / 2.0).sin().powi(2) + phi1.cos() * phi2.cos() * (d_lambda / 2.0).sin().powi(2);
    2.0 * EARTH_RADIUS_M * a.sqrt().min(1.0).asin()
}

/// Smoothed total ascent and descent in metres with a [`CLIMB_DEAD_BAND_M`] dead band:
/// a change counts only once the altitude has moved at least that far from the last
/// counted altitude. `None` when fewer than 2 altitudes are known.
#[must_use]
pub fn ascent_descent(altitudes: impl IntoIterator<Item = Option<f64>>) -> Option<(f64, f64)> {
    let mut known = altitudes.into_iter().flatten();
    let mut reference = known.next()?;
    let (mut ascent, mut descent, mut count) = (0.0, 0.0, 1_usize);
    for altitude in known {
        count += 1;
        let change = altitude - reference;
        if change >= CLIMB_DEAD_BAND_M {
            ascent += change;
            reference = altitude;
        } else if change <= -CLIMB_DEAD_BAND_M {
            descent -= change;
            reference = altitude;
        }
    }
    (count >= 2).then_some((ascent, descent))
}

/// Up to `max` indices into a sequence of `len` items, spread evenly, always keeping the
/// first and the last. Every index when `len <= max`. A `max` below 2 counts as 2.
#[must_use]
pub fn thin_indices(len: usize, max: usize) -> Vec<usize> {
    let max = max.max(2);
    if len <= max {
        return (0..len).collect();
    }
    (0..max).map(|i| i * (len - 1) / (max - 1)).collect()
}

/// `value` rounded to 6 decimal places (about 0.11 m of latitude).
#[must_use]
pub fn round6(value: f64) -> f64 {
    (value * 1e6).round() / 1e6
}

/// `value` rounded to 0.1.
#[must_use]
pub fn round1(value: f64) -> f64 {
    (value * 10.0).round() / 10.0
}

/// The supported route sport for a recorded activity's sport key, by sport family
/// (matches the families in `src/shared/lib/sports.ts`); `generic` for anything else.
#[must_use]
pub fn route_sport_for_activity(sport_key: &str) -> &'static str {
    match sport_key {
        "walking" | "indoor_walking" | "casual_walking" | "speed_walking" => "walking",
        "running" | "trail_running" | "trail" | "treadmill" | "street" | "indoor_running" => {
            "running"
        }
        "hiking" | "mountaineering" => "hiking",
        "cycling" | "indoor_cycling" | "road" | "road_biking" | "mountain" | "mountain_biking"
        | "gravel_cycling" | "cyclocross" | "spin" | "e_biking" | "e_bike_mountain" => "cycling",
        _ => "generic",
    }
}

/// Default moving speed in metres per second for a route sport (design D4).
#[must_use]
pub fn default_speed_mps(sport: &str) -> f64 {
    match sport {
        "walking" => 1.35,
        "running" => 2.80,
        "hiking" => 1.10,
        "cycling" => 5.55,
        _ => 1.50,
    }
}

/// Estimated moving time in whole seconds for `distance_m` at the sport's default speed.
#[must_use]
pub fn estimated_time_s(distance_m: f64, sport: &str) -> u32 {
    // `as` saturates: negative or NaN gives 0, huge values give u32::MAX.
    (distance_m / default_speed_mps(sport)).round() as u32
}

/// A validated, measured and thinned route geometry.
#[derive(Debug, Clone, PartialEq)]
pub struct Geometry {
    /// At most [`MAX_ROUTE_POINTS`] rounded points.
    pub points: Vec<RoutePoint>,
    /// Total distance in metres over every input point.
    pub distance_m: f64,
    /// Smoothed ascent over every input point.
    pub ascent_m: Option<f64>,
    /// Smoothed descent over every input point.
    pub descent_m: Option<f64>,
    /// Bounds of every input point.
    pub bounds: RouteBounds,
}

/// Validates `input` (at least 2 valid positions) and measures it: cumulative distance,
/// smoothed climb and bounds come from every point; the stored points are then thinned to
/// [`MAX_ROUTE_POINTS`] and rounded (6 decimal degrees, 0.1 m).
///
/// # Errors
/// [`Error::InvalidInput`] for fewer than 2 points or a position out of range.
pub fn build_geometry(input: &[RoutePointInput]) -> Result<Geometry> {
    if input.len() < 2 {
        return Err(Error::InvalidInput(
            "A route needs at least 2 points.".into(),
        ));
    }
    input
        .iter()
        .try_for_each(|p| validate_position(p.lat, p.lon))?;

    let mut distances = Vec::with_capacity(input.len());
    let mut total = 0.0;
    for (i, point) in input.iter().enumerate() {
        if let Some(prev) = i.checked_sub(1).and_then(|j| input.get(j)) {
            total += haversine_m(prev.lat, prev.lon, point.lat, point.lon);
        }
        distances.push(total);
    }
    let climb = ascent_descent(input.iter().map(|p| usable_altitude(p.altitude_m)));

    let points = thin_indices(input.len(), MAX_ROUTE_POINTS)
        .into_iter()
        .filter_map(|i| Some((input.get(i)?, *distances.get(i)?)))
        .map(|(p, distance)| RoutePoint {
            lat: round6(p.lat),
            lon: round6(p.lon),
            distance_m: round1(distance),
            altitude_m: usable_altitude(p.altitude_m).map(round1),
        })
        .collect();

    Ok(Geometry {
        points,
        distance_m: round1(total),
        ascent_m: climb.map(|(up, _)| round1(up)),
        descent_m: climb.map(|(_, down)| round1(down)),
        bounds: bounds_of(input),
    })
}

/// The smallest box holding every point, rounded to 6 decimal places. `input` must not be
/// empty; an empty slice gives an inverted infinite box.
fn bounds_of(input: &[RoutePointInput]) -> RouteBounds {
    let mut bounds = RouteBounds {
        min_lat: f64::INFINITY,
        max_lat: f64::NEG_INFINITY,
        min_lon: f64::INFINITY,
        max_lon: f64::NEG_INFINITY,
    };
    for p in input {
        bounds.min_lat = bounds.min_lat.min(p.lat);
        bounds.max_lat = bounds.max_lat.max(p.lat);
        bounds.min_lon = bounds.min_lon.min(p.lon);
        bounds.max_lon = bounds.max_lon.max(p.lon);
    }
    RouteBounds {
        min_lat: round6(bounds.min_lat),
        max_lat: round6(bounds.max_lat),
        min_lon: round6(bounds.min_lon),
        max_lon: round6(bounds.max_lon),
    }
}

/// `points` thinned evenly to at most `max`, keeping the first and last.
#[must_use]
pub fn thin_points(points: &[RoutePoint], max: usize) -> Vec<RoutePoint> {
    thin_indices(points.len(), max)
        .into_iter()
        .filter_map(|i| points.get(i).copied())
        .collect()
}

#[cfg(test)]
#[path = "math_tests.rs"]
mod tests;
