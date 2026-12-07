//! OpenFreeMap `files.txt` resolver, coalesced PMTiles Range downloader with cancellation,
//! and shared style/sprite/glyph cacher (task 3.2, design D4–D6, ADR-013).

use std::collections::HashMap;
use std::sync::atomic::AtomicBool;
use std::time::{SystemTime, UNIX_EPOCH};

use reqwest::Client;
use vault_core::maps::pmtiles::{
    DirEntry, DirLookup, MAX_RANGE_BATCH_BYTES, MAX_RANGE_GAP_BYTES, PMTILES_HEADER_LEN,
    PmTilesHeader, TileByteRange, decode_directory, find_dir_entry, parse_header,
    parse_latest_planet_pmtiles, plan_range_batches, zxy_to_tile_id,
};
use vault_core::maps::storage::{
    MapDownloadPhase, MapDownloadProgress, MapPack, MbtilesMetadata, MbtilesPackWriter,
    check_disk_space, register_pack,
};
use vault_core::maps::tiles::{
    Bbox, MAX_ZOOM, TileCoord, ensure_within_pack_cap, enumerate_tiles, estimate_pack,
};
use vault_core::paths::VaultPaths;
use vault_core::{Error, Uuid};

use super::MapEndpoints;
use super::assets::{check_cancelled, ensure_shared_assets, fetch_range, fetch_text};

/// Initial prefix fetched from a PMTiles file (header + root directory, 16 KB per spec).
const INITIAL_PREFIX_BYTES: u64 = 16_384;
/// Maximum nested PMTiles v3 leaf directory depth allowed before aborting.
const MAX_LEAF_DEPTH: u8 = 3;

/// Input parameters for downloading a bounded offline map pack.
#[derive(Debug, Clone)]
pub struct DownloadRequest {
    pub name: String,
    pub region: Option<String>,
    pub country: Option<String>,
    pub bbox: Bbox,
}

/// Downloads a bounded offline map pack up to zoom 14, caching shared styles, sprites and
/// fonts, streaming progress, and cleaning up partial `.tmp` files on cancel or error.
///
/// # Errors
/// [`Error::InvalidInput`] on invalid bounds, pack > 250 MB or low free disk space;
/// [`Error::Cancelled`] if `cancel` is raised; [`Error::Network`], [`Error::Io`] or
/// [`Error::Sqlite`] on transfer or storage failure.
pub async fn download_pack<P>(
    client: &Client,
    endpoints: &MapEndpoints,
    paths: &VaultPaths,
    req: DownloadRequest,
    cancel: &AtomicBool,
    mut on_progress: P,
) -> Result<MapPack, Error>
where
    P: FnMut(MapDownloadProgress),
{
    let name = validate_pack_name(&req.name)?;
    let estimate = estimate_pack(&req.bbox, MAX_ZOOM)?;
    ensure_within_pack_cap(estimate.estimated_bytes)?;
    tokio::task::block_in_place(|| check_disk_space(&paths.maps_dir(), estimate.estimated_bytes))?;
    let coords = enumerate_tiles(&req.bbox, MAX_ZOOM)?;

    emit_progress(
        &mut on_progress,
        MapDownloadPhase::Resolving,
        0,
        coords.len() as u64,
        0,
        estimate.estimated_bytes,
    );
    check_cancelled(cancel)?;

    let (planet_version, rel_path) = resolve_planet_path(client, &endpoints.btrfs_base_url).await?;
    let pmtiles_url = format!(
        "{}/{}",
        endpoints.btrfs_base_url.trim_end_matches('/'),
        rel_path.trim_start_matches('/')
    );
    let (header, root_dir) = fetch_header_and_root(client, &pmtiles_url, cancel).await?;
    let tile_ranges =
        resolve_tile_ranges(client, &pmtiles_url, &header, &root_dir, &coords, cancel).await?;
    let batches = plan_range_batches(&tile_ranges, MAX_RANGE_BATCH_BYTES, MAX_RANGE_GAP_BYTES);
    let tiles_total = tile_ranges.len() as u64;

    emit_progress(
        &mut on_progress,
        MapDownloadPhase::DownloadingAssets,
        0,
        tiles_total,
        0,
        estimate.estimated_bytes,
    );
    ensure_shared_assets(client, &endpoints.tiles_base_url, paths, cancel).await?;

    let pack_id = Uuid::new_v4();
    let mut writer = tokio::task::block_in_place(|| {
        MbtilesPackWriter::create(&paths.maps_packs_dir(), pack_id)
    })?;
    let (tiles_done, bytes_downloaded) = write_range_batches(
        client,
        &pmtiles_url,
        &batches,
        tiles_total,
        estimate.estimated_bytes,
        cancel,
        &mut writer,
        &mut on_progress,
    )
    .await?;

    check_cancelled(cancel)?;
    emit_progress(
        &mut on_progress,
        MapDownloadPhase::Finalising,
        tiles_done,
        tiles_total,
        bytes_downloaded,
        estimate.estimated_bytes,
    );

    tokio::task::block_in_place(|| {
        let tile_count = writer.tile_count();
        let size_bytes = writer.finish(&MbtilesMetadata {
            name: &name,
            bbox: req.bbox,
            min_zoom: 0,
            max_zoom: MAX_ZOOM,
            planet_version: &planet_version,
        })?;
        finalise_pack(
            paths,
            pack_id,
            name,
            req,
            tile_count,
            size_bytes,
            planet_version,
        )
    })
}

fn finalise_pack(
    paths: &VaultPaths,
    pack_id: Uuid,
    name: String,
    req: DownloadRequest,
    tile_count: u64,
    size_bytes: u64,
    planet_version: String,
) -> Result<MapPack, Error> {
    let pack = MapPack {
        id: pack_id.hyphenated().to_string(),
        name,
        region: req.region,
        country: req.country,
        bbox: req.bbox,
        min_zoom: 0,
        max_zoom: MAX_ZOOM,
        tile_count,
        size_bytes,
        created_at_utc: now_unix_secs(),
        planet_version,
    };
    register_pack(paths, pack.clone())?;
    Ok(pack)
}

#[allow(clippy::too_many_arguments)] // Internal batch writer shares download context without a throwaway struct.
async fn write_range_batches<P: FnMut(MapDownloadProgress)>(
    client: &Client,
    pmtiles_url: &str,
    batches: &[vault_core::maps::pmtiles::RangeBatch],
    tiles_total: u64,
    estimated_bytes: u64,
    cancel: &AtomicBool,
    writer: &mut MbtilesPackWriter,
    on_progress: &mut P,
) -> Result<(u64, u64), Error> {
    let mut tiles_done = 0_u64;
    let mut bytes_downloaded = 0_u64;

    emit_progress(
        on_progress,
        MapDownloadPhase::DownloadingTiles,
        0,
        tiles_total,
        0,
        estimated_bytes,
    );

    for batch in batches {
        check_cancelled(cancel)?;
        let chunk = fetch_range(client, pmtiles_url, batch.start, batch.end_exclusive).await?;
        bytes_downloaded = bytes_downloaded.saturating_add(chunk.len() as u64);
        let batch_count = tokio::task::block_in_place(|| -> Result<u64, Error> {
            let mut written = 0_u64;
            for item in &batch.items {
                let rel_start = usize::try_from(item.offset - batch.start)
                    .map_err(|_| Error::InvalidInput("Tile byte offset overflow.".into()))?;
                let rel_end = rel_start + item.length as usize;
                let slice = chunk.get(rel_start..rel_end).ok_or_else(|| {
                    Error::Network("Remote map server returned a truncated tile range.".into())
                })?;
                writer.write_tile(item.coord, slice)?;
                written += 1;
            }
            Ok(written)
        })?;
        tiles_done += batch_count;
        emit_progress(
            on_progress,
            MapDownloadPhase::DownloadingTiles,
            tiles_done,
            tiles_total,
            bytes_downloaded,
            estimated_bytes,
        );
    }
    Ok((tiles_done, bytes_downloaded))
}

fn validate_pack_name(raw: &str) -> Result<String, Error> {
    let name = raw.trim();
    if name.is_empty() {
        return Err(Error::InvalidInput(
            "Enter a name for this map pack.".into(),
        ));
    }
    if name.chars().count() > 120 {
        return Err(Error::InvalidInput(
            "Map pack name must be 120 characters or fewer.".into(),
        ));
    }
    Ok(name.to_owned())
}

fn emit_progress<P: FnMut(MapDownloadProgress)>(
    on_progress: &mut P,
    phase: MapDownloadPhase,
    tiles_done: u64,
    tiles_total: u64,
    bytes_downloaded: u64,
    estimated_bytes: u64,
) {
    on_progress(MapDownloadProgress {
        phase,
        tiles_done,
        tiles_total,
        bytes_downloaded,
        estimated_bytes,
    });
}

async fn resolve_planet_path(client: &Client, btrfs_base: &str) -> Result<(String, String), Error> {
    let url = format!("{}/files.txt", btrfs_base.trim_end_matches('/'));
    let text = fetch_text(client, &url).await?;
    parse_latest_planet_pmtiles(&text)
}

async fn fetch_header_and_root(
    client: &Client,
    pmtiles_url: &str,
    cancel: &AtomicBool,
) -> Result<(PmTilesHeader, Vec<DirEntry>), Error> {
    check_cancelled(cancel)?;
    let prefix = fetch_range(client, pmtiles_url, 0, INITIAL_PREFIX_BYTES).await?;
    if prefix.len() < PMTILES_HEADER_LEN {
        return Err(Error::Network(
            "OpenFreeMap returned an incomplete map archive header.".into(),
        ));
    }
    let header = parse_header(&prefix[..PMTILES_HEADER_LEN])?;
    let root_end = header
        .root_dir_offset
        .saturating_add(header.root_dir_length);
    let root_bytes = if root_end <= prefix.len() as u64 {
        prefix[header.root_dir_offset as usize..root_end as usize].to_vec()
    } else {
        check_cancelled(cancel)?;
        fetch_range(client, pmtiles_url, header.root_dir_offset, root_end).await?
    };
    let root = decode_directory(&root_bytes, header.internal_compression)?;
    Ok((header, root))
}

async fn resolve_tile_ranges(
    client: &Client,
    pmtiles_url: &str,
    header: &PmTilesHeader,
    root_dir: &[DirEntry],
    coords: &[TileCoord],
    cancel: &AtomicBool,
) -> Result<Vec<TileByteRange>, Error> {
    let mut resolved = Vec::new();
    let mut pending_leaves: HashMap<(u64, u32), Vec<(TileCoord, u64)>> = HashMap::new();

    for &coord in coords {
        let tile_id = zxy_to_tile_id(coord.z, coord.x, coord.y)?;
        match find_dir_entry(root_dir, tile_id) {
            DirLookup::Tile { offset, length } => {
                resolved.push(TileByteRange {
                    coord,
                    offset: header.tile_data_offset.saturating_add(offset),
                    length,
                });
            }
            DirLookup::Leaf { offset, length } => {
                pending_leaves
                    .entry((offset, length))
                    .or_default()
                    .push((coord, tile_id));
            }
            DirLookup::Missing => {}
        }
    }

    for depth in 1..=MAX_LEAF_DEPTH {
        if pending_leaves.is_empty() {
            break;
        }
        let current_level = std::mem::take(&mut pending_leaves);
        let mut leaf_keys: Vec<(u64, u32)> = current_level.keys().copied().collect();
        leaf_keys.sort_unstable();

        for (leaf_off, leaf_len) in leaf_keys {
            check_cancelled(cancel)?;
            let abs_start = header.leaf_dirs_offset.saturating_add(leaf_off);
            let abs_end = abs_start.saturating_add(u64::from(leaf_len));
            let raw_leaf = fetch_range(client, pmtiles_url, abs_start, abs_end).await?;
            let leaf_dir = decode_directory(&raw_leaf, header.internal_compression)?;
            if let Some(items) = current_level.get(&(leaf_off, leaf_len)) {
                for &(coord, tile_id) in items {
                    match find_dir_entry(&leaf_dir, tile_id) {
                        DirLookup::Tile { offset, length } => resolved.push(TileByteRange {
                            coord,
                            offset: header.tile_data_offset.saturating_add(offset),
                            length,
                        }),
                        DirLookup::Leaf { offset, length } => {
                            if depth == MAX_LEAF_DEPTH {
                                return Err(Error::Network(
                                    "OpenFreeMap's map archive layout is too deeply nested. Try again later."
                                        .into(),
                                ));
                            }
                            pending_leaves
                                .entry((offset, length))
                                .or_default()
                                .push((coord, tile_id));
                        }
                        DirLookup::Missing => {}
                    }
                }
            }
        }
    }
    Ok(resolved)
}

fn now_unix_secs() -> i64 {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    i64::try_from(secs).unwrap_or(i64::MAX)
}

#[cfg(test)]
#[path = "download_tests.rs"]
mod tests;
