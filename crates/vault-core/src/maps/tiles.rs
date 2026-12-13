//! Bounding-box tile enumeration (`z0..=z14`), padded route bbox calculation and pack
//! size estimation with the 250 MB cap (task 2.2, ADR-013).

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{Error, Result};

/// Highest zoom level included in offline map packs.
pub const MAX_ZOOM: u8 = 14;
/// Low-zoom overview levels included with a 1-tile margin for smooth zooming out.
pub const OVERVIEW_MAX_ZOOM: u8 = 5;
/// Hard size cap per offline map pack (250 MB).
pub const MAX_PACK_BYTES: u64 = 250 * 1024 * 1024;
/// Average vector tile size used for pre-download estimates (25 KB).
pub const ESTIMATED_BYTES_PER_TILE: u64 = 25_600;
/// Fixed overhead for MBTiles SQLite pages and metadata (1 MB).
pub const ESTIMATED_OVERHEAD_BYTES: u64 = 1024 * 1024;
/// Default padding around an activity route when downloading its area (5 km).
pub const DEFAULT_ROUTE_PADDING_KM: f64 = 5.0;
/// Maximum latitude representable in Web Mercator (EPSG:3857).
pub const MAX_MERCATOR_LAT: f64 = 85.051_128_78;

const KM_PER_DEG_LAT: f64 = 111.32;

/// Geographic bounding box in WGS84 degrees.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Bbox {
    pub min_lon: f64,
    pub min_lat: f64,
    pub max_lon: f64,
    pub max_lat: f64,
}

impl Bbox {
    /// Validates that coordinates are finite, within WGS84 bounds and ordered.
    ///
    /// # Errors
    /// [`Error::InvalidInput`] if any coordinate is non-finite, out of range or inverted.
    pub fn validate(&self) -> Result<()> {
        let vals = [self.min_lon, self.min_lat, self.max_lon, self.max_lat];
        if vals.iter().any(|v| !v.is_finite()) {
            return Err(Error::InvalidInput(
                "Map area coordinates must be valid numbers.".into(),
            ));
        }
        if self.min_lon < -180.0
            || self.max_lon > 180.0
            || self.min_lat < -90.0
            || self.max_lat > 90.0
        {
            return Err(Error::InvalidInput(
                "Map area coordinates are out of range.".into(),
            ));
        }
        if self.min_lon > self.max_lon || self.min_lat > self.max_lat {
            return Err(Error::InvalidInput(
                "Map area minimum bounds must not exceed maximum bounds.".into(),
            ));
        }
        Ok(())
    }

    /// Approximate width and height in kilometres and area in square kilometres.
    #[must_use]
    pub fn area_km2(&self) -> f64 {
        let mid_lat = f64::midpoint(self.min_lat, self.max_lat);
        let lat_km = (self.max_lat - self.min_lat).abs() * KM_PER_DEG_LAT;
        let cos_lat = mid_lat.to_radians().cos().max(0.0);
        let lon_km = (self.max_lon - self.min_lon).abs() * KM_PER_DEG_LAT * cos_lat;
        lat_km * lon_km
    }

    /// True when `point` `(lon, lat)` falls within this bounding box (inclusive).
    #[must_use]
    pub fn contains_point(&self, lon: f64, lat: f64) -> bool {
        lon >= self.min_lon && lon <= self.max_lon && lat >= self.min_lat && lat <= self.max_lat
    }

    /// True when this bounding box completely covers `inner`.
    #[must_use]
    pub fn covers(&self, inner: &Self) -> bool {
        self.min_lon <= inner.min_lon
            && self.max_lon >= inner.max_lon
            && self.min_lat <= inner.min_lat
            && self.max_lat >= inner.max_lat
    }
}

/// XYZ slippy-map tile coordinate.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct TileCoord {
    pub z: u8,
    pub x: u32,
    pub y: u32,
}

impl TileCoord {
    /// Converts XYZ `y` (top-down) to TMS `y` (bottom-up), as stored in MBTiles.
    #[must_use]
    pub const fn tms_y(self) -> u32 {
        let max = (1_u32 << self.z) - 1;
        max - self.y
    }
}

/// Inclusive tile index range at a single zoom level.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TileRange {
    pub z: u8,
    pub x_min: u32,
    pub x_max: u32,
    pub y_min: u32,
    pub y_max: u32,
}

impl TileRange {
    /// Number of tiles covered by this range.
    #[must_use]
    pub fn count(self) -> u64 {
        let width = u64::from(self.x_max - self.x_min) + 1;
        let height = u64::from(self.y_max - self.y_min) + 1;
        width.saturating_mul(height)
    }
}

/// Pre-download estimate for a bounding box.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PackEstimate {
    #[ts(type = "number")]
    pub tile_count: u64,
    #[ts(type = "number")]
    pub estimated_bytes: u64,
    pub exceeds_cap: bool,
    pub area_km2: f64,
}

/// Converts WGS84 `(lon, lat)` to an XYZ tile coordinate at zoom `z` (0..=22).
#[must_use]
pub fn lon_lat_to_tile(lon: f64, lat: f64, z: u8) -> TileCoord {
    let n = f64::from(1_u32 << z);
    let max_idx = (1_u32 << z) - 1;
    let clamped_lon = lon.clamp(-180.0, 180.0);
    let clamped_lat = lat.clamp(-MAX_MERCATOR_LAT, MAX_MERCATOR_LAT);
    let x_f = ((clamped_lon + 180.0) / 360.0 * n).floor();
    let lat_rad = clamped_lat.to_radians();
    let merc = (lat_rad.tan() + (1.0 / lat_rad.cos())).ln();
    let y_f = ((1.0 - merc / std::f64::consts::PI) / 2.0 * n).floor();
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)] // clamped to 0..=max_idx
    let x = (x_f.clamp(0.0, f64::from(max_idx))) as u32;
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)] // clamped to 0..=max_idx
    let y = (y_f.clamp(0.0, f64::from(max_idx))) as u32;
    TileCoord { z, x, y }
}

/// Computes the XYZ tile ranges for `bbox` across zooms `0..=max_zoom`.
///
/// Overview zooms `0..=OVERVIEW_MAX_ZOOM` include a 1-tile margin so zooming out stays
/// continuous offline; higher zooms cover the exact bounding box.
///
/// # Errors
/// [`Error::InvalidInput`] if `bbox` is invalid or `max_zoom > MAX_ZOOM`.
pub fn tile_ranges_for_bbox(bbox: &Bbox, max_zoom: u8) -> Result<Vec<TileRange>> {
    bbox.validate()?;
    if max_zoom > MAX_ZOOM {
        return Err(Error::InvalidInput(format!(
            "Zoom level {max_zoom} exceeds the maximum supported zoom ({MAX_ZOOM})."
        )));
    }
    let mut ranges = Vec::with_capacity(usize::from(max_zoom) + 1);
    for z in 0..=max_zoom {
        let nw = lon_lat_to_tile(bbox.min_lon, bbox.max_lat, z);
        let se = lon_lat_to_tile(bbox.max_lon, bbox.min_lat, z);
        let max_idx = (1_u32 << z) - 1;
        let pad = u32::from(z <= OVERVIEW_MAX_ZOOM);
        ranges.push(TileRange {
            z,
            x_min: nw.x.saturating_sub(pad),
            x_max: (se.x + pad).min(max_idx),
            y_min: nw.y.saturating_sub(pad),
            y_max: (se.y + pad).min(max_idx),
        });
    }
    Ok(ranges)
}

/// Enumerates every tile coordinate for `bbox` up to `max_zoom`, refusing packs over the
/// 250 MB estimate cap before allocating a giant vector.
///
/// # Errors
/// [`Error::InvalidInput`] if `bbox` is invalid, `max_zoom > MAX_ZOOM`, or the area
/// exceeds the 250 MB cap.
pub fn enumerate_tiles(bbox: &Bbox, max_zoom: u8) -> Result<Vec<TileCoord>> {
    let estimate = estimate_pack(bbox, max_zoom)?;
    if estimate.exceeds_cap {
        return Err(cap_exceeded_error(estimate.estimated_bytes));
    }
    let ranges = tile_ranges_for_bbox(bbox, max_zoom)?;
    let mut tiles = Vec::with_capacity(usize::try_from(estimate.tile_count).unwrap_or(0));
    for r in ranges {
        for x in r.x_min..=r.x_max {
            for y in r.y_min..=r.y_max {
                tiles.push(TileCoord { z: r.z, x, y });
            }
        }
    }
    Ok(tiles)
}

/// Estimates tile count, download size and whether the pack exceeds [`MAX_PACK_BYTES`].
///
/// # Errors
/// [`Error::InvalidInput`] if `bbox` is invalid or `max_zoom > MAX_ZOOM`.
pub fn estimate_pack(bbox: &Bbox, max_zoom: u8) -> Result<PackEstimate> {
    let ranges = tile_ranges_for_bbox(bbox, max_zoom)?;
    let tile_count: u64 = ranges
        .iter()
        .fold(0_u64, |acc, r| acc.saturating_add(r.count()));
    let estimated_bytes = tile_count
        .saturating_mul(ESTIMATED_BYTES_PER_TILE)
        .saturating_add(ESTIMATED_OVERHEAD_BYTES);
    Ok(PackEstimate {
        tile_count,
        estimated_bytes,
        exceeds_cap: estimated_bytes > MAX_PACK_BYTES,
        area_km2: bbox.area_km2(),
    })
}

/// Checks that a pack size in bytes does not exceed [`MAX_PACK_BYTES`] (250 MB).
///
/// # Errors
/// [`Error::InvalidInput`] with a plain-English message when `bytes > MAX_PACK_BYTES`.
pub fn ensure_within_pack_cap(bytes: u64) -> Result<()> {
    if bytes > MAX_PACK_BYTES {
        return Err(cap_exceeded_error(bytes));
    }
    Ok(())
}

/// Builds a square bounding box centred on `(lon, lat)` with side length `width_km`.
///
/// # Errors
/// [`Error::InvalidInput`] when coordinates or `width_km` are invalid.
pub fn square_bbox_around(lon: f64, lat: f64, width_km: f64) -> Result<Bbox> {
    if !lon.is_finite() || !lat.is_finite() || !width_km.is_finite() || width_km <= 0.0 {
        return Err(Error::InvalidInput(
            "Map area centre and size must be valid positive numbers.".into(),
        ));
    }
    if !(-180.0..=180.0).contains(&lon) || !(-90.0..=90.0).contains(&lat) {
        return Err(Error::InvalidInput(
            "Map area coordinates are out of range.".into(),
        ));
    }
    pad_bbox_by_km(
        Bbox {
            min_lon: lon,
            min_lat: lat,
            max_lon: lon,
            max_lat: lat,
        },
        width_km / 2.0,
    )
}

/// Computes a padded bounding box around a sequence of `(lon, lat)` route coordinates.
///
/// # Errors
/// [`Error::InvalidInput`] if `points` is empty, contains invalid coordinates, or
/// `padding_km` is negative or non-finite.
pub fn padded_route_bbox(points: &[(f64, f64)], padding_km: f64) -> Result<Bbox> {
    if points.is_empty() {
        return Err(Error::InvalidInput(
            "This activity has no GPS points to build a map area.".into(),
        ));
    }
    if !padding_km.is_finite() || padding_km < 0.0 {
        return Err(Error::InvalidInput(
            "Map area padding must be zero or positive.".into(),
        ));
    }
    let mut min_lon = f64::INFINITY;
    let mut min_lat = f64::INFINITY;
    let mut max_lon = f64::NEG_INFINITY;
    let mut max_lat = f64::NEG_INFINITY;
    for &(lon, lat) in points {
        if !lon.is_finite() || !lat.is_finite() {
            return Err(Error::InvalidInput(
                "Route contains invalid GPS coordinates.".into(),
            ));
        }
        min_lon = min_lon.min(lon);
        min_lat = min_lat.min(lat);
        max_lon = max_lon.max(lon);
        max_lat = max_lat.max(lat);
    }
    let raw = Bbox {
        min_lon,
        min_lat,
        max_lon,
        max_lat,
    };
    raw.validate()?;
    pad_bbox_by_km(raw, padding_km)
}

fn pad_bbox_by_km(bbox: Bbox, padding_km: f64) -> Result<Bbox> {
    let mid_lat = f64::midpoint(bbox.min_lat, bbox.max_lat);
    let d_lat = padding_km / KM_PER_DEG_LAT;
    let cos_lat = mid_lat.to_radians().cos().max(0.05);
    let d_lon = padding_km / (KM_PER_DEG_LAT * cos_lat);
    let padded = Bbox {
        min_lon: (bbox.min_lon - d_lon).clamp(-180.0, 180.0),
        min_lat: (bbox.min_lat - d_lat).clamp(-MAX_MERCATOR_LAT, MAX_MERCATOR_LAT),
        max_lon: (bbox.max_lon + d_lon).clamp(-180.0, 180.0),
        max_lat: (bbox.max_lat + d_lat).clamp(-MAX_MERCATOR_LAT, MAX_MERCATOR_LAT),
    };
    padded.validate()?;
    Ok(padded)
}

fn cap_exceeded_error(bytes: u64) -> Error {
    let mb = (bytes as f64) / (1024.0 * 1024.0);
    let cap_mb = MAX_PACK_BYTES / (1024 * 1024);
    Error::InvalidInput(format!(
        "This map area is about {mb:.0} MB, which exceeds the {cap_mb} MB limit per pack. Choose a smaller city or region."
    ))
}

#[cfg(test)]
#[path = "tiles_tests.rs"]
mod tests;
