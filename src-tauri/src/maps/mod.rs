//! Offline map place search (Photon) and bounded PMTiles pack downloader (tasks 3.1, 3.2,
//! ADR-013). All map HTTP requests run here in Rust, keeping the webview CSP narrow.

use std::time::Duration;

use vault_core::Error;

pub mod assets;
pub mod download;
pub mod search;

/// Descriptive User-Agent sent to Photon and OpenFreeMap (design D2).
pub const USER_AGENT: &str = concat!(
    "ActivityVault/",
    env!("CARGO_PKG_VERSION"),
    " (+https://github.com/cmdaltctr/activity-vault)"
);

/// Upstream HTTP base URLs, overridable in tests to point at a local mock server.
#[derive(Debug, Clone)]
pub struct MapEndpoints {
    pub photon_base_url: String,
    pub btrfs_base_url: String,
    pub tiles_base_url: String,
}

impl Default for MapEndpoints {
    fn default() -> Self {
        Self {
            photon_base_url: "https://photon.komoot.io/api/".to_owned(),
            btrfs_base_url: "https://btrfs.openfreemap.com".to_owned(),
            tiles_base_url: "https://tiles.openfreemap.org".to_owned(),
        }
    }
}

/// Builds the shared HTTP client for offline map search and pack downloads.
///
/// # Errors
/// [`Error::Network`] if the TLS/HTTP client cannot be constructed.
pub fn build_http_client() -> Result<reqwest::Client, Error> {
    // Reuses the ring provider already pinned in Cargo.lock by tauri-plugin-updater without adding aws-lc-sys.
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(30))
        .build()
        .map_err(|_| Error::Network("Could not initialise the network client.".into()))
}
