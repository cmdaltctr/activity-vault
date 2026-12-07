//! Offline map commands (task 4.1, ADR-013, spec `offline-maps`).
//! Wrapped by `src/ipc/maps.ts`.

use std::fs;

use tauri::State;
use tauri::ipc::{Channel, Response};
use vault_core::Error;
use vault_core::maps::photon::PlaceResult;
use vault_core::maps::storage::{
    MapDownloadProgress, MapPack, delete_pack, load_packs, read_tile_from_pack_list,
};
use vault_core::maps::style::resolve_asset_path;
use vault_core::maps::tiles::Bbox;

use super::blocking;
use crate::error::CommandError;
use crate::maps::download::{DownloadRequest, download_pack};
use crate::maps::search::search_places;
use crate::state::SharedState;

/// Searches Photon for places matching `query`. Only `query` leaves the Mac.
#[tauri::command]
pub async fn search_map_places(
    state: State<'_, SharedState>,
    query: String,
) -> Result<Vec<PlaceResult>, CommandError> {
    let client = state.map_http_client()?;
    let places = search_places(
        &client,
        &state.photon_throttle,
        &state.map_endpoints.photon_base_url,
        &query,
    )
    .await?;
    Ok(places)
}

/// Downloads a bounded offline map pack up to zoom 14, streaming progress over `on_progress`.
#[tauri::command]
pub async fn download_map_pack(
    state: State<'_, SharedState>,
    name: String,
    region: Option<String>,
    country: Option<String>,
    bbox: Bbox,
    on_progress: Channel<MapDownloadProgress>,
) -> Result<MapPack, CommandError> {
    let slot = state.begin_map_download()?;
    let client = state.map_http_client()?;
    let req = DownloadRequest {
        name,
        region,
        country,
        bbox,
    };
    let pack = download_pack(
        &client,
        &state.map_endpoints,
        state.paths(),
        req,
        slot.cancel_flag(),
        |progress| drop(on_progress.send(progress)),
    )
    .await?;
    state.set_cached_map_packs(None);
    Ok(pack)
}

/// Cancels the active offline map download, if one is running.
#[tauri::command]
pub async fn cancel_map_download(state: State<'_, SharedState>) -> Result<bool, CommandError> {
    state.cancel_map_download()
}

/// Returns whether an offline map download is currently running in Rust.
#[tauri::command]
pub async fn map_download_active(state: State<'_, SharedState>) -> Result<bool, CommandError> {
    state.map_download_active()
}

/// Lists all saved offline map packs (shared across profiles), newest first.
#[tauri::command]
pub async fn list_map_packs(state: State<'_, SharedState>) -> Result<Vec<MapPack>, CommandError> {
    blocking(&state, |s| {
        let packs = load_packs(s.paths())?;
        s.set_cached_map_packs(Some(packs.clone()));
        Ok(packs)
    })
    .await
}

/// Deletes a saved offline map pack by UUID and returns the remaining list.
#[tauri::command]
pub async fn delete_map_pack(
    state: State<'_, SharedState>,
    id: String,
) -> Result<Vec<MapPack>, CommandError> {
    blocking(&state, move |s| {
        let remaining = delete_pack(s.paths(), &id)?;
        s.set_cached_map_packs(Some(remaining.clone()));
        Ok(remaining)
    })
    .await
}

/// Returns the cached offline-rewritten style JSON (`"light"` or `"dark"`), or `null` when
/// no offline styles have been cached yet.
#[tauri::command]
pub async fn get_offline_map_style(
    state: State<'_, SharedState>,
    appearance: String,
) -> Result<Option<String>, CommandError> {
    let file_name = match appearance.as_str() {
        "light" => "positron.json",
        "dark" => "dark.json",
        _ => {
            return Err(
                Error::InvalidInput("Map style appearance must be light or dark.".into()).into(),
            );
        }
    };
    blocking(&state, move |s| {
        let path = s.paths().maps_assets_dir().join("styles").join(file_name);
        if !path.is_file() {
            return Ok(None);
        }
        let json = fs::read_to_string(path).map_err(Error::from)?;
        Ok(Some(json))
    })
    .await
}

/// Returns an uncompressed MVT vector tile `(z, x, y)` from saved packs as binary bytes, or
/// fails with `not_found` when no pack covers that tile.
#[tauri::command]
pub async fn read_offline_map_tile(
    state: State<'_, SharedState>,
    z: u8,
    x: u32,
    y: u32,
) -> Result<Response, CommandError> {
    let bytes = blocking(&state, move |s| {
        let Some(packs) = s.map_packs_cover(z, x, y)? else {
            return Err(Error::NotFound("Tile not found in saved offline maps.".into()).into());
        };
        read_tile_from_pack_list(s.paths(), &packs, z, x, y)?
            .ok_or_else(|| Error::NotFound("Tile not found in saved offline maps.".into()).into())
    })
    .await?;
    Ok(Response::new(bytes))
}

/// Returns a cached sprite or font glyph asset under `maps/assets/` as binary bytes, or fails
/// with `not_found` when missing.
#[tauri::command]
pub async fn read_offline_map_asset(
    state: State<'_, SharedState>,
    path: String,
) -> Result<Response, CommandError> {
    let bytes = blocking(&state, move |s| {
        let resolved = resolve_asset_path(&s.paths().maps_assets_dir(), &path)?;
        if !resolved.is_file() {
            return Err(Error::NotFound("Offline map asset is not cached locally.".into()).into());
        }
        Ok(fs::read(resolved).map_err(Error::from)?)
    })
    .await?;
    Ok(Response::new(bytes))
}
