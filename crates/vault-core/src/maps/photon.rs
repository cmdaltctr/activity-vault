//! Photon geocoder GeoJSON response parser with 15 km default bounding-box fallback
//! (task 2.4, ADR-013), and the public place matches MCP `search_places` returns.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::tiles::{Bbox, MAX_ZOOM, PackEstimate, estimate_pack, square_bbox_around};
use crate::routes::RouteBounds;
use crate::{Error, Result};

/// Default square bounding box width (in km) when Photon returns a point without an extent.
pub const DEFAULT_PLACE_BOX_KM: f64 = 15.0;

/// Most public place matches returned to an MCP agent.
pub const MAX_PLACE_MATCHES: usize = 6;

/// One public OpenStreetMap place for MCP `search_places` (saved-routes design D6).
///
/// `lat` and `lon` are Photon's own point. `bounds` is Photon's real `extent` only, never
/// the 15 km offline-map fallback box.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaceMatch {
    pub name: String,
    pub region: Option<String>,
    pub country: Option<String>,
    pub lat: f64,
    pub lon: f64,
    pub bounds: Option<RouteBounds>,
}

/// One place match returned to the UI before downloading.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PlaceResult {
    pub name: String,
    pub region: Option<String>,
    pub country: Option<String>,
    pub bbox: Bbox,
    pub estimate: PackEstimate,
}

#[derive(Debug, Deserialize)]
struct PhotonResponse {
    #[serde(default)]
    features: Vec<PhotonFeature>,
}

#[derive(Debug, Deserialize)]
struct PhotonFeature {
    geometry: Option<PhotonGeometry>,
    #[serde(default)]
    properties: PhotonProperties,
}

#[derive(Debug, Deserialize)]
struct PhotonGeometry {
    #[serde(default)]
    coordinates: Vec<f64>,
}

#[derive(Debug, Default, Deserialize)]
struct PhotonProperties {
    name: Option<String>,
    city: Option<String>,
    county: Option<String>,
    state: Option<String>,
    country: Option<String>,
    extent: Option<Vec<f64>>,
}

/// Parses a Photon GeoJSON `FeatureCollection` into display-ready place results with
/// pre-computed tile and download size estimates.
///
/// # Errors
/// [`Error::Network`] if the JSON response cannot be parsed.
pub fn parse_photon_response(json: &str) -> Result<Vec<PlaceResult>> {
    Ok(parse_features(json)?
        .iter()
        .filter_map(convert_feature)
        .collect())
}

/// Parses a Photon GeoJSON `FeatureCollection` into at most [`MAX_PLACE_MATCHES`] public
/// place matches. Features without a valid point are skipped.
///
/// # Errors
/// [`Error::Network`] if the JSON response cannot be parsed.
pub fn parse_photon_places(json: &str) -> Result<Vec<PlaceMatch>> {
    Ok(parse_features(json)?
        .iter()
        .filter_map(place_match)
        .take(MAX_PLACE_MATCHES)
        .collect())
}

fn parse_features(json: &str) -> Result<Vec<PhotonFeature>> {
    let parsed: PhotonResponse = serde_json::from_str(json).map_err(|_| {
        Error::Network("Place search returned an unexpected response. Try again later.".into())
    })?;
    Ok(parsed.features)
}

fn place_match(feature: &PhotonFeature) -> Option<PlaceMatch> {
    let (name, region, country) = labels(&feature.properties)?;
    let (lon, lat) = point(feature.geometry.as_ref())?;
    crate::routes::validate_position(lat, lon).ok()?;
    let bounds = bbox_from_extent(feature.properties.extent.as_deref()).map(|b| RouteBounds {
        min_lat: b.min_lat,
        max_lat: b.max_lat,
        min_lon: b.min_lon,
        max_lon: b.max_lon,
    });
    Some(PlaceMatch {
        name,
        region,
        country,
        lat,
        lon,
        bounds,
    })
}

/// Display name, region and country of a feature; `None` without any name.
fn labels(props: &PhotonProperties) -> Option<(String, Option<String>, Option<String>)> {
    let name = first_non_empty(&[
        props.name.as_deref(),
        props.city.as_deref(),
        props.county.as_deref(),
        props.state.as_deref(),
        props.country.as_deref(),
    ])?;
    let region = build_region(name, props);
    let country = props
        .country
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case(name))
        .map(str::to_owned);
    Some((name.to_owned(), region, country))
}

fn convert_feature(feature: &PhotonFeature) -> Option<PlaceResult> {
    let (name, region, country) = labels(&feature.properties)?;
    let bbox = bbox_from_extent(feature.properties.extent.as_deref())
        .or_else(|| bbox_from_point(feature.geometry.as_ref()))?;
    let estimate = estimate_pack(&bbox, MAX_ZOOM).ok()?;
    Some(PlaceResult {
        name,
        region,
        country,
        bbox,
        estimate,
    })
}

fn first_non_empty<'a>(candidates: &[Option<&'a str>]) -> Option<&'a str> {
    candidates
        .iter()
        .flatten()
        .map(|s| s.trim())
        .find(|s| !s.is_empty())
}

fn build_region(name: &str, props: &PhotonProperties) -> Option<String> {
    let mut parts: Vec<&str> = Vec::new();
    for raw in [&props.city, &props.county, &props.state] {
        let Some(text) = raw.as_deref().map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        if text.eq_ignore_ascii_case(name) {
            continue;
        }
        if !parts.iter().any(|p| p.eq_ignore_ascii_case(text)) {
            parts.push(text);
        }
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts.join(", "))
    }
}

fn bbox_from_extent(extent: Option<&[f64]>) -> Option<Bbox> {
    let [a, b, c, d] = extent? else {
        return None;
    };
    if ![*a, *b, *c, *d].iter().all(|v| v.is_finite()) {
        return None;
    }
    // Photon extent is [minLon, maxLat, maxLon, minLat]; normalising min/max handles either order.
    let bbox = Bbox {
        min_lon: a.min(*c),
        min_lat: b.min(*d),
        max_lon: a.max(*c),
        max_lat: b.max(*d),
    };
    if (bbox.max_lon - bbox.min_lon).abs() < 1e-6 || (bbox.max_lat - bbox.min_lat).abs() < 1e-6 {
        return None;
    }
    bbox.validate().ok()?;
    Some(bbox)
}

/// The GeoJSON `[lon, lat]` point of a feature.
fn point(geometry: Option<&PhotonGeometry>) -> Option<(f64, f64)> {
    let coords = &geometry?.coordinates;
    Some((*coords.first()?, *coords.get(1)?))
}

fn bbox_from_point(geometry: Option<&PhotonGeometry>) -> Option<Bbox> {
    let (lon, lat) = point(geometry)?;
    square_bbox_around(lon, lat, DEFAULT_PLACE_BOX_KM).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_extent_and_point_fallback_from_photon_geojson() {
        let json = r#"{
            "type": "FeatureCollection",
            "features": [
                {
                    "type": "Feature",
                    "geometry": { "type": "Point", "coordinates": [-3.1883, 55.9533] },
                    "properties": {
                        "name": "Edinburgh",
                        "county": "City of Edinburgh",
                        "state": "Scotland",
                        "country": "United Kingdom",
                        "extent": [-3.40, 56.00, -3.05, 55.87]
                    }
                },
                {
                    "type": "Feature",
                    "geometry": { "type": "Point", "coordinates": [-4.2518, 55.8642] },
                    "properties": {
                        "name": "Glasgow",
                        "state": "Scotland",
                        "country": "United Kingdom"
                    }
                }
            ]
        }"#;
        let places = parse_photon_response(json).unwrap();
        assert_eq!(places.len(), 2);

        assert_eq!(places[0].name, "Edinburgh");
        assert_eq!(
            places[0].region.as_deref(),
            Some("City of Edinburgh, Scotland")
        );
        assert_eq!(places[0].country.as_deref(), Some("United Kingdom"));
        assert_eq!(places[0].bbox.min_lon, -3.40);
        assert_eq!(places[0].bbox.max_lon, -3.05);
        assert_eq!(places[0].bbox.min_lat, 55.87);
        assert_eq!(places[0].bbox.max_lat, 56.00);
        assert!(places[0].estimate.tile_count > 0);

        // Second result has no extent -> 15 km square fallback around Glasgow (~225 km^2)
        assert_eq!(places[1].name, "Glasgow");
        assert_eq!(places[1].region.as_deref(), Some("Scotland"));
        assert!(places[1].bbox.contains_point(-4.2518, 55.8642));
        assert!((places[1].bbox.area_km2() - 225.0).abs() < 2.0);
    }

    #[test]
    fn handles_empty_results_and_invalid_json() {
        let empty = parse_photon_response(r#"{"type":"FeatureCollection","features":[]}"#).unwrap();
        assert!(empty.is_empty());
        let err = parse_photon_response("not json").unwrap_err();
        assert_eq!(err.kind(), "network");
    }

    #[test]
    fn place_matches_use_the_real_point_and_only_real_extents() {
        let json = r#"{
            "type": "FeatureCollection",
            "features": [
                {
                    "geometry": { "type": "Point", "coordinates": [-0.1657, 51.5073] },
                    "properties": {
                        "name": "Hyde Park",
                        "city": "London",
                        "country": "United Kingdom",
                        "extent": [-0.1880, 51.5110, -0.1520, 51.5020]
                    }
                },
                {
                    "geometry": { "type": "Point", "coordinates": [-3.1883, 55.9533] },
                    "properties": { "name": "Edinburgh", "country": "United Kingdom" }
                },
                { "geometry": { "type": "Point", "coordinates": [1.0] }, "properties": { "name": "No lat" } },
                { "geometry": { "type": "Point", "coordinates": [200.0, 1.0] }, "properties": { "name": "Bad lon" } },
                { "properties": { "name": "No geometry" } },
                { "geometry": { "type": "Point", "coordinates": [1.0, 1.0] }, "properties": {} }
            ]
        }"#;
        let places = parse_photon_places(json).unwrap();
        assert_eq!(places.len(), 2);
        let park = &places[0];
        assert_eq!(park.name, "Hyde Park");
        assert_eq!(park.region.as_deref(), Some("London"));
        assert_eq!(park.country.as_deref(), Some("United Kingdom"));
        assert_eq!((park.lat, park.lon), (51.5073, -0.1657));
        assert_eq!(
            park.bounds,
            Some(RouteBounds {
                min_lat: 51.5020,
                max_lat: 51.5110,
                min_lon: -0.1880,
                max_lon: -0.1520,
            })
        );
        assert_eq!(places[1].name, "Edinburgh");
        assert_eq!(places[1].bounds, None, "no 15 km fallback box");
        let value = serde_json::to_value(&places[1]).unwrap();
        assert_eq!(value["bounds"], serde_json::Value::Null);
        assert_eq!(value["lat"], 55.9533);
    }

    #[test]
    fn place_matches_are_capped_at_six_and_bad_json_is_a_network_error() {
        let feature =
            r#"{ "geometry": { "coordinates": [1.0, 2.0] }, "properties": { "name": "P" } }"#;
        let json = format!(r#"{{ "features": [{}] }}"#, [feature; 8].join(","));
        assert_eq!(parse_photon_places(&json).unwrap().len(), MAX_PLACE_MATCHES);
        assert_eq!(parse_photon_places("nope").unwrap_err().kind(), "network");
        assert!(parse_photon_places("{}").unwrap().is_empty());
    }
}
