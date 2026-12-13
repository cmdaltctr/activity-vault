use serde_json::json;

use super::*;

/// Encodes `(lat, lon)` pairs as a polyline with 6 decimal places (synthetic fixtures).
pub(crate) fn encode_polyline6(points: &[(f64, f64)]) -> String {
    fn push(value: i64, out: &mut String) {
        let mut v = if value < 0 { !(value << 1) } else { value << 1 };
        while v >= 0x20 {
            out.push(char::from(u8::try_from((0x20 | (v & 0x1f)) + 63).unwrap()));
            v >>= 5;
        }
        out.push(char::from(u8::try_from(v + 63).unwrap()));
    }
    let mut out = String::new();
    let (mut plat, mut plon) = (0_i64, 0_i64);
    for &(lat, lon) in points {
        let (ilat, ilon) = ((lat * 1e6).round() as i64, (lon * 1e6).round() as i64);
        push(ilat - plat, &mut out);
        push(ilon - plon, &mut out);
        (plat, plon) = (ilat, ilon);
    }
    out
}

fn wp(lat: f64, lon: f64) -> RouteWaypoint {
    RouteWaypoint { lat, lon }
}

fn is_invalid<T: std::fmt::Debug>(result: Result<T>, text: &str) -> bool {
    matches!(&result, Err(Error::InvalidInput(m)) if m.contains(text))
}

fn is_unexpected<T: std::fmt::Debug>(result: Result<T>) -> bool {
    matches!(&result, Err(Error::Network(m)) if m.contains("unexpected response"))
}

#[test]
fn walking_request_uses_pedestrian_via_points_and_elevation() {
    let body = build_route_request(
        &[
            wp(51.1, -0.1),
            wp(51.2, -0.2),
            wp(51.3, -0.3),
            wp(51.123_456_78, -0.1),
        ],
        "walking",
        HillPreference::Flat,
    )
    .unwrap();
    assert_eq!(
        body,
        json!({
            "locations": [
                { "lat": 51.1, "lon": -0.1, "type": "break" },
                { "lat": 51.2, "lon": -0.2, "type": "via" },
                { "lat": 51.3, "lon": -0.3, "type": "via" },
                { "lat": 51.123_457, "lon": -0.1, "type": "break" },
            ],
            "costing": "pedestrian",
            "costing_options": { "pedestrian": { "use_hills": 0.0, "walkway_factor": 0.9 } },
            "elevation_interval": 30.0,
            "units": "kilometers",
            "directions_type": "none",
        })
    );
}

#[test]
fn hiking_and_cycling_requests_pick_their_costing() {
    let two = [wp(1.0, 1.0), wp(1.01, 1.0)];
    let hiking = build_route_request(&two, "hiking", HillPreference::Balanced).unwrap();
    assert_eq!(hiking["costing"], "pedestrian");
    assert_eq!(
        hiking["costing_options"],
        json!({ "pedestrian": { "use_hills": 0.5, "walkway_factor": 0.9, "max_hiking_difficulty": 3 } })
    );
    let cycling = build_route_request(&two, "cycling", HillPreference::Hilly).unwrap();
    assert_eq!(cycling["costing"], "bicycle");
    assert_eq!(
        cycling["costing_options"],
        json!({ "bicycle": { "use_hills": 1.0 } })
    );
    for sport in ["running", "generic"] {
        let body = build_route_request(&two, sport, HillPreference::Flat).unwrap();
        assert_eq!(body["costing"], "pedestrian", "{sport}");
        assert!(body["costing_options"]["pedestrian"]["max_hiking_difficulty"].is_null());
    }
    let types: Vec<&str> = hiking["locations"]
        .as_array()
        .unwrap()
        .iter()
        .map(|l| l["type"].as_str().unwrap())
        .collect();
    assert_eq!(types, ["break", "break"]);
}

#[test]
fn waypoint_lists_are_checked_before_any_request() {
    let ten: Vec<RouteWaypoint> = (0..10).map(|i| wp(1.0, f64::from(i) * 0.01)).collect();
    validate_routing_waypoints(&ten, "walking").unwrap();
    let eleven: Vec<RouteWaypoint> = (0..11).map(|i| wp(1.0, f64::from(i) * 0.01)).collect();
    assert!(is_invalid(
        build_route_request(&eleven, "walking", HillPreference::Flat),
        "between 2 and 10"
    ));
    assert!(is_invalid(
        validate_routing_waypoints(&[wp(1.0, 1.0)], "walking"),
        "between 2 and 10"
    ));
    assert!(is_invalid(
        validate_routing_waypoints(&[], "walking"),
        "between 2 and 10"
    ));
    assert!(is_invalid(
        validate_routing_waypoints(&[wp(1.0, 1.0), wp(1.000_000_1, 1.0)], "walking"),
        "same place"
    ));
    // A loop back to the start is fine when the points are not neighbours.
    validate_routing_waypoints(&[wp(1.0, 1.0), wp(1.01, 1.0), wp(1.0, 1.0)], "running").unwrap();
    // Close but different points are fine.
    validate_routing_waypoints(&[wp(1.0, 1.0), wp(1.000_001, 1.0)], "running").unwrap();
    validate_routing_waypoints(&[wp(1.0, 1.0), wp(1.0, 1.000_001)], "running").unwrap();
    assert!(is_invalid(
        validate_routing_waypoints(&[wp(1.0, 1.0), wp(91.0, 1.0)], "walking"),
        "latitude"
    ));
    assert!(is_invalid(
        validate_routing_waypoints(&[wp(1.0, 1.0), wp(2.0, 1.0)], "swimming"),
        "route sport"
    ));
}

#[test]
fn polyline6_decodes_the_reference_example_and_round_trips() {
    // Google's precision-5 reference string read at precision 6 gives tenths of its values.
    let decoded = decode_polyline6("_p~iF~ps|U_ulLnnqC_mqNvxq`@").unwrap();
    assert_eq!(
        decoded,
        vec![(3.85, -12.02), (4.07, -12.095), (4.3252, -12.6453)]
    );
    let points = vec![
        (51.501_234, -0.141_234),
        (-33.9, 151.2),
        (0.0, 0.0),
        (89.999_999, -179.999_999),
    ];
    assert_eq!(
        decode_polyline6(&encode_polyline6(&points)).unwrap(),
        points
    );
    assert!(decode_polyline6("").unwrap().is_empty());
}

#[test]
fn malformed_polylines_are_refused() {
    assert!(is_unexpected(decode_polyline6("?")), "lon missing");
    assert!(is_unexpected(decode_polyline6("_p~iF")), "lon missing");
    assert!(is_unexpected(decode_polyline6("_p~i")), "cut mid value");
    assert!(is_unexpected(decode_polyline6("\u{1}?")), "byte below 63");
    assert!(is_unexpected(decode_polyline6("\u{7f}?")), "byte above 126");
    assert!(
        is_unexpected(decode_polyline6(&"~".repeat(20))),
        "endless value"
    );
    // Twelve continuation chunks reach shift 60: refused, not a panic.
    let long = format!("{}?", "_".repeat(12));
    assert!(is_unexpected(decode_polyline6(&long)));
    // Eleven chunks still decode.
    let ok = format!("{}??", "_".repeat(11));
    assert!(decode_polyline6(&ok).is_ok());
}

/// Metres per degree of latitude on the mean sphere.
fn metres_per_degree() -> f64 {
    2.0 * std::f64::consts::PI * crate::routes::math::EARTH_RADIUS_M / 360.0
}

/// A leg along the meridian at longitude 10, with vertices at the given distances (m).
fn meridian(distances: &[f64]) -> Vec<(f64, f64)> {
    distances
        .iter()
        .map(|d| (50.0 + d / metres_per_degree(), 10.0))
        .collect()
}

fn leg(vertices: &[(f64, f64)], elevation: serde_json::Value) -> serde_json::Value {
    json!({ "shape": encode_polyline6(vertices), "elevation_interval": 30.0, "elevation": elevation })
}

fn body(legs: &[serde_json::Value]) -> String {
    json!({ "trip": { "legs": legs, "status": 0, "units": "kilometers" } }).to_string()
}

fn close(a: Option<f64>, b: f64) -> bool {
    near(a, b, 0.02)
}

fn near(a: Option<f64>, b: f64, tolerance: f64) -> bool {
    a.is_some_and(|a| (a - b).abs() < tolerance)
}

#[test]
fn elevation_samples_are_interpolated_by_distance_with_the_last_pinned_to_the_end() {
    // 536 m leg: 19 samples at 0, 30, ..., 510 and the last at 536 (TDR-019).
    let mut samples: Vec<f64> = (0..18).map(|i| 10.0 + f64::from(i)).collect();
    samples.push(100.0);
    let vertices = meridian(&[0.0, 15.0, 45.0, 520.0, 536.0]);
    let track = parse_route_response(&body(&[leg(&vertices, json!(samples))])).unwrap();
    assert!(track.elevation_available);
    let alts: Vec<Option<f64>> = track.points.iter().map(|p| p.altitude_m).collect();
    assert!(close(alts[0], 10.0), "{alts:?}");
    assert!(close(alts[1], 10.5), "{alts:?}");
    assert!(close(alts[2], 11.5), "{alts:?}");
    // Between sample 17 (510 m, 27) and the end sample (536 m, 100): a steep slope, so
    // the 6-decimal shape rounding moves the result a little.
    assert!(near(alts[3], 27.0 + 73.0 * 10.0 / 26.0, 0.3), "{alts:?}");
    // The last vertex is the leg end, where the last sample is pinned.
    assert_eq!(alts[4], Some(100.0), "{alts:?}");
}

#[test]
fn legs_join_without_repeating_the_shared_vertex() {
    let first = meridian(&[0.0, 60.0]);
    let second = meridian(&[60.0, 120.0, 180.0]);
    let track = parse_route_response(&body(&[
        leg(&first, json!([1.0, 2.0, 3.0])),
        leg(&second, json!([3.0, 4.0, 5.0, 6.0, 7.0])),
    ]))
    .unwrap();
    assert_eq!(track.points.len(), 4);
    let lats: Vec<f64> = track.points.iter().map(|p| p.lat).collect();
    assert!(lats.windows(2).all(|w| w[0] < w[1]));
    assert!(close(track.points[1].altitude_m, 3.0));
    assert!(close(track.points[2].altitude_m, 5.0));
    assert!(close(track.points[3].altitude_m, 7.0));
}

#[test]
fn missing_null_and_no_data_elevation_degrade_to_none() {
    let vertices = meridian(&[0.0, 15.0, 45.0, 75.0]);
    // Null and -32768 make the vertices next to them unknown; the rest still interpolate.
    let track = parse_route_response(&body(&[leg(
        &vertices,
        json!([10.0, null, 12.0, -32768.0]),
    )]))
    .unwrap();
    let alts: Vec<Option<f64>> = track.points.iter().map(|p| p.altitude_m).collect();
    assert_eq!(alts[1], None, "{alts:?}");
    assert_eq!(alts[2], None, "{alts:?}");
    assert!(alts[0].is_none());
    assert!(!track.elevation_available);
    assert!(track.points.iter().all(|p| p.altitude_m.is_none()));

    for elevation in [
        json!(null),
        json!([]),
        json!([9001.0, -501.0]),
        json!([f64::MAX]),
    ] {
        let track = parse_route_response(&body(&[leg(&meridian(&[0.0, 40.0]), elevation.clone())]))
            .unwrap();
        assert!(!track.elevation_available, "{elevation}");
        assert!(track.points.iter().all(|p| p.altitude_m.is_none()));
    }
    let no_key =
        json!({ "trip": { "legs": [{ "shape": encode_polyline6(&meridian(&[0.0, 40.0])) }] } });
    let track = parse_route_response(&no_key.to_string()).unwrap();
    assert!(!track.elevation_available);
    assert_eq!(track.points.len(), 2);
}

#[test]
fn interpolation_keeps_a_vertex_that_sits_on_a_sample_when_its_neighbour_is_missing() {
    let vertices = meridian(&[0.0, 60.0]);
    let samples = [Some(10.0), None, Some(20.0)];
    let result = interpolate_leg(&vertices, Some(&samples), 30.0);
    assert_eq!(result, vec![Some(10.0), Some(20.0)]);
    // A vertex between a present and a missing sample stays missing.
    let between = meridian(&[0.0, 15.0, 60.0]);
    let result = interpolate_leg(&between, Some(&samples), 30.0);
    assert_eq!(result, vec![Some(10.0), None, Some(20.0)]);
    // A vertex on a missing sample is missing.
    let on_gap = meridian(&[0.0, 30.0, 60.0]);
    let result = interpolate_leg(&on_gap, Some(&samples), 30.0);
    assert_eq!(result, vec![Some(10.0), None, Some(20.0)]);
}

#[test]
fn interpolation_returns_no_altitude_for_a_bad_interval() {
    let vertices = meridian(&[0.0, 60.0]);
    let samples = [Some(1.0), Some(2.0), Some(3.0)];
    for interval in [0.0, -30.0, f64::NAN, f64::INFINITY] {
        assert_eq!(
            interpolate_leg(&vertices, Some(&samples), interval),
            vec![None, None],
            "interval {interval}"
        );
    }
}

#[test]
fn interpolation_handles_short_sample_lists_and_bad_intervals() {
    let vertices = meridian(&[0.0, 100.0]);
    // One sample: every vertex takes it.
    let one = interpolate_leg(&vertices, Some(&[Some(5.0)]), 30.0);
    assert_eq!(one, vec![Some(5.0), Some(5.0)]);
    assert_eq!(interpolate_leg(&vertices, None, 30.0), vec![None, None]);
    // Fewer samples than the leg needs: the last still closes the leg.
    let three = meridian(&[0.0, 60.0, 120.0]);
    let short = interpolate_leg(&three, Some(&[Some(0.0), Some(3.0), Some(12.0)]), 30.0);
    assert!(close(short[1], 6.0), "{short:?}");
    assert_eq!(short[2], Some(12.0));
    assert_eq!(
        interpolate_leg(&[], Some(&[Some(1.0)]), 30.0),
        Vec::<Option<f64>>::new()
    );
    // A zero or missing interval in the response falls back to 30 m.
    let mut zero = leg(&vertices, json!([0.0, 3.0, 6.0, 9.0, 10.0]));
    zero["elevation_interval"] = json!(0.0);
    let track = parse_route_response(&body(&[zero])).unwrap();
    assert!(close(track.points[1].altitude_m, 10.0));
}

#[test]
fn malformed_responses_give_a_fixed_message() {
    for bad in [
        "not json".to_owned(),
        "{}".to_owned(),
        json!({ "trip": { "legs": [] } }).to_string(),
        json!({ "trip": { "legs": [{ "shape": "?" }] } }).to_string(),
        json!({ "trip": { "legs": [{ "shape": encode_polyline6(&[(1.0, 1.0)]) }] } }).to_string(),
        json!({ "trip": { "legs": [{ "shape": encode_polyline6(&[(95.0, 1.0), (1.0, 1.0)]) }] } })
            .to_string(),
    ] {
        let err = parse_route_response(&bad).unwrap_err();
        assert_eq!(
            err.to_string(),
            "The routing service returned an unexpected response. Try again later.",
            "{bad}"
        );
    }
}

#[test]
fn error_bodies_map_to_fixed_messages_without_echoing_coordinates() {
    let with_coords = |code: i64| {
        json!({ "error_code": code, "error": "near 51.501234,-0.141234", "status_code": 400 })
            .to_string()
    };
    for (code, text) in [
        (150, "at most 10 waypoints"),
        (154, "too long"),
        (170, "too far from any path"),
        (171, "too far from any path"),
        (442, "No path connects"),
        (443, "No path connects"),
        (999, "could not plan this route"),
    ] {
        let err = routing_error(&with_coords(code));
        assert_eq!(err.kind(), "network");
        let message = err.to_string();
        assert!(message.contains(text), "{code}: {message}");
        assert!(!message.contains("51.5") && !message.contains("0.14"));
    }
    assert!(
        routing_error("<html>502</html>")
            .to_string()
            .contains("Try again later")
    );
}
