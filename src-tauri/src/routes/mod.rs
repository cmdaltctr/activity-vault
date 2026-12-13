//! Online route snapping through FOSSGIS Valhalla (saved-routes design D1, D7, ADR-023).
//!
//! Only the requested waypoints leave the Mac. Every request goes through the shared
//! cross-process throttle ([`crate::net_throttle::FileThrottle`]), and every failure maps
//! to a fixed plain message that never holds the upstream body or a coordinate.

pub mod valhalla;

#[cfg(test)]
pub(crate) mod fake_http;

/// The FOSSGIS Valhalla `/route` endpoint (free, no key; TDR-019).
pub const VALHALLA_ROUTE_URL: &str = "https://valhalla1.openstreetmap.de/route";

/// Upstream routing URL, overridable in tests to point at a local mock server.
#[derive(Debug, Clone)]
pub struct RoutingEndpoints {
    /// Full URL of the Valhalla `/route` endpoint.
    pub valhalla_route_url: String,
}

impl Default for RoutingEndpoints {
    fn default() -> Self {
        Self {
            valhalla_route_url: VALHALLA_ROUTE_URL.to_owned(),
        }
    }
}
