//! Photon geocoder client with >= 1 req/s throttling and strict query-only privacy
//! (task 3.1, design D2, ADR-013).

use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

use reqwest::{Client, StatusCode};
use vault_core::Error;
use vault_core::maps::photon::{PlaceResult, parse_photon_response};

/// Minimum interval between outbound Photon search calls (1 request per second).
pub const MIN_PHOTON_INTERVAL: Duration = Duration::from_secs(1);

/// Rate limiter that reserves slots without holding a mutex across `.await`.
pub struct PhotonThrottle {
    min_gap: Duration,
    last_call: Mutex<Option<Instant>>,
}

impl PhotonThrottle {
    /// Creates a throttle with `min_gap` between requests.
    pub fn new(min_gap: Duration) -> Self {
        Self {
            min_gap,
            last_call: Mutex::new(None),
        }
    }

    /// Waits until the next Photon request slot is available.
    pub async fn wait_turn(&self) {
        let wait = {
            let mut guard = self
                .last_call
                .lock()
                .unwrap_or_else(PoisonError::into_inner);
            let now = Instant::now();
            let next_allowed = guard.map_or(now, |prev| prev + self.min_gap);
            let target = next_allowed.max(now);
            *guard = Some(target);
            target.saturating_duration_since(now)
        };
        if !wait.is_zero() {
            tokio::time::sleep(wait).await;
        }
    }
}

impl Default for PhotonThrottle {
    fn default() -> Self {
        Self::new(MIN_PHOTON_INTERVAL)
    }
}

/// Queries Photon for places matching `query`. Sends only `q` and `limit=6`; never sends
/// GPS coordinates, profile names or watch serials.
///
/// # Errors
/// [`Error::Network`] when offline, rate-limited (`429`), or upstream fails.
pub async fn search_places(
    client: &Client,
    throttle: &PhotonThrottle,
    base_url: &str,
    query: &str,
) -> Result<Vec<PlaceResult>, Error> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    throttle.wait_turn().await;

    let url = reqwest::Url::parse_with_params(base_url, &[("q", trimmed), ("limit", "6")])
        .map_err(|_| Error::InvalidInput("Invalid place search endpoint URL.".into()))?;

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
        StatusCode::OK => {
            let body = response.text().await.map_err(|_| {
                Error::Network("Place search response could not be read. Try again later.".into())
            })?;
            parse_photon_response(&body)
        }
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

    use super::*;
    use crate::maps::{USER_AGENT, build_http_client};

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
        let throttle = PhotonThrottle::new(Duration::from_millis(1));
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
        let throttle = PhotonThrottle::new(Duration::from_millis(1));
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
    async fn throttle_spaces_consecutive_requests() {
        let throttle = PhotonThrottle::new(Duration::from_millis(80));
        let start = Instant::now();
        throttle.wait_turn().await;
        throttle.wait_turn().await;
        assert!(start.elapsed() >= Duration::from_millis(70));
    }
}
