use super::*;

fn edinburgh_bbox() -> Bbox {
    Bbox {
        min_lon: -3.30,
        min_lat: 55.89,
        max_lon: -3.10,
        max_lat: 55.99,
    }
}

#[test]
fn lon_lat_to_tile_matches_known_slippy_coordinates() {
    assert_eq!(lon_lat_to_tile(0.0, 0.0, 0), TileCoord { z: 0, x: 0, y: 0 });
    // Edinburgh (55.9533, -3.1883) at z14: x=8046, y=5105
    let ed = lon_lat_to_tile(-3.1883, 55.9533, 14);
    assert_eq!(ed.z, 14);
    assert_eq!(ed.x, 8046);
    assert_eq!(ed.y, 5105);
    // Antimeridian and poles clamp cleanly without overflow
    let nw = lon_lat_to_tile(-180.0, 89.0, 4);
    assert_eq!(nw, TileCoord { z: 4, x: 0, y: 0 });
    let se = lon_lat_to_tile(180.0, -89.0, 4);
    assert_eq!(se, TileCoord { z: 4, x: 15, y: 15 });
}

#[test]
fn tms_y_flips_axis_for_mbtiles() {
    assert_eq!(TileCoord { z: 0, x: 0, y: 0 }.tms_y(), 0);
    assert_eq!(TileCoord { z: 1, x: 0, y: 0 }.tms_y(), 1);
    assert_eq!(TileCoord { z: 1, x: 0, y: 1 }.tms_y(), 0);
    assert_eq!(
        TileCoord {
            z: 14,
            x: 8046,
            y: 5090
        }
        .tms_y(),
        16383 - 5090
    );
}

#[test]
fn tile_ranges_include_overview_margin_and_exact_high_zooms() {
    let bbox = edinburgh_bbox();
    let ranges = tile_ranges_for_bbox(&bbox, MAX_ZOOM).unwrap();
    assert_eq!(ranges.len(), 15);
    assert_eq!(ranges[0].count(), 1);
    // z=5 has a 1-tile pad around the city tile (at least 3x3 = 9 tiles)
    assert!(ranges[5].count() >= 9);
    // z=14 has exact bbox corners without extra padding
    let nw14 = lon_lat_to_tile(bbox.min_lon, bbox.max_lat, 14);
    let se14 = lon_lat_to_tile(bbox.max_lon, bbox.min_lat, 14);
    assert_eq!(ranges[14].x_min, nw14.x);
    assert_eq!(ranges[14].x_max, se14.x);
    assert_eq!(ranges[14].y_min, nw14.y);
    assert_eq!(ranges[14].y_max, se14.y);
}

#[test]
fn enumerate_tiles_matches_estimate_count_for_city() {
    let bbox = edinburgh_bbox();
    let est = estimate_pack(&bbox, MAX_ZOOM).unwrap();
    assert!(!est.exceeds_cap);
    assert!(est.area_km2 > 100.0 && est.area_km2 < 200.0);
    let tiles = enumerate_tiles(&bbox, MAX_ZOOM).unwrap();
    assert_eq!(tiles.len() as u64, est.tile_count);
    assert_eq!(ESTIMATED_OVERHEAD_BYTES, 1_048_576);
    assert_eq!(
        est.estimated_bytes,
        est.tile_count * ESTIMATED_BYTES_PER_TILE + ESTIMATED_OVERHEAD_BYTES
    );
}

#[test]
fn pack_cap_refuses_oversized_region_and_allows_boundary() {
    let huge = Bbox {
        min_lon: -6.0,
        min_lat: 50.0,
        max_lon: 2.0,
        max_lat: 59.0,
    };
    let est = estimate_pack(&huge, MAX_ZOOM).unwrap();
    assert!(est.exceeds_cap);
    assert!(est.estimated_bytes > MAX_PACK_BYTES);
    let err = enumerate_tiles(&huge, MAX_ZOOM).unwrap_err();
    assert_eq!(err.kind(), "invalid_input");
    let msg = err.to_string();
    let expected_mb = format!("about {:.0} MB", (est.estimated_bytes as f64) / 1_048_576.0);
    assert!(msg.contains(&expected_mb), "unexpected message: {msg}");
    assert!(msg.contains("250 MB"));

    assert!(ensure_within_pack_cap(MAX_PACK_BYTES).is_ok());
    assert!(ensure_within_pack_cap(MAX_PACK_BYTES + 1).is_err());
}

#[test]
fn rejects_invalid_bbox_and_zoom() {
    let cases = [
        Bbox {
            min_lon: 2.0,
            min_lat: 50.0,
            max_lon: 1.0,
            max_lat: 51.0,
        },
        Bbox {
            min_lon: 0.0,
            min_lat: 52.0,
            max_lon: 1.0,
            max_lat: 51.0,
        },
        Bbox {
            min_lon: -181.0,
            min_lat: 0.0,
            max_lon: 0.0,
            max_lat: 10.0,
        },
        Bbox {
            min_lon: 0.0,
            min_lat: 0.0,
            max_lon: 181.0,
            max_lat: 10.0,
        },
        Bbox {
            min_lon: 0.0,
            min_lat: -91.0,
            max_lon: 1.0,
            max_lat: 10.0,
        },
        Bbox {
            min_lon: 0.0,
            min_lat: 0.0,
            max_lon: 1.0,
            max_lat: 91.0,
        },
        Bbox {
            min_lon: f64::NAN,
            min_lat: 0.0,
            max_lon: 1.0,
            max_lat: 1.0,
        },
    ];
    for bad in cases {
        assert!(tile_ranges_for_bbox(&bad, 14).is_err());
    }
    assert!(tile_ranges_for_bbox(&edinburgh_bbox(), 15).is_err());
    let world = Bbox {
        min_lon: -180.0,
        min_lat: -90.0,
        max_lon: 180.0,
        max_lat: 90.0,
    };
    assert!(world.validate().is_ok());
    let point = Bbox {
        min_lon: -3.2,
        min_lat: 55.9,
        max_lon: -3.2,
        max_lat: 55.9,
    };
    assert!(point.validate().is_ok());

    let ed = edinburgh_bbox();
    assert!(!ed.covers(&Bbox {
        min_lon: -3.40,
        ..ed
    }));
    assert!(!ed.covers(&Bbox {
        max_lon: -3.00,
        ..ed
    }));
    assert!(!ed.covers(&Bbox {
        min_lat: 55.80,
        ..ed
    }));
    assert!(!ed.covers(&Bbox {
        max_lat: 56.10,
        ..ed
    }));
}

#[test]
fn padded_route_bbox_expands_around_route_and_rejects_empty() {
    assert!(padded_route_bbox(&[], 5.0).is_err());
    assert!(padded_route_bbox(&[(-3.2, 55.95)], -1.0).is_err());
    assert!(padded_route_bbox(&[(-3.2, 55.95)], f64::NAN).is_err());
    assert!(padded_route_bbox(&[(f64::NAN, 55.95)], 5.0).is_err());
    assert!(padded_route_bbox(&[(-3.2, f64::NAN)], 5.0).is_err());

    let exact = padded_route_bbox(&[(-3.20, 55.94), (-3.15, 55.96)], 0.0).unwrap();
    assert_eq!(exact.min_lon, -3.20);
    assert_eq!(exact.max_lon, -3.15);

    let pts = [(-3.20, 55.94), (-3.15, 55.96)];
    let padded = padded_route_bbox(&pts, DEFAULT_ROUTE_PADDING_KM).unwrap();
    assert!(padded.min_lon < -3.20);
    assert!(padded.max_lon > -3.15);
    assert!(padded.min_lat < 55.94);
    assert!(padded.max_lat > 55.96);
    assert!(padded.contains_point(-3.20, 55.94));
    assert!(padded.contains_point(-3.15, 55.96));
    assert!(padded.covers(&Bbox {
        min_lon: -3.20,
        min_lat: 55.94,
        max_lon: -3.15,
        max_lat: 55.96,
    }));
    assert!(!padded.contains_point(-10.0, 55.95));
}

#[test]
fn square_bbox_around_builds_15km_box_and_rejects_invalid() {
    let sq = square_bbox_around(-3.1883, 55.9533, 15.0).unwrap();
    assert!(sq.contains_point(-3.1883, 55.9533));
    assert!((sq.area_km2() - 225.0).abs() < 2.0);
    assert!(square_bbox_around(-3.1883, 55.9533, 0.0).is_err());
    assert!(square_bbox_around(-3.1883, 55.9533, f64::NAN).is_err());
    assert!(square_bbox_around(f64::NAN, 55.9533, 15.0).is_err());
    assert!(square_bbox_around(-3.1883, f64::NAN, 15.0).is_err());
    assert!(square_bbox_around(-200.0, 55.9533, 15.0).is_err());
    assert!(square_bbox_around(-3.1883, 95.0, 15.0).is_err());
}
