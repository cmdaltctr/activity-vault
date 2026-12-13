//! Photon geocoder client with a cross-process >= 1 req/s throttle and strict query-only
//! privacy (task 3.1, design D2, ADR-013; saved-routes design D7).

use reqwest::{Client, StatusCode};
use vault_core::Error;
use vault_core::maps::photon::{
    PlaceMatch, PlaceResult, parse_photon_places, parse_photon_response,
};

use crate::net_throttle::FileThrottle;

/// Queries Photon for places matching `query`, with an offline-pack size estimate for
/// each (Offline maps page). Sends only `q` and `limit=6`; never sends GPS coordinates,
/// profile names or watch serials.
///
/// # Errors
/// [`Error::Network`] when offline, rate-limited (`429`), or upstream fails;
/// [`Error::Io`] when the throttle file cannot be used.
pub async fn search_places(
    client: &Client,
    throttle: &FileThrottle,
    base_url: &str,
    query: &str,
) -> Result<Vec<PlaceResult>, Error> {
    match fetch(client, throttle, base_url, query).await? {
        Some(body) => parse_photon_response(&body),
        None => Ok(Vec::new()),
    }
}

/// Queries Photon for public places matching `query` (MCP `search_places`): each match
/// has its point and, only when Photon sends one, its real extent. Same privacy and
/// throttle as [`search_places`].
///
/// # Errors
/// As [`search_places`].
pub async fn search_place_matches(
    client: &Client,
    throttle: &FileThrottle,
    base_url: &str,
    query: &str,
) -> Result<Vec<PlaceMatch>, Error> {
    match fetch(client, throttle, base_url, query).await? {
        Some(body) => parse_photon_places(&body),
        None => Ok(Vec::new()),
    }
}

/// The Photon response body for a trimmed, non-empty `query`; `None` for a blank query
/// (no request is sent).
async fn fetch(
    client: &Client,
    throttle: &FileThrottle,
    base_url: &str,
    query: &str,
) -> Result<Option<String>, Error> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    let url = reqwest::Url::parse_with_params(base_url, &[("q", trimmed), ("limit", "6")])
        .map_err(|_| Error::InvalidInput("Invalid place search endpoint URL.".into()))?;
    throttle.wait_turn().await?;

    let response = client
        .get(url)
        .send()
        .await
        .map_err(|_| {
            Error::Network(
                "Could not reach the place search service. Check your internet connection and try again."
                    .into(),
            )
        })?;

    match response.status() {
        StatusCode::OK => response.text().await.map(Some).map_err(|_| {
            Error::Network("Place search response could not be read. Try again later.".into())
        }),
        StatusCode::TOO_MANY_REQUESTS => Err(Error::Network(
            "Place search is temporarily rate-limited. Wait a few seconds and try again.".into(),
        )),
        _ => Err(Error::Network(
            "Place search is unavailable right now. Try again later.".into(),
        )),
    }
}

#[cfg(test)]
mod tests {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};
    use std::thread;
    use std::time::Duration;

    use super::*;
    use crate::maps::{USER_AGENT, build_http_client};
    use crate::net_throttle::test_support::ThrottleDir;

    fn spawn_one_shot_http(status: &str, body: &str) -> (String, Arc<Mutex<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let captured = Arc::new(Mutex::new(String::new()));
        let captured_clone = Arc::clone(&captured);
        let status = status.to_owned();
        let body = body.to_owned();
        thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut buf = [0_u8; 4096];
                let n = stream.read(&mut buf).unwrap_or(0);
                *captured_clone.lock().unwrap() = String::from_utf8_lossy(&buf[..n]).into_owned();
                let resp = format!(
                    "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(resp.as_bytes());
            }
        });
        (format!("http://{addr}/api/"), captured)
    }

    #[tokio::test]
    async fn search_sends_only_query_text_and_clean_user_agent() {
        let body = r#"{
            "type": "FeatureCollection",
            "features": [{
                "type": "Feature",
                "geometry": { "type": "Point", "coordinates": [-3.1883, 55.9533] },
                "properties": {
                    "name": "Edinburgh",
                    "state": "Scotland",
                    "country": "United Kingdom",
                    "extent": [-3.40, 56.00, -3.05, 55.87]
                }
            }]
        }"#;
        let (url, captured) = spawn_one_shot_http("200 OK", body);
        let client = build_http_client().unwrap();
        let dir = ThrottleDir::new();
        let throttle = dir.throttle("photon.throttle", Duration::from_millis(1));
        let results = search_places(&client, &throttle, &url, "  Edinburgh  ")
            .await
            .unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].name, "Edinburgh");

        let req = captured.lock().unwrap().clone();
        let first_line = req.lines().next().unwrap_or("");
        assert!(first_line.starts_with("GET /api/?q=Edinburgh&limit=6 HTTP/"));
        assert!(!first_line.contains("lat="));
        assert!(!first_line.contains("lon="));
        assert!(
            req.to_ascii_lowercase()
                .contains(&USER_AGENT.to_ascii_lowercase())
        );
    }

    #[tokio::test]
    async fn search_handles_rate_limit_and_empty_query() {
        let client = build_http_client().unwrap();
        let dir = ThrottleDir::new();
        let throttle = dir.throttle("photon.throttle", Duration::from_millis(1));
        assert!(
            search_places(&client, &throttle, "http://127.0.0.1:1/api/", "   ")
                .await
                .unwrap()
                .is_empty()
        );

        let (url, _) = spawn_one_shot_http("429 Too Many Requests", "{}");
        let err = search_places(&client, &throttle, &url, "London")
            .await
            .unwrap_err();
        assert_eq!(err.kind(), "network");
        assert!(err.to_string().contains("rate-limited"));
    }

    #[tokio::test]
    async fn place_matches_carry_the_point_and_only_a_real_extent() {
        let body = r#"{
            "type": "FeatureCollection",
            "features": [{
                "type": "Feature",
                "geometry": { "type": "Point", "coordinates": [-0.1657, 51.5073] },
                "properties": { "name": "Hyde Park", "city": "London", "country": "United Kingdom" }
            }]
        }"#;
        let (url, captured) = spawn_one_shot_http("200 OK", body);
        let client = build_http_client().unwrap();
        let dir = ThrottleDir::new();
        let throttle = dir.throttle("photon.throttle", Duration::from_millis(1));
        let places = search_place_matches(&client, &throttle, &url, "Hyde Park London")
            .await
            .unwrap();
        assert_eq!(places.len(), 1);
        assert_eq!(places[0].name, "Hyde Park");
        assert!((places[0].lat - 51.5073).abs() < 1e-9);
        assert!((places[0].lon + 0.1657).abs() < 1e-9);
        assert!(places[0].bounds.is_none());
        let req = captured.lock().unwrap().clone();
        assert!(
            req.starts_with("GET /api/?q=Hyde+Park+London&limit=6 HTTP/"),
            "{req}"
        );
    }

    #[tokio::test]
    async fn searches_share_the_file_throttle() {
        let dir = ThrottleDir::new();
        let gap = Duration::from_millis(80);
        let client = build_http_client().unwrap();
        let start = std::time::Instant::now();
        for _ in 0..2 {
            let (url, _) = spawn_one_shot_http("200 OK", r#"{"features":[]}"#);
            let throttle = dir.throttle("photon.throttle", gap);
            search_places(&client, &throttle, &url, "London")
                .await
                .unwrap();
        }
        assert!(start.elapsed() + Duration::from_millis(5) >= gap);
    }
}
