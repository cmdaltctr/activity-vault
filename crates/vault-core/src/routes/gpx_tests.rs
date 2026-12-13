use super::*;

fn gpx(body: &str) -> String {
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="synthetic" xmlns="http://www.topografix.com/GPX/1/1">{body}</gpx>"#
    )
}

const TRACK: &str = r#"
<metadata><name>Meta Name</name></metadata>
<trk><name>Ridge Loop</name><type>trail_running</type>
  <trkseg>
    <trkpt lat="10.0" lon="20.0"><ele>100.5</ele></trkpt>
    <trkpt lat="10.001" lon="20.0"><ele>-32768</ele></trkpt>
  </trkseg>
  <trkseg>
    <trkpt lat=" 10.002 " lon="20.001"></trkpt>
  </trkseg>
</trk>
<rte><rtept lat="1" lon="1"/><rtept lat="2" lon="2"/></rte>"#;

#[test]
fn reads_all_track_segments_in_order_with_optional_elevation() {
    let parsed = parse_gpx(gpx(TRACK).as_bytes(), Some("file")).unwrap();
    assert_eq!(parsed.name, "Ridge Loop");
    assert_eq!(parsed.sport, "running");
    assert_eq!(
        parsed.points,
        vec![
            RoutePointInput {
                lat: 10.0,
                lon: 20.0,
                altitude_m: Some(100.5)
            },
            RoutePointInput {
                lat: 10.001,
                lon: 20.0,
                altitude_m: None
            },
            RoutePointInput {
                lat: 10.002,
                lon: 20.001,
                altitude_m: None
            },
        ]
    );
}

#[test]
fn falls_back_to_route_points_and_names() {
    let body = r#"<metadata><name>Café du Parc — very long name</name></metadata>
<rte><name>   </name><rtept lat="1" lon="2"><ele>5</ele></rtept><rtept lat="1.5" lon="2"/></rte>"#;
    let parsed = parse_gpx(gpx(body).as_bytes(), None).unwrap();
    assert_eq!(parsed.points.len(), 2);
    assert_eq!(parsed.points[0].altitude_m, Some(5.0));
    assert_eq!(parsed.name, "Caf du Parc ver");
    assert_eq!(parsed.sport, "generic");

    let unnamed = r#"<rte><rtept lat="1" lon="2"/><rtept lat="1.5" lon="2"/></rte>"#;
    let from_stem = parse_gpx(gpx(unnamed).as_bytes(), Some("Sunday_ride 2026")).unwrap();
    assert_eq!(from_stem.name, "Sunday_ride 202");
    let fallback = parse_gpx(gpx(unnamed).as_bytes(), Some("ééé")).unwrap();
    assert_eq!(fallback.name, FALLBACK_ROUTE_NAME);
    let none = parse_gpx(gpx(unnamed).as_bytes(), None).unwrap();
    assert_eq!(none.name, "Imported Route");
}

#[test]
fn track_type_maps_to_a_route_sport() {
    for (kind, sport) in [
        ("Cycling", "cycling"),
        ("hiking", "hiking"),
        ("kayak", "generic"),
    ] {
        let body = format!(
            r#"<trk><type>{kind}</type><trkseg><trkpt lat="1" lon="1"/><trkpt lat="1.1" lon="1"/></trkseg></trk>"#
        );
        assert_eq!(parse_gpx(gpx(&body).as_bytes(), None).unwrap().sport, sport);
    }
}

#[test]
fn name_sanitising_keeps_printable_ascii_and_collapses_spaces() {
    assert_eq!(sanitise_route_name("  a \t\n b  ").as_deref(), Some("a b"));
    assert_eq!(
        sanitise_route_name("123456789012345678").as_deref(),
        Some("123456789012345")
    );
    // Cut at 15 then trim, so no trailing space.
    assert_eq!(
        sanitise_route_name("12345678901234 6").as_deref(),
        Some("12345678901234")
    );
    assert_eq!(sanitise_route_name("~!").as_deref(), Some("~!"));
    assert_eq!(sanitise_route_name("ü\u{7f}"), None);
    assert_eq!(sanitise_route_name(""), None);
}

fn assert_refused(bytes: &[u8], text: &str) {
    let err = parse_gpx(bytes, None).unwrap_err();
    assert!(
        matches!(&err, Error::InvalidInput(m) if m.contains(text)),
        "{err:?} should mention {text}"
    );
}

#[test]
fn damaged_empty_oversized_and_dtd_files_are_refused() {
    assert_refused(b"<gpx><trk>", "not a readable GPX");
    assert_refused(b"\xff\xfe<gpx/>", "not a readable GPX");
    assert_refused(b"<kml></kml>", "not a readable GPX");
    let dtd = r#"<?xml version="1.0"?><!DOCTYPE gpx [<!ENTITY x "y">]><gpx><rte><rtept lat="1" lon="1"/><rtept lat="2" lon="2"/></rte></gpx>"#;
    assert_refused(dtd.as_bytes(), "not a readable GPX");
    assert_refused(gpx("").as_bytes(), "fewer than 2");
    assert_refused(
        gpx(r#"<trk><trkseg><trkpt lat="1" lon="1"/></trkseg></trk>"#).as_bytes(),
        "fewer than 2",
    );
    for bad in [
        r#"<trkpt lat="91" lon="1"/>"#,
        r#"<trkpt lat="1" lon="-181"/>"#,
        r#"<trkpt lat="x" lon="1"/>"#,
        r#"<trkpt lon="1"/>"#,
        r#"<trkpt lat="NaN" lon="1"/>"#,
    ] {
        let body = format!(r#"<trk><trkseg><trkpt lat="1" lon="1"/>{bad}</trkseg></trk>"#);
        assert_refused(gpx(&body).as_bytes(), "out-of-range position");
    }

    // The spec cap is 10 MiB; spelled out so a wrong constant fails here.
    let ten_mib = 10 * 1024 * 1024;
    let mut big = gpx(TRACK).into_bytes();
    big.resize(ten_mib + 1, b' ');
    assert_refused(&big, "larger than 10 MB");
    // Exactly 10 MB is still parsed (trailing whitespace after the root is allowed).
    big.truncate(ten_mib);
    assert_eq!(parse_gpx(&big, None).unwrap().points.len(), 3);
}
