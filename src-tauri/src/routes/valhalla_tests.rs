//! Valhalla client tests against a local fake server (task 3.2). No real request is sent.

use std::time::{Duration, Instant};

use super::*;
use crate::maps::{USER_AGENT, build_http_client};
use crate::net_throttle::test_support::ThrottleDir;
use crate::routes::fake_http::{
    FakeServer, PARK_PATH, assert_no_connection, silent_listener, valhalla_reply,
};

/// Waypoints at the two ends of [`PARK_PATH`].
fn waypoints() -> Vec<RouteWaypoint> {
    [PARK_PATH[0], PARK_PATH[3]]
        .iter()
        .map(|&(lat, lon)| RouteWaypoint { lat, lon })
        .collect()
}

/// Rising elevation samples every 30 m over the 300 m park path.
fn rising() -> Vec<Option<f64>> {
    (0..=10).map(|i| Some(20.0 + f64::from(i))).collect()
}

async fn route(server_base: &str, throttle: &FileThrottle) -> Result<RoutedTrack, Error> {
    let client = build_http_client().unwrap();
    route_waypoints(
        &client,
        throttle,
        &format!("{server_base}/route"),
        &waypoints(),
        "walking",
        HillPreference::Flat,
    )
    .await
}

#[tokio::test]
async fn a_route_is_posted_with_the_client_headers_and_parsed() {
    let server = FakeServer::start(vec![("200 OK", valhalla_reply(&PARK_PATH, &rising()))]);
    let dir = ThrottleDir::new();
    let throttle = dir.throttle("valhalla.throttle", Duration::from_millis(1));
    let track = route(&server.base, &throttle).await.unwrap();
    assert_eq!(track.points.len(), 4);
    assert!(track.elevation_available);
    assert!(track.points.iter().all(|p| p.altitude_m.is_some()));

    let request = server.requests().remove(0);
    let lower = request.to_ascii_lowercase();
    assert!(request.starts_with("POST /route HTTP/1.1"), "{request}");
    assert!(lower.contains("x-client-id: activity-vault.desktop"));
    assert!(lower.contains(&format!("user-agent: {}", USER_AGENT.to_ascii_lowercase())));
    assert!(lower.contains("content-type: application/json"));
    let body = &request[request.find("\r\n\r\n").unwrap() + 4..];
    let sent: Value = serde_json::from_str(body).unwrap();
    let expected = build_route_request(&waypoints(), "walking", HillPreference::Flat).unwrap();
    assert_eq!(sent, expected);
}

#[tokio::test]
async fn null_elevation_still_gives_a_route_without_altitudes() {
    let server = FakeServer::start(vec![("200 OK", valhalla_reply(&PARK_PATH, &[None; 11]))]);
    let dir = ThrottleDir::new();
    let throttle = dir.throttle("valhalla.throttle", Duration::from_millis(1));
    let track = route(&server.base, &throttle).await.unwrap();
    assert_eq!(track.points.len(), 4);
    assert!(!track.elevation_available);
    assert!(track.points.iter().all(|p| p.altitude_m.is_none()));
}

#[tokio::test]
async fn upstream_failures_give_fixed_messages_without_coordinates() {
    let echo = r#"{"error_code":171,"error":"No suitable edges near location 51.507312,-0.166045","status_code":400}"#;
    let server = FakeServer::start(vec![
        ("400 Bad Request", echo.to_owned()),
        (
            "400 Bad Request",
            r#"{"error":"51.507312,-0.166045 broke"}"#.to_owned(),
        ),
        ("429 Too Many Requests", echo.to_owned()),
        ("500 Internal Server Error", echo.to_owned()),
        (
            "200 OK",
            r#"{"unexpected":"51.507312,-0.166045"}"#.to_owned(),
        ),
    ]);
    let dir = ThrottleDir::new();
    let throttle = dir.throttle("valhalla.throttle", Duration::from_millis(1));
    let expected = [
        "A waypoint is too far from any path. Move the waypoints onto or near paths.",
        "The routing service could not plan this route. Try again later.",
        "The routing service is busy. Wait a few seconds and try again.",
        "The routing service is unavailable right now. Try again later.",
        "The routing service returned an unexpected response. Try again later.",
    ];
    for message in expected {
        let err = route(&server.base, &throttle).await.unwrap_err();
        assert_eq!(err.kind(), "network");
        assert_eq!(err.to_string(), message);
        assert!(!err.to_string().contains("51.5"));
        assert!(!err.to_string().contains("-0.16"));
    }
    assert_eq!(server.requests().len(), 5);
}

#[tokio::test]
async fn an_unreachable_service_gives_a_plain_message() {
    let (listener, base) = silent_listener();
    drop(listener);
    let dir = ThrottleDir::new();
    let throttle = dir.throttle("valhalla.throttle", Duration::from_millis(1));
    let err = route(&base, &throttle).await.unwrap_err();
    assert_eq!(
        err.to_string(),
        "Could not reach the routing service. Check your internet connection and try again."
    );
}

#[tokio::test]
async fn an_unprocessable_reply_gives_a_fixed_message_without_coordinates() {
    let echo = r#"{"error_code":442,"error":"No path could be found near 51.507312,-0.166045","status_code":422}"#;
    let server = FakeServer::start(vec![
        ("422 Unprocessable Entity", echo.to_owned()),
        (
            "422 Unprocessable Entity",
            r#"{"error":"51.507312,-0.166045 broke"}"#.to_owned(),
        ),
    ]);
    let dir = ThrottleDir::new();
    let throttle = dir.throttle("valhalla.throttle", Duration::from_millis(1));
    let expected = [
        "No path connects these waypoints. Try moving them.",
        "The routing service could not plan this route. Try again later.",
    ];
    for message in expected {
        let err = route(&server.base, &throttle).await.unwrap_err();
        assert_eq!(err.kind(), "network");
        assert_eq!(err.to_string(), message);
        assert!(!err.to_string().contains("51.5"));
        assert!(!err.to_string().contains("-0.16"));
    }
}

#[tokio::test]
async fn a_service_that_never_replies_gives_a_plain_timeout_message() {
    // The listener accepts connections at the OS level but never answers.
    let (listener, base) = silent_listener();
    let client = reqwest::Client::builder()
        .timeout(Duration::from_millis(200))
        .build()
        .unwrap();
    let dir = ThrottleDir::new();
    let throttle = dir.throttle("valhalla.throttle", Duration::from_millis(1));
    let started = Instant::now();
    let err = route_waypoints(
        &client,
        &throttle,
        &format!("{base}/route"),
        &waypoints(),
        "walking",
        HillPreference::Flat,
    )
    .await
    .unwrap_err();
    assert!(started.elapsed() < Duration::from_secs(5));
    assert_eq!(err.kind(), "network");
    assert_eq!(
        err.to_string(),
        "The routing service did not answer in time. Try again later."
    );
    assert!(!err.to_string().contains("51.5"));
    assert!(!err.to_string().contains("-0.16"));
    drop(listener);
}

#[tokio::test]
async fn invalid_waypoints_are_refused_before_any_request() {
    let (listener, base) = silent_listener();
    let dir = ThrottleDir::new();
    let throttle = dir.throttle("valhalla.throttle", Duration::from_millis(1));
    let client = build_http_client().unwrap();
    let eleven: Vec<RouteWaypoint> = (0..11)
        .map(|i| RouteWaypoint {
            lat: 51.5 + f64::from(i) * 0.001,
            lon: -0.166,
        })
        .collect();
    let err = route_waypoints(
        &client,
        &throttle,
        &format!("{base}/route"),
        &eleven,
        "walking",
        HillPreference::Balanced,
    )
    .await
    .unwrap_err();
    assert_eq!(err.kind(), "invalid_input");
    let err = route_waypoints(
        &client,
        &throttle,
        &format!("{base}/route"),
        &waypoints(),
        "swimming",
        HillPreference::Balanced,
    )
    .await
    .unwrap_err();
    assert_eq!(err.kind(), "invalid_input");
    assert_no_connection(&listener);
    assert!(!dir.0.join("valhalla.throttle").exists(), "no slot taken");
}

#[tokio::test]
async fn consecutive_routes_are_spaced_by_the_throttle() {
    let reply = valhalla_reply(&PARK_PATH, &rising());
    let server = FakeServer::start(vec![("200 OK", reply.clone()), ("200 OK", reply)]);
    let dir = ThrottleDir::new();
    let gap = Duration::from_millis(120);
    let start = Instant::now();
    for _ in 0..2 {
        // A new instance each time: the spacing comes from the shared file.
        let throttle = dir.throttle("valhalla.throttle", gap);
        route(&server.base, &throttle).await.unwrap();
    }
    assert!(start.elapsed() + Duration::from_millis(5) >= gap);
    assert_eq!(server.requests().len(), 2);
}
