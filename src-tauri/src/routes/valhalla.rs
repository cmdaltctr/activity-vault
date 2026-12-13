//! HTTP client for the FOSSGIS Valhalla `/route` endpoint (task 3.2, design D1, TDR-019).
//!
//! The request body comes from vault-core, which validates the waypoints first, so an
//! invalid request never reaches the network. Replies are parsed by vault-core. Errors are
//! fixed plain messages: the upstream body (which can echo coordinates) is never returned
//! or logged.

use reqwest::header::CONTENT_TYPE;
use reqwest::{Client, StatusCode};
use serde_json::Value;
use vault_core::Error;
use vault_core::routes::valhalla::{build_route_request, parse_route_response, routing_error};
use vault_core::routes::{HillPreference, RouteWaypoint, RoutedTrack};

use crate::net_throttle::FileThrottle;

/// Voluntary client identification header requested by the Valhalla maintainers.
pub const CLIENT_ID_HEADER: &str = "X-Client-Id";

/// Value of [`CLIENT_ID_HEADER`].
pub const CLIENT_ID: &str = "activity-vault.desktop";

/// Snaps `waypoints` to OpenStreetMap paths for `sport` with the given hill preference.
/// The waypoints and sport are checked before any request is sent.
///
/// # Errors
/// [`Error::InvalidInput`] for invalid waypoints or sport (no request sent); else as
/// [`post_route`].
pub async fn route_waypoints(
    client: &Client,
    throttle: &FileThrottle,
    url: &str,
    waypoints: &[RouteWaypoint],
    sport: &str,
    hills: HillPreference,
) -> Result<RoutedTrack, Error> {
    let request = build_route_request(waypoints, sport, hills)?;
    post_route(client, throttle, url, &request).await
}

/// Sends a prepared `/route` request body after waiting for the shared throttle, and
/// parses the reply.
///
/// # Errors
/// [`Error::Network`] with a fixed plain message when the service cannot be reached, times
/// out, refuses the route, is busy or unavailable, or replies with something unexpected;
/// [`Error::Io`] when the throttle file cannot be used.
pub async fn post_route(
    client: &Client,
    throttle: &FileThrottle,
    url: &str,
    request: &Value,
) -> Result<RoutedTrack, Error> {
    let body = serde_json::to_vec(request).map_err(|_| unexpected())?;
    throttle.wait_turn().await?;
    let response = client
        .post(url)
        .header(CONTENT_TYPE, "application/json")
        .header(CLIENT_ID_HEADER, CLIENT_ID)
        .body(body)
        .send()
        .await
        .map_err(|err| send_error(&err))?;
    let status = response.status();
    match status {
        StatusCode::OK => {
            let text = response.text().await.map_err(|_| unexpected())?;
            parse_route_response(&text)
        }
        StatusCode::BAD_REQUEST | StatusCode::UNPROCESSABLE_ENTITY => {
            // Only the numeric error code is read; the body is dropped here.
            let text = response.text().await.unwrap_or_default();
            Err(routing_error(&text))
        }
        StatusCode::TOO_MANY_REQUESTS => Err(Error::Network(
            "The routing service is busy. Wait a few seconds and try again.".into(),
        )),
        _ => Err(Error::Network(
            "The routing service is unavailable right now. Try again later.".into(),
        )),
    }
}

fn send_error(err: &reqwest::Error) -> Error {
    if err.is_timeout() {
        Error::Network("The routing service did not answer in time. Try again later.".into())
    } else {
        Error::Network(
            "Could not reach the routing service. Check your internet connection and try again."
                .into(),
        )
    }
}

fn unexpected() -> Error {
    Error::Network("The routing service returned an unexpected response. Try again later.".into())
}

#[cfg(test)]
#[path = "valhalla_tests.rs"]
mod tests;
