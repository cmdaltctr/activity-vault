//! Shared MBTiles pack storage, `packs.json` index, disk-space guard, atomic writes and
//! launch `.tmp` cleanup (task 2.4, design D4, D6, ADR-013).

use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OpenFlags, OptionalExtension, params};
use rustix::fs::statvfs;
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use super::pmtiles::gunzip_limited;
use super::tiles::{Bbox, OVERVIEW_MAX_ZOOM, TileCoord, ensure_within_pack_cap, lon_lat_to_tile};
use crate::paths::VaultPaths;
use crate::{Error, Result};

/// Safety margin required on top of a pack's estimated size before downloading (100 MB).
pub const FREE_SPACE_MARGIN_BYTES: u64 = 100 * 1024 * 1024;
/// Upper bound on a single decompressed MVT vector tile (16 MB).
const MAX_TILE_DECOMPRESSED_BYTES: u64 = 16 * 1024 * 1024;

/// Metadata for one saved offline map pack stored in `maps/packs.json`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MapPack {
    pub id: String,
    pub name: String,
    pub region: Option<String>,
    pub country: Option<String>,
    pub bbox: Bbox,
    pub min_zoom: u8,
    pub max_zoom: u8,
    #[ts(type = "number")]
    pub tile_count: u64,
    #[ts(type = "number")]
    pub size_bytes: u64,
    #[ts(type = "number")]
    pub created_at_utc: i64,
    pub planet_version: String,
}

/// Phase reported during an offline map pack download.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum MapDownloadPhase {
    Resolving,
    DownloadingAssets,
    DownloadingTiles,
    Finalising,
}

/// Live progress event streamed over Tauri IPC `Channel` during a map pack download.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MapDownloadProgress {
    pub phase: MapDownloadPhase,
    #[ts(type = "number")]
    pub tiles_done: u64,
    #[ts(type = "number")]
    pub tiles_total: u64,
    #[ts(type = "number")]
    pub bytes_downloaded: u64,
    #[ts(type = "number")]
    pub estimated_bytes: u64,
}

/// MBTiles metadata written when finalising a pack.
pub struct MbtilesMetadata<'a> {
    pub name: &'a str,
    pub bbox: Bbox,
    pub min_zoom: u8,
    pub max_zoom: u8,
    pub planet_version: &'a str,
}

/// Checks that `available_bytes` covers `required_bytes` plus the 100 MB safety margin.
///
/// # Errors
/// [`Error::InvalidInput`] with a plain-English message when free space is too low.
pub fn check_disk_space_available(available_bytes: u64, required_bytes: u64) -> Result<()> {
    let needed = required_bytes
        .checked_add(FREE_SPACE_MARGIN_BYTES)
        .ok_or_else(|| Error::InvalidInput("Map download size exceeds disk limit.".into()))?;
    if available_bytes < needed {
        let need_mb = (needed as f64) / (1024.0 * 1024.0);
        let free_mb = (available_bytes as f64) / (1024.0 * 1024.0);
        return Err(Error::InvalidInput(format!(
            "Not enough free disk space. Need about {need_mb:.0} MB (including 100 MB spare), \
             but only {free_mb:.0} MB is free."
        )));
    }
    Ok(())
}

/// Checks free space on the filesystem holding `dir` against `required_bytes + 100 MB`.
///
/// # Errors
/// [`Error::InvalidInput`] when free space is too low, or [`Error::Io`] on `statvfs` failure.
pub fn check_disk_space(dir: &Path, required_bytes: u64) -> Result<()> {
    let probe = existing_ancestor(dir)?;
    let stat = statvfs(probe).map_err(std::io::Error::from)?;
    let block_size = if stat.f_frsize > 0 {
        stat.f_frsize
    } else {
        stat.f_bsize
    };
    let available = stat.f_bavail.saturating_mul(block_size);
    check_disk_space_available(available, required_bytes)
}

fn existing_ancestor(path: &Path) -> Result<&Path> {
    let mut cur = path;
    loop {
        if cur.exists() {
            return Ok(cur);
        }
        cur = cur.parent().ok_or_else(|| {
            Error::Io(std::io::Error::new(
                std::io::ErrorKind::NotFound,
                "data directory root not found",
            ))
        })?;
    }
}

/// Writes `bytes` atomically to `dest` via a sibling `.tmp` file, `sync_all()`, and rename.
///
/// # Errors
/// [`Error::Io`] if writing, syncing or renaming fails.
pub fn write_atomic(dest: &Path, bytes: &[u8]) -> Result<()> {
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = temp_sibling(dest);
    let write_res = (|| -> std::io::Result<()> {
        let mut file = File::create(&tmp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        Ok(())
    })();
    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp);
        return Err(err.into());
    }
    if let Err(err) = fs::rename(&tmp, dest) {
        let _ = fs::remove_file(&tmp);
        return Err(err.into());
    }
    Ok(())
}

fn temp_sibling(dest: &Path) -> PathBuf {
    let mut name = dest
        .file_name()
        .map_or_else(|| "file".into(), ToOwned::to_owned);
    name.push(format!(".{}.tmp", Uuid::new_v4().simple()));
    dest.with_file_name(name)
}

/// Staged MBTiles pack writer. Writes to `<uuid>.mbtiles.tmp`, verifies schema and size,
/// calls `sync_all()` and atomically renames on [`Self::finish`]. Dropping without
/// finishing deletes the `.tmp` file automatically.
pub struct MbtilesPackWriter {
    conn: Option<Connection>,
    tmp_path: PathBuf,
    final_path: PathBuf,
    payload_bytes: u64,
    tile_count: u64,
    finished: bool,
}

impl MbtilesPackWriter {
    /// Creates a new staged MBTiles database at `<packs_dir>/<pack_id>.mbtiles.tmp`.
    ///
    /// # Errors
    /// [`Error::Io`] or [`Error::Sqlite`] if creating the folder or schema fails.
    pub fn create(packs_dir: &Path, pack_id: Uuid) -> Result<Self> {
        fs::create_dir_all(packs_dir)?;
        let stem = pack_id.hyphenated().to_string();
        let tmp_path = packs_dir.join(format!("{stem}.mbtiles.tmp"));
        let final_path = packs_dir.join(format!("{stem}.mbtiles"));
        remove_sqlite_tmp(&tmp_path);

        let conn = Connection::open(&tmp_path)?;
        conn.execute_batch(
            "PRAGMA journal_mode = DELETE;
             PRAGMA synchronous = OFF;
             CREATE TABLE metadata (name TEXT PRIMARY KEY, value TEXT NOT NULL);
             CREATE TABLE tiles (
                 zoom_level INTEGER NOT NULL,
                 tile_column INTEGER NOT NULL,
                 tile_row INTEGER NOT NULL,
                 tile_data BLOB NOT NULL,
                 PRIMARY KEY (zoom_level, tile_column, tile_row)
             ) WITHOUT ROWID;
             BEGIN IMMEDIATE;",
        )?;
        Ok(Self {
            conn: Some(conn),
            tmp_path,
            final_path,
            payload_bytes: 0,
            tile_count: 0,
            finished: false,
        })
    }

    /// Inserts one vector tile (converted from XYZ to TMS row) and enforces the 250 MB cap.
    ///
    /// # Errors
    /// [`Error::InvalidInput`] if total pack bytes exceed [`MAX_PACK_BYTES`], or
    /// [`Error::Sqlite`] on insert failure.
    pub fn write_tile(&mut self, coord: TileCoord, bytes: &[u8]) -> Result<()> {
        self.payload_bytes = self.payload_bytes.saturating_add(bytes.len() as u64);
        ensure_within_pack_cap(self.payload_bytes)?;
        let conn = self
            .conn
            .as_ref()
            .ok_or_else(|| Error::InvalidInput("Map pack writer is already closed.".into()))?;
        conn.execute(
            "INSERT OR REPLACE INTO tiles (zoom_level, tile_column, tile_row, tile_data)
             VALUES (?1, ?2, ?3, ?4)",
            params![coord.z, coord.x, coord.tms_y(), bytes],
        )?;
        self.tile_count += 1;
        Ok(())
    }

    /// Number of tiles written so far.
    #[must_use]
    pub const fn tile_count(&self) -> u64 {
        self.tile_count
    }

    /// Writes metadata, commits, syncs `.tmp` to disk, verifies schema and size cap, and
    /// atomically renames into `<uuid>.mbtiles`. Returns the final file size in bytes.
    ///
    /// # Errors
    /// [`Error::InvalidInput`] if the file exceeds 250 MB or fails verification;
    /// [`Error::Sqlite`] or [`Error::Io`] on storage failure.
    pub fn finish(mut self, meta: &MbtilesMetadata<'_>) -> Result<u64> {
        let conn = self
            .conn
            .take()
            .ok_or_else(|| Error::InvalidInput("Map pack writer is already closed.".into()))?;
        let bounds = format!(
            "{:.5},{:.5},{:.5},{:.5}",
            meta.bbox.min_lon, meta.bbox.min_lat, meta.bbox.max_lon, meta.bbox.max_lat
        );
        let rows = [
            ("name", meta.name.to_owned()),
            ("format", "pbf".to_owned()),
            ("bounds", bounds),
            ("minzoom", meta.min_zoom.to_string()),
            ("maxzoom", meta.max_zoom.to_string()),
            ("planet_version", meta.planet_version.to_owned()),
        ];
        for (k, v) in rows {
            conn.execute(
                "INSERT OR REPLACE INTO metadata (name, value) VALUES (?1, ?2)",
                params![k, v],
            )?;
        }
        conn.execute_batch("COMMIT;")?;
        conn.close().map_err(|(_, err)| Error::Sqlite(err))?;

        let file = File::open(&self.tmp_path)?;
        file.sync_all()?;
        let size_bytes = file.metadata()?.len();
        drop(file);
        ensure_within_pack_cap(size_bytes)?;
        verify_mbtiles(&self.tmp_path)?;

        fs::rename(&self.tmp_path, &self.final_path)?;
        self.finished = true;
        Ok(size_bytes)
    }
}

impl Drop for MbtilesPackWriter {
    fn drop(&mut self) {
        if !self.finished {
            let _ = self.conn.take();
            remove_sqlite_tmp(&self.tmp_path);
        }
    }
}

fn verify_mbtiles(path: &Path) -> Result<()> {
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let format: Option<String> = conn
        .query_row(
            "SELECT value FROM metadata WHERE name = 'format'",
            [],
            |row| row.get(0),
        )
        .optional()?;
    if format.as_deref() != Some("pbf") {
        return Err(Error::InvalidInput(
            "Downloaded map pack failed verification.".into(),
        ));
    }
    let _: i64 = conn.query_row("SELECT COUNT(*) FROM tiles", [], |row| row.get(0))?;
    Ok(())
}

fn remove_sqlite_tmp(tmp_path: &Path) {
    let _ = fs::remove_file(tmp_path);
    for suffix in ["-journal", "-wal", "-shm"] {
        let mut s = tmp_path.as_os_str().to_os_string();
        s.push(suffix);
        let _ = fs::remove_file(PathBuf::from(s));
    }
}

/// Loads all saved map packs from `maps/packs.json`, returning an empty list if none exist.
///
/// # Errors
/// [`Error::Io`] or [`Error::Json`] if `packs.json` exists but cannot be read or parsed.
pub fn load_packs(paths: &VaultPaths) -> Result<Vec<MapPack>> {
    let file = paths.maps_index_file();
    if !file.exists() {
        return Ok(Vec::new());
    }
    let raw = fs::read_to_string(file)?;
    let packs: Vec<MapPack> = serde_json::from_str(&raw)?;
    Ok(packs)
}

/// Atomically writes `packs` to `maps/packs.json`.
///
/// # Errors
/// [`Error::Json`] or [`Error::Io`] on write failure.
pub fn save_packs(paths: &VaultPaths, packs: &[MapPack]) -> Result<()> {
    let json = serde_json::to_vec_pretty(packs)?;
    write_atomic(&paths.maps_index_file(), &json)
}

/// Appends `pack` to `maps/packs.json` and returns the updated list (newest first).
///
/// # Errors
/// [`Error::Io`] or [`Error::Json`] on read/write failure.
pub fn register_pack(paths: &VaultPaths, pack: MapPack) -> Result<Vec<MapPack>> {
    let mut packs = load_packs(paths)?;
    packs.retain(|existing| existing.id != pack.id);
    packs.insert(0, pack);
    save_packs(paths, &packs)?;
    Ok(packs)
}

/// Deletes a saved map pack's `.mbtiles` file and removes it from `maps/packs.json`.
///
/// # Errors
/// [`Error::InvalidInput`] if `id` is not a valid UUID; [`Error::NotFound`] if the pack
/// does not exist; [`Error::Io`] or [`Error::Json`] on disk error.
pub fn delete_pack(paths: &VaultPaths, id: &str) -> Result<Vec<MapPack>> {
    let uuid = Uuid::parse_str(id)
        .map_err(|_| Error::InvalidInput("This map pack ID is not valid.".into()))?;
    let canonical = uuid.hyphenated().to_string();
    let mut packs = load_packs(paths)?;
    let before = packs.len();
    packs.retain(|p| p.id != canonical);
    if packs.len() == before {
        return Err(Error::NotFound(
            "That offline map pack was not found.".into(),
        ));
    }
    let file = paths.maps_packs_dir().join(format!("{canonical}.mbtiles"));
    if file.exists() {
        fs::remove_file(file)?;
    }
    save_packs(paths, &packs)?;
    Ok(packs)
}

/// Reads an uncompressed MVT vector tile `(z, x, y)` from the first saved pack that
/// contains it, returning `Ok(None)` when no pack holds the tile.
///
/// # Errors
/// [`Error::Io`], [`Error::Sqlite`] or [`Error::InvalidInput`] on decompression error.
pub fn read_tile_from_packs(paths: &VaultPaths, z: u8, x: u32, y: u32) -> Result<Option<Vec<u8>>> {
    let packs = load_packs(paths)?;
    read_tile_from_pack_list(paths, &packs, z, x, y)
}

/// Reads an uncompressed MVT tile using a preloaded pack list (avoids re-reading `packs.json`).
///
/// # Errors
/// [`Error::Sqlite`] or [`Error::InvalidInput`] on database or decompression error.
pub fn read_tile_from_pack_list(
    paths: &VaultPaths,
    packs: &[MapPack],
    z: u8,
    x: u32,
    y: u32,
) -> Result<Option<Vec<u8>>> {
    if packs.is_empty() || z > 22 || x >= (1_u32 << z) || y >= (1_u32 << z) {
        return Ok(None);
    }
    let coord = TileCoord { z, x, y };
    let tms_y = coord.tms_y();
    let packs_dir = paths.maps_packs_dir();

    for pack in packs {
        if !pack_may_hold_tile(pack, coord) {
            continue;
        }
        let Ok(uuid) = Uuid::parse_str(&pack.id) else {
            continue;
        };
        let path = packs_dir.join(format!("{}.mbtiles", uuid.hyphenated()));
        if !path.is_file() {
            continue;
        }
        let Ok(conn) = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_ONLY) else {
            continue;
        };
        let raw: Option<Vec<u8>> = conn
            .query_row(
                "SELECT tile_data FROM tiles
                 WHERE zoom_level = ?1 AND tile_column = ?2 AND tile_row = ?3",
                params![z, x, tms_y],
                |row| row.get(0),
            )
            .optional()?;
        if let Some(bytes) = raw {
            return Ok(Some(maybe_gunzip_tile(&bytes)?));
        }
    }
    Ok(None)
}

/// Fast geometric check for whether `pack` could contain `(z, x, y)` without disk I/O.
#[must_use]
pub fn pack_may_hold_tile(pack: &MapPack, coord: TileCoord) -> bool {
    if coord.z < pack.min_zoom || coord.z > pack.max_zoom {
        return false;
    }
    let nw = lon_lat_to_tile(pack.bbox.min_lon, pack.bbox.max_lat, coord.z);
    let se = lon_lat_to_tile(pack.bbox.max_lon, pack.bbox.min_lat, coord.z);
    let max_idx = (1_u32 << coord.z) - 1;
    let pad = u32::from(coord.z <= OVERVIEW_MAX_ZOOM);
    let x_min = nw.x.saturating_sub(pad);
    let x_max = (se.x + pad).min(max_idx);
    let y_min = nw.y.saturating_sub(pad);
    let y_max = (se.y + pad).min(max_idx);
    coord.x >= x_min && coord.x <= x_max && coord.y >= y_min && coord.y <= y_max
}

fn maybe_gunzip_tile(bytes: &[u8]) -> Result<Vec<u8>> {
    if bytes.len() >= 2 && bytes[0] == 0x1f && bytes[1] == 0x8b {
        gunzip_limited(bytes, MAX_TILE_DECOMPRESSED_BYTES)
    } else {
        Ok(bytes.to_vec())
    }
}

/// Removes stale `*.tmp` staging files left inside `maps/packs/` after a crash or cancel.
/// Finished `*.mbtiles` packs are never touched.
///
/// # Errors
/// [`Error::Io`] if reading the directory fails.
pub fn clean_leftover_pack_tmps(packs_dir: &Path) -> Result<u32> {
    if !packs_dir.is_dir() {
        return Ok(0);
    }
    let mut removed = 0_u32;
    for entry in fs::read_dir(packs_dir)? {
        let entry = entry?;
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        let is_tmp = name_str.ends_with(".tmp")
            || name_str.ends_with(".tmp-journal")
            || name_str.ends_with(".tmp-wal")
            || name_str.ends_with(".tmp-shm");
        if is_tmp && entry.path().is_file() {
            let _ = fs::remove_file(entry.path());
            removed += 1;
        }
    }
    Ok(removed)
}

#[cfg(test)]
#[path = "storage_tests.rs"]
mod tests;
