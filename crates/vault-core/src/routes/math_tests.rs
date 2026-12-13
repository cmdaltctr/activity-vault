use super::*;
use crate::routes::model::RoutePointInput;

fn p(lat: f64, lon: f64, altitude_m: Option<f64>) -> RoutePointInput {
    RoutePointInput {
        lat,
        lon,
        altitude_m,
    }
}

#[test]
fn haversine_matches_known_distances() {
    // One degree of latitude on the mean sphere: 2 * pi * R / 360.
    let one_degree = 2.0 * std::f64::consts::PI * EARTH_RADIUS_M / 360.0;
    assert!((haversine_m(0.0, 0.0, 1.0, 0.0) - one_degree).abs() < 1e-6);
    assert!((haversine_m(0.0, 0.0, 0.0, 1.0) - one_degree).abs() < 1e-6);
    // Longitude degrees shrink with cos(latitude).
    let at_60 = haversine_m(60.0, 0.0, 60.0, 1.0);
    assert!((at_60 - one_degree * 0.5).abs() < 1.0, "{at_60}");
    assert_eq!(haversine_m(51.5, -0.1, 51.5, -0.1), 0.0);
    // Antipodes: half the circumference, not NaN.
    let half = haversine_m(0.0, 0.0, 0.0, 180.0);
    assert!((half - std::f64::consts::PI * EARTH_RADIUS_M).abs() < 1e-3);
    // Symmetric.
    assert_eq!(
        haversine_m(10.0, 20.0, -5.0, 3.0),
        haversine_m(-5.0, 3.0, 10.0, 20.0)
    );
}

#[test]
fn climb_uses_a_three_metre_dead_band() {
    // Noise below 3 m never counts.
    assert_eq!(
        ascent_descent([Some(10.0), Some(12.0), Some(10.5), Some(12.9), Some(10.1)]),
        Some((0.0, 0.0))
    );
    // Exactly 3 m counts, both ways.
    assert_eq!(
        ascent_descent([Some(10.0), Some(13.0), Some(10.0)]),
        Some((3.0, 3.0))
    );
    // Small steps accumulate against the last counted altitude.
    assert_eq!(
        ascent_descent([Some(0.0), Some(2.0), Some(4.0), Some(5.0), Some(8.0)]),
        Some((8.0, 0.0))
    );
    assert_eq!(
        ascent_descent([Some(100.0), Some(90.0), None, Some(95.0)]),
        Some((5.0, 10.0))
    );
    // Fewer than two altitudes: unknown.
    assert_eq!(ascent_descent([None, Some(5.0), None]), None);
    assert_eq!(ascent_descent(Vec::<Option<f64>>::new()), None);
    assert_eq!(ascent_descent([Some(5.0), Some(5.0)]), Some((0.0, 0.0)));
}

#[test]
fn thinning_is_even_and_keeps_both_ends() {
    assert_eq!(thin_indices(3, 5), vec![0, 1, 2]);
    assert_eq!(thin_indices(5, 5), vec![0, 1, 2, 3, 4]);
    assert_eq!(thin_indices(0, 5), Vec::<usize>::new());
    assert_eq!(thin_indices(11, 3), vec![0, 5, 10]);
    assert_eq!(thin_indices(10, 4), vec![0, 3, 6, 9]);
    assert_eq!(thin_indices(10, 1), vec![0, 9]);
    let many = thin_indices(12_345, 5_000);
    assert_eq!(many.len(), 5_000);
    assert_eq!(many.first(), Some(&0));
    assert_eq!(many.last(), Some(&12_344));
    assert!(many.windows(2).all(|w| w[0] < w[1]));
}

#[test]
fn rounding_uses_six_decimals_and_one_decimal() {
    assert_eq!(round6(51.123_456_789), 51.123_457);
    assert_eq!(round6(-0.000_000_4), -0.0);
    assert_eq!(round1(12.34), 12.3);
    assert_eq!(round1(12.35), 12.4);
    assert_eq!(round1(-3.06), -3.1);
}

#[test]
fn activity_sports_map_through_families() {
    for (key, sport) in [
        ("walking", "walking"),
        ("speed_walking", "walking"),
        ("running", "running"),
        ("trail_running", "running"),
        ("trail", "running"),
        ("treadmill", "running"),
        ("hiking", "hiking"),
        ("mountaineering", "hiking"),
        ("cycling", "cycling"),
        ("mountain_biking", "cycling"),
        ("road_biking", "cycling"),
        ("gravel_cycling", "cycling"),
        ("e_bike_mountain", "cycling"),
        ("lap_swimming", "generic"),
        ("yoga", "generic"),
        ("", "generic"),
    ] {
        assert_eq!(route_sport_for_activity(key), sport, "{key}");
    }
}

#[test]
fn default_speeds_and_estimated_times_follow_design_d4() {
    assert_eq!(default_speed_mps("walking"), 1.35);
    assert_eq!(default_speed_mps("running"), 2.80);
    assert_eq!(default_speed_mps("hiking"), 1.10);
    assert_eq!(default_speed_mps("cycling"), 5.55);
    assert_eq!(default_speed_mps("generic"), 1.50);
    assert_eq!(default_speed_mps("other"), 1.50);
    assert_eq!(estimated_time_s(1350.0, "walking"), 1000);
    assert_eq!(estimated_time_s(2801.0, "running"), 1000);
    assert_eq!(estimated_time_s(1.0, "cycling"), 0);
    assert_eq!(estimated_time_s(4.0, "generic"), 3);
    assert_eq!(estimated_time_s(0.0, "hiking"), 0);
    assert_eq!(estimated_time_s(-5.0, "hiking"), 0);
}

#[test]
fn geometry_measures_the_full_track_and_rounds() {
    let input = [
        p(51.000_000_04, -0.1, Some(10.04)),
        p(51.001, -0.1, Some(14.0)),
        p(51.002, -0.1, Some(-600.0)),
        p(51.003, -0.099, Some(9.0)),
    ];
    let g = build_geometry(&input).unwrap();
    let leg = haversine_m(51.0, -0.1, 51.001, -0.1);
    assert_eq!(g.points.len(), 4);
    assert_eq!(g.points[0].lat, 51.0);
    assert_eq!(g.points[0].distance_m, 0.0);
    assert_eq!(g.points[0].altitude_m, Some(10.0));
    assert_eq!(g.points[1].distance_m, round1(leg));
    assert_eq!(
        g.points[2].altitude_m, None,
        "out of range altitude dropped"
    );
    let total =
        leg + haversine_m(51.001, -0.1, 51.002, -0.1) + haversine_m(51.002, -0.1, 51.003, -0.099);
    assert!((g.distance_m - round1(total)).abs() < 0.11);
    assert_eq!(g.points[3].distance_m, g.distance_m);
    assert_eq!(g.ascent_m, Some(4.0));
    assert_eq!(g.descent_m, Some(5.0));
    assert_eq!(
        g.bounds,
        RouteBounds {
            min_lat: 51.0,
            max_lat: 51.003,
            min_lon: -0.1,
            max_lon: -0.099,
        }
    );
}

#[test]
fn geometry_without_altitudes_has_no_climb() {
    let g = build_geometry(&[p(0.0, 0.0, None), p(0.0, 0.001, Some(5.0))]).unwrap();
    assert_eq!(g.ascent_m, None);
    assert_eq!(g.descent_m, None);
}

#[test]
fn long_tracks_are_thinned_to_the_cap_with_distance_from_every_point() {
    let input: Vec<RoutePointInput> = (0..12_001)
        .map(|i| p(0.0, f64::from(i) * 0.000_01, None))
        .collect();
    let g = build_geometry(&input).unwrap();
    assert_eq!(g.points.len(), MAX_ROUTE_POINTS);
    assert_eq!(g.points[0].lon, 0.0);
    assert_eq!(g.points.last().unwrap().lon, 0.12);
    let full = haversine_m(0.0, 0.0, 0.0, 0.12);
    assert!(
        (g.distance_m - full).abs() < 0.5,
        "{} vs {full}",
        g.distance_m
    );
    assert_eq!(g.points.last().unwrap().distance_m, g.distance_m);
    let thinned = thin_points(&g.points, 1_000);
    assert_eq!(thinned.len(), 1_000);
    assert_eq!(thinned.last(), g.points.last());
}

#[test]
fn geometry_refuses_too_few_or_invalid_points() {
    let too_few = build_geometry(&[p(0.0, 0.0, None)]).unwrap_err();
    assert!(matches!(too_few, Error::InvalidInput(m) if m.contains("at least 2 points")));
    assert!(build_geometry(&[]).is_err());
    for bad in [
        p(90.1, 0.0, None),
        p(0.0, -180.1, None),
        p(f64::NAN, 0.0, None),
    ] {
        let err = build_geometry(&[p(0.0, 0.0, None), bad]).unwrap_err();
        assert!(matches!(err, Error::InvalidInput(m) if m.contains("latitude")));
    }
}
