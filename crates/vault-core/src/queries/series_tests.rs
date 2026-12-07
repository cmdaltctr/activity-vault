use super::*;
use crate::queries::test_support::{Seed, insert, insert_streams, new_db, streams, utc};

fn opts(max_points: Option<usize>, include_positions: bool) -> SeriesOptions {
    SeriesOptions {
        max_points,
        include_positions,
    }
}

fn seeded(n: usize, gps: bool) -> (tempfile::TempDir, Connection, i64, Streams) {
    let (dir, conn) = new_db();
    let id = insert(&conn, &Seed::new("walking", utc("2019-03-01 08:00"), 0));
    let s = streams(n, gps);
    insert_streams(&conn, id, &s);
    (dir, conn, id, s)
}

fn lengths(series: &Series) -> Vec<usize> {
    let mut lens = vec![
        series.time.len(),
        series.distance.len(),
        series.altitude.len(),
        series.heart_rate.len(),
        series.speed.len(),
        series.cadence.len(),
        series.temperature.len(),
    ];
    lens.extend(series.lat.as_ref().map(Vec::len));
    lens.extend(series.lon.as_ref().map(Vec::len));
    lens
}

#[test]
fn full_series_with_positions_round_trips_every_column() {
    let (_dir, conn, id, s) = seeded(50, true);
    let series = get_series(&conn, id, opts(None, true)).unwrap();
    assert_eq!(series.sample_count, 50);
    assert_eq!(series.time, s.time);
    assert_eq!(series.distance, s.distance);
    assert_eq!(series.altitude, s.altitude);
    assert_eq!(series.heart_rate, s.heart_rate);
    assert_eq!(series.speed, s.speed);
    assert_eq!(series.cadence, s.cadence);
    assert_eq!(series.temperature, s.temperature);
    assert_eq!(series.lat.as_ref(), Some(&s.lat));
    assert_eq!(series.lon.as_ref(), Some(&s.lon));
    let bounds = series.bounds.unwrap();
    assert!((bounds.min_lat - 55.9).abs() < 1e-9);
    assert!((bounds.max_lat - (55.9 + 49.0 * 1e-4)).abs() < 1e-9);
    assert!((bounds.min_lon - -3.2).abs() < 1e-9);
    assert!((bounds.max_lon - (-3.2 + 49.0 * 1e-4)).abs() < 1e-9);
}

#[test]
fn stats_only_series_has_no_position_fields() {
    let (_dir, conn, id, s) = seeded(50, true);
    let series = get_series(&conn, id, opts(None, false)).unwrap();
    assert_eq!(series.lat, None);
    assert_eq!(series.lon, None);
    assert_eq!(series.bounds, None);
    assert_eq!(series.heart_rate, s.heart_rate);
    assert_eq!(series.altitude, s.altitude);
    assert_eq!(series.speed, s.speed);
    assert_eq!(series.distance, s.distance);
    let json = serde_json::to_value(&series).unwrap();
    let object = json.as_object().unwrap();
    for key in ["lat", "lon", "bounds"] {
        assert!(!object.contains_key(key), "{key} leaked: {json}");
    }
    assert!(object.contains_key("heartRate"));
}

#[test]
fn positions_without_gps_have_no_bounds() {
    let (_dir, conn, id, _) = seeded(20, false);
    let series = get_series(&conn, id, opts(None, true)).unwrap();
    assert_eq!(series.bounds, None);
    assert_eq!(series.lat, Some(vec![None; 20]));
}

#[test]
fn long_series_are_thinned_with_equal_columns_and_peaks_kept() {
    let (dir, conn) = new_db();
    let id = insert(&conn, &Seed::new("walking", utc("2019-03-01 08:00"), 0));
    let mut s = streams(10_000, true);
    s.heart_rate[6543] = Some(205.0);
    s.altitude[123] = Some(-40.0);
    insert_streams(&conn, id, &s);

    let series = get_series(&conn, id, opts(Some(AGENT_MAX_POINTS), true)).unwrap();
    assert_eq!(series.sample_count, 10_000);
    let lens = lengths(&series);
    assert!(lens.iter().all(|&l| l == lens[0]), "{lens:?}");
    assert!(lens[0] <= AGENT_MAX_POINTS && lens[0] >= AGENT_MAX_POINTS / 2);
    assert!(series.time.windows(2).all(|w| w[0] < w[1]), "order lost");
    assert_eq!(series.time.first(), Some(&0.0));
    assert_eq!(series.time.last(), Some(&9999.0));
    assert!(series.heart_rate.contains(&Some(205.0)));
    assert!(series.altitude.contains(&Some(-40.0)));
    // Columns stay aligned: sample i has time i, so each kept row matches the original.
    for (k, t) in series.time.iter().enumerate() {
        let i = *t as usize;
        assert_eq!(series.heart_rate[k], s.heart_rate[i]);
        assert_eq!(series.lat.as_ref().unwrap()[k], s.lat[i]);
    }
    drop(dir);
}

#[test]
fn too_small_point_limit_is_refused() {
    let (_dir, conn, id, _) = seeded(20, false);
    let err = get_series(&conn, id, opts(Some(5), false)).unwrap_err();
    assert_eq!(err.kind(), "invalid_input");
    assert!(get_series(&conn, id, opts(Some(6), false)).is_ok());
}

#[test]
fn activity_without_samples_gives_an_empty_series() {
    let (_dir, conn) = new_db();
    let id = insert(&conn, &Seed::new("yoga", utc("2019-03-01 08:00"), 0));
    let series = get_series(&conn, id, opts(Some(1000), true)).unwrap();
    assert_eq!(series.sample_count, 0);
    assert!(series.time.is_empty());
    assert_eq!(series.lat, Some(Vec::new()));
    assert_eq!(series.bounds, None);
}

#[test]
fn unknown_activity_is_not_found() {
    let (_dir, conn) = new_db();
    let err = get_series(&conn, 7, opts(None, false)).unwrap_err();
    assert_eq!(err.kind(), "not_found");
}

#[test]
fn damaged_stream_data_is_an_error() {
    let (_dir, conn, id, _) = seeded(5, false);
    conn.execute(
        "UPDATE streams SET data = x'00ff' WHERE activity_id = ?1",
        [id],
    )
    .unwrap();
    assert!(get_series(&conn, id, opts(None, false)).is_err());
}

#[test]
fn options_json_defaults_and_typescript_optional_positions() {
    let parsed: SeriesOptions = serde_json::from_str("{}").unwrap();
    assert_eq!(parsed, SeriesOptions::default());
    let parsed: SeriesOptions =
        serde_json::from_str(r#"{"maxPoints":1000,"includePositions":true}"#).unwrap();
    assert_eq!(parsed, opts(Some(1000), true));
    let decl = Series::decl(&ts_rs::Config::default());
    assert!(decl.contains("lat?:"), "{decl}");
    assert!(decl.contains("bounds?:"), "{decl}");
}
