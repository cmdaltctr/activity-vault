//! Photon geocoder GeoJSON response parser with 15 km default bounding-box fallback
//! (task 2.4, ADR-013).

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::tiles::{Bbox, MAX_ZOOM, PackEstimate, estimate_pack, square_bbox_around};
use crate::{Error, Result};

/// Default square bounding box width (in km) when Photon returns a point without an extent.
pub const DEFAULT_PLACE_BOX_KM: f64 = 15.0;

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
    let parsed: PhotonResponse = serde_json::from_str(json).map_err(|_| {
        Error::Network("Place search returned an unexpected response. Try again later.".into())
    })?;
    let mut results = Vec::new();
    for feature in parsed.features {
        if let Some(place) = convert_feature(&feature) {
            results.push(place);
        }
    }
    Ok(results)
}

fn convert_feature(feature: &PhotonFeature) -> Option<PlaceResult> {
    let props = &feature.properties;
    let name = first_non_empty(&[
        props.name.as_deref(),
        props.city.as_deref(),
        props.county.as_deref(),
        props.state.as_deref(),
        props.country.as_deref(),
    ])?;

    let bbox = bbox_from_extent(props.extent.as_deref())
        .or_else(|| bbox_from_point(feature.geometry.as_ref()))?;
    let estimate = estimate_pack(&bbox, MAX_ZOOM).ok()?;

    let region = build_region(name, props);
    let country = props
        .country
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case(name))
        .map(str::to_owned);

    Some(PlaceResult {
        name: name.to_owned(),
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

fn bbox_from_point(geometry: Option<&PhotonGeometry>) -> Option<Bbox> {
    let coords = &geometry?.coordinates;
    let (&lon, &lat) = (coords.first()?, coords.get(1)?);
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
}
