//! Shared OpenFreeMap style, sprite and glyph caching plus HTTP helpers (task 3.2, ADR-013).

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, SystemTime};

use reqwest::{Client, StatusCode};
use vault_core::Error;
use vault_core::maps::storage::write_atomic;
use vault_core::maps::style::{
    CORE_FONT_STACKS, CORE_GLYPH_RANGES, SPRITE_FILES, rewrite_style_for_offline,
};
use vault_core::paths::VaultPaths;

/// Refresh cached OpenFreeMap styles/sprites/fonts once they are older than 7 days.
const ASSET_MAX_AGE: Duration = Duration::from_secs(7 * 24 * 60 * 60);

/// Checks the download cancellation flag.
pub fn check_cancelled(cancel: &AtomicBool) -> Result<(), Error> {
    if cancel.load(Ordering::Relaxed) {
        Err(Error::Cancelled)
    } else {
        Ok(())
    }
}

/// Ensures local `positron`/`dark` styles, sprites and core Noto Sans glyphs are cached.
pub async fn ensure_shared_assets(
    client: &Client,
    tiles_base: &str,
    paths: &VaultPaths,
    cancel: &AtomicBool,
) -> Result<(), Error> {
    let base = tiles_base.trim_end_matches('/');
    let assets = paths.maps_assets_dir();

    for style in ["positron", "dark"] {
        check_cancelled(cancel)?;
        let dest = assets.join("styles").join(format!("{style}.json"));
        if tokio::task::block_in_place(|| is_fresh(&dest)) {
            continue;
        }
        let raw = fetch_text(client, &format!("{base}/styles/{style}")).await?;
        let rewritten = rewrite_style_for_offline(&raw)?;
        tokio::task::block_in_place(|| write_atomic(&dest, rewritten.as_bytes()))?;
    }

    for file in SPRITE_FILES {
        check_cancelled(cancel)?;
        let dest = assets.join("sprites").join(file);
        if tokio::task::block_in_place(|| is_fresh(&dest)) {
            continue;
        }
        let bytes = fetch_bytes(client, &format!("{base}/sprites/ofm_f384/{file}")).await?;
        tokio::task::block_in_place(|| write_atomic(&dest, &bytes))?;
    }

    for stack in CORE_FONT_STACKS {
        let encoded_stack = stack.replace(' ', "%20");
        for range in CORE_GLYPH_RANGES {
            check_cancelled(cancel)?;
            let dest = assets
                .join("fonts")
                .join(stack)
                .join(format!("{range}.pbf"));
            if tokio::task::block_in_place(|| is_fresh(&dest)) {
                continue;
            }
            let url = format!("{base}/fonts/{encoded_stack}/{range}.pbf");
            match fetch_bytes_optional(client, &url).await? {
                Some(bytes) => tokio::task::block_in_place(|| write_atomic(&dest, &bytes))?,
                None if *range == "0-255" => {
                    return Err(Error::Network(
                        "Could not download core map fonts from OpenFreeMap.".into(),
                    ));
                }
                None => {}
            }
        }
    }
    Ok(())
}

fn is_fresh(path: &Path) -> bool {
    let Ok(meta) = std::fs::metadata(path) else {
        return false;
    };
    if !meta.is_file() || meta.len() == 0 {
        return false;
    }
    meta.modified()
        .ok()
        .and_then(|m| SystemTime::now().duration_since(m).ok())
        .is_some_and(|age| age < ASSET_MAX_AGE)
}

/// Fetches a byte range `[start, end_exclusive)` from `url` via HTTP `Range`, requiring
/// HTTP `206 Partial Content` and rejecting responses larger than requested.
pub async fn fetch_range(
    client: &Client,
    url: &str,
    start: u64,
    end_exclusive: u64,
) -> Result<Vec<u8>, Error> {
    let expected = end_exclusive.saturating_sub(start);
    let end_inclusive = end_exclusive.saturating_sub(1);
    let resp = client
        .get(url)
        .header("Range", format!("bytes={start}-{end_inclusive}"))
        .send()
        .await
        .map_err(|_| network_down_error())?;
    if resp.status() != StatusCode::PARTIAL_CONTENT {
        return Err(Error::Network(
            "OpenFreeMap did not accept a byte-range request. Try again later.".into(),
        ));
    }
    if resp.content_length().is_some_and(|len| len > expected) {
        return Err(Error::Network(
            "OpenFreeMap returned more map data than requested. Try again later.".into(),
        ));
    }
    let bytes = resp.bytes().await.map_err(|_| network_down_error())?;
    if (bytes.len() as u64) > expected {
        return Err(Error::Network(
            "OpenFreeMap returned more map data than requested. Try again later.".into(),
        ));
    }
    Ok(bytes.to_vec())
}

/// Fetches UTF-8 text from `url`.
pub async fn fetch_text(client: &Client, url: &str) -> Result<String, Error> {
    let bytes = fetch_bytes(client, url).await?;
    String::from_utf8(bytes)
        .map_err(|_| Error::Network("Map service returned invalid text data.".into()))
}

async fn fetch_bytes(client: &Client, url: &str) -> Result<Vec<u8>, Error> {
    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|_| network_down_error())?;
    if !resp.status().is_success() {
        return Err(Error::Network(
            "Could not download map data from OpenFreeMap. Try again later.".into(),
        ));
    }
    resp.bytes()
        .await
        .map(|b| b.to_vec())
        .map_err(|_| network_down_error())
}

async fn fetch_bytes_optional(client: &Client, url: &str) -> Result<Option<Vec<u8>>, Error> {
    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|_| network_down_error())?;
    if resp.status() == StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if !resp.status().is_success() {
        return Err(Error::Network(
            "Could not download map fonts from OpenFreeMap. Try again later.".into(),
        ));
    }
    resp.bytes()
        .await
        .map(|b| Some(b.to_vec()))
        .map_err(|_| network_down_error())
}

fn network_down_error() -> Error {
    Error::Network(
        "Could not reach OpenFreeMap. Check your internet connection and try again.".into(),
    )
}
