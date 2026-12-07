//! Minimal, `unsafe`-free PMTiles v3 reader, Hilbert `(z, x, y)` ID converter, varint
//! directory decoder, coalesced HTTP Range planner and OpenFreeMap `files.txt` parser
//! (task 2.3, ADR-013).

use std::io::Read;

use flate2::read::GzDecoder;

use super::tiles::TileCoord;
use crate::{Error, Result};

/// Fixed length of a PMTiles v3 header in bytes.
pub const PMTILES_HEADER_LEN: usize = 127;
/// Maximum HTTP Range batch size when coalescing tile reads (2 MB).
pub const MAX_RANGE_BATCH_BYTES: u64 = 2 * 1024 * 1024;
/// Maximum gap between two tile byte ranges to merge them into one HTTP request (64 KB).
pub const MAX_RANGE_GAP_BYTES: u64 = 64 * 1024;

const PMTILES_MAGIC: &[u8; 7] = b"PMTiles";
const PMTILES_VERSION: u8 = 3;
/// Cap decompressed directory size (64 MB) to prevent zip-bomb memory exhaustion.
const MAX_DIR_DECOMPRESSED_BYTES: u64 = 64 * 1024 * 1024;

/// Compression codec declared in a PMTiles v3 header.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Compression {
    Unknown,
    None,
    Gzip,
    Brotli,
    Zstd,
}

impl Compression {
    fn from_byte(b: u8) -> Result<Self> {
        match b {
            0 => Ok(Self::Unknown),
            1 => Ok(Self::None),
            2 => Ok(Self::Gzip),
            3 => Ok(Self::Brotli),
            4 => Ok(Self::Zstd),
            _ => Err(Error::InvalidInput(format!(
                "Unsupported PMTiles compression code ({b})."
            ))),
        }
    }
}

/// Tile payload format declared in a PMTiles v3 header.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TileType {
    Unknown,
    Mvt,
    Png,
    Jpeg,
    Webp,
    Avif,
}

impl TileType {
    fn from_byte(b: u8) -> Result<Self> {
        match b {
            0 => Ok(Self::Unknown),
            1 => Ok(Self::Mvt),
            2 => Ok(Self::Png),
            3 => Ok(Self::Jpeg),
            4 => Ok(Self::Webp),
            5 => Ok(Self::Avif),
            _ => Err(Error::InvalidInput(format!(
                "Unsupported PMTiles tile type ({b})."
            ))),
        }
    }
}

/// Parsed 127-byte PMTiles v3 archive header.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PmTilesHeader {
    pub root_dir_offset: u64,
    pub root_dir_length: u64,
    pub json_metadata_offset: u64,
    pub json_metadata_length: u64,
    pub leaf_dirs_offset: u64,
    pub leaf_dirs_length: u64,
    pub tile_data_offset: u64,
    pub tile_data_length: u64,
    pub addressed_tiles_count: u64,
    pub tile_entries_count: u64,
    pub tile_contents_count: u64,
    pub clustered: bool,
    pub internal_compression: Compression,
    pub tile_compression: Compression,
    pub tile_type: TileType,
    pub min_zoom: u8,
    pub max_zoom: u8,
}

/// One entry in a PMTiles v3 root or leaf directory.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DirEntry {
    pub tile_id: u64,
    pub offset: u64,
    pub length: u32,
    pub run_length: u32,
}

/// Result of looking up a `tile_id` in a decoded directory.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DirLookup {
    /// Tile payload relative to `header.tile_data_offset`.
    Tile { offset: u64, length: u32 },
    /// Leaf directory relative to `header.leaf_dirs_offset`.
    Leaf { offset: u64, length: u32 },
    /// Tile is not present in the archive (for example, open ocean).
    Missing,
}

/// Absolute byte range of one tile inside the remote PMTiles file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TileByteRange {
    pub coord: TileCoord,
    pub offset: u64,
    pub length: u32,
}

/// Coalesced HTTP byte range `[start, end_exclusive)` covering one or more tiles.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RangeBatch {
    pub start: u64,
    pub end_exclusive: u64,
    pub items: Vec<TileByteRange>,
}

impl RangeBatch {
    /// Total bytes requested by this HTTP Range batch.
    #[must_use]
    pub const fn byte_len(&self) -> u64 {
        self.end_exclusive.saturating_sub(self.start)
    }

    /// Inclusive HTTP `Range: bytes=start-end` header value.
    #[must_use]
    pub fn http_range_header(&self) -> String {
        let end_inclusive = self.end_exclusive.saturating_sub(1);
        format!("bytes={}-{end_inclusive}", self.start)
    }
}

/// Parses a 127-byte PMTiles v3 header.
///
/// # Errors
/// [`Error::InvalidInput`] if the slice is shorter than 127 bytes, magic/version do not
/// match PMTiles v3, or compression/tile-type codes are invalid.
pub fn parse_header(bytes: &[u8]) -> Result<PmTilesHeader> {
    if bytes.len() < PMTILES_HEADER_LEN {
        return Err(Error::InvalidInput(
            "Map archive header is truncated.".into(),
        ));
    }
    if &bytes[0..7] != PMTILES_MAGIC {
        return Err(Error::InvalidInput(
            "Remote map archive is not a PMTiles file.".into(),
        ));
    }
    if bytes[7] != PMTILES_VERSION {
        return Err(Error::InvalidInput(format!(
            "Unsupported PMTiles version {} (expected {PMTILES_VERSION}).",
            bytes[7]
        )));
    }
    Ok(PmTilesHeader {
        root_dir_offset: read_u64_le(bytes, 8)?,
        root_dir_length: read_u64_le(bytes, 16)?,
        json_metadata_offset: read_u64_le(bytes, 24)?,
        json_metadata_length: read_u64_le(bytes, 32)?,
        leaf_dirs_offset: read_u64_le(bytes, 40)?,
        leaf_dirs_length: read_u64_le(bytes, 48)?,
        tile_data_offset: read_u64_le(bytes, 56)?,
        tile_data_length: read_u64_le(bytes, 64)?,
        addressed_tiles_count: read_u64_le(bytes, 72)?,
        tile_entries_count: read_u64_le(bytes, 80)?,
        tile_contents_count: read_u64_le(bytes, 88)?,
        clustered: bytes[96] == 1,
        internal_compression: Compression::from_byte(bytes[97])?,
        tile_compression: Compression::from_byte(bytes[98])?,
        tile_type: TileType::from_byte(bytes[99])?,
        min_zoom: bytes[100],
        max_zoom: bytes[101],
    })
}

/// Converts XYZ `(z, x, y)` to a PMTiles v3 Hilbert `tile_id`.
///
/// # Errors
/// [`Error::InvalidInput`] when `z > 26` or `x`/`y` is outside `0..(1 << z)`.
pub fn zxy_to_tile_id(z: u8, x: u32, y: u32) -> Result<u64> {
    if z > 26 {
        return Err(Error::InvalidInput(format!(
            "Zoom level {z} exceeds PMTiles Hilbert ID limit."
        )));
    }
    let side = 1_u64 << z;
    if u64::from(x) >= side || u64::from(y) >= side {
        return Err(Error::InvalidInput(
            "Tile coordinates exceed the zoom grid.".into(),
        ));
    }
    if z == 0 {
        return Ok(0);
    }
    let base = ((1_u64 << (2 * u32::from(z))) - 1) / 3;
    let mut tx = u64::from(x);
    let mut ty = u64::from(y);
    let mut d: u64 = 0;
    let mut s = side / 2;
    while s > 0 {
        let rx = u64::from((tx & s) > 0);
        let ry = u64::from((ty & s) > 0);
        d += s * s * ((3 * rx) ^ ry);
        if ry == 0 {
            if rx == 1 {
                tx = (side - 1) - tx;
                ty = (side - 1) - ty;
            }
            std::mem::swap(&mut tx, &mut ty);
        }
        s /= 2;
    }
    Ok(base + d)
}

/// Decodes a PMTiles v3 root or leaf directory, decompressing gzip if required.
///
/// # Errors
/// [`Error::InvalidInput`] on unsupported compression, truncated varints or malformed entries.
pub fn decode_directory(raw: &[u8], compression: Compression) -> Result<Vec<DirEntry>> {
    let owned;
    let data: &[u8] = match compression {
        Compression::None | Compression::Unknown => raw,
        Compression::Gzip => {
            owned = gunzip_limited(raw, MAX_DIR_DECOMPRESSED_BYTES)?;
            &owned
        }
        Compression::Brotli | Compression::Zstd => {
            return Err(Error::InvalidInput(
                "PMTiles directory uses an unsupported compression codec.".into(),
            ));
        }
    };
    decode_directory_bytes(data)
}

fn decode_directory_bytes(data: &[u8]) -> Result<Vec<DirEntry>> {
    let mut cursor = 0_usize;
    let num_entries_u64 = read_varint(data, &mut cursor)?;
    let num_entries = usize::try_from(num_entries_u64)
        .map_err(|_| Error::InvalidInput("PMTiles directory is too large.".into()))?;
    if num_entries > 1_000_000 {
        return Err(Error::InvalidInput(
            "PMTiles directory exceeds safety limit.".into(),
        ));
    }

    let mut entries = Vec::with_capacity(num_entries);
    let mut last_id = 0_u64;
    for _ in 0..num_entries {
        let delta = read_varint(data, &mut cursor)?;
        last_id = last_id
            .checked_add(delta)
            .ok_or_else(|| Error::InvalidInput("PMTiles tile ID overflow.".into()))?;
        entries.push(DirEntry {
            tile_id: last_id,
            offset: 0,
            length: 0,
            run_length: 0,
        });
    }
    for entry in &mut entries {
        entry.run_length = read_varint_u32(data, &mut cursor)?;
    }
    for entry in &mut entries {
        entry.length = read_varint_u32(data, &mut cursor)?;
    }
    for i in 0..num_entries {
        let tmp = read_varint(data, &mut cursor)?;
        if i > 0 && tmp == 0 {
            let prev = entries[i - 1];
            entries[i].offset = prev
                .offset
                .checked_add(u64::from(prev.length))
                .ok_or_else(|| Error::InvalidInput("PMTiles offset overflow.".into()))?;
        } else if tmp == 0 {
            return Err(Error::InvalidInput(
                "PMTiles directory has zero offset at first entry.".into(),
            ));
        } else {
            entries[i].offset = tmp - 1;
        }
    }
    Ok(entries)
}

/// Looks up `tile_id` in a sorted PMTiles v3 directory slice.
#[must_use]
pub fn find_dir_entry(entries: &[DirEntry], tile_id: u64) -> DirLookup {
    if entries.is_empty() {
        return DirLookup::Missing;
    }
    let idx = match entries.binary_search_by_key(&tile_id, |e| e.tile_id) {
        Ok(exact) => exact,
        Err(0) => return DirLookup::Missing,
        Err(insert) => insert - 1,
    };
    let entry = entries[idx];
    if entry.run_length == 0 {
        return DirLookup::Leaf {
            offset: entry.offset,
            length: entry.length,
        };
    }
    let end = entry.tile_id.saturating_add(u64::from(entry.run_length));
    if tile_id < end {
        DirLookup::Tile {
            offset: entry.offset,
            length: entry.length,
        }
    } else {
        DirLookup::Missing
    }
}

/// Groups resolved tile byte ranges into coalesced HTTP Range batches up to
/// `max_batch_bytes` while refusing to bridge gaps larger than `max_gap_bytes`.
#[must_use]
pub fn plan_range_batches(
    ranges: &[TileByteRange],
    max_batch_bytes: u64,
    max_gap_bytes: u64,
) -> Vec<RangeBatch> {
    if ranges.is_empty() {
        return Vec::new();
    }
    let mut sorted = ranges.to_vec();
    sorted.sort_by_key(|r| (r.offset, r.length, r.coord));

    let mut batches: Vec<RangeBatch> = Vec::new();
    for item in sorted {
        let item_end = item.offset.saturating_add(u64::from(item.length));
        if let Some(current) = batches.last_mut() {
            let new_end = current.end_exclusive.max(item_end);
            let within_size = new_end.saturating_sub(current.start) <= max_batch_bytes;
            let within_gap = item.offset <= current.end_exclusive.saturating_add(max_gap_bytes);
            if within_size && within_gap {
                current.end_exclusive = new_end;
                current.items.push(item);
                continue;
            }
        }
        batches.push(RangeBatch {
            start: item.offset,
            end_exclusive: item_end,
            items: vec![item],
        });
    }
    batches
}

/// Extracts the newest `areas/planet/<version>/tiles.pmtiles` relative path and version
/// string from OpenFreeMap's `files.txt` listing.
///
/// # Errors
/// [`Error::Network`] if no matching planet archive line is found.
pub fn parse_latest_planet_pmtiles(files_txt: &str) -> Result<(String, String)> {
    let mut best: Option<(String, String)> = None;
    for raw_line in files_txt.lines() {
        let line = raw_line
            .trim()
            .trim_start_matches("./")
            .trim_start_matches('/');
        let Some(rest) = line.strip_prefix("areas/planet/") else {
            continue;
        };
        let Some(version) = rest.strip_suffix("/tiles.pmtiles") else {
            continue;
        };
        if version.is_empty() || version.contains('/') {
            continue;
        }
        let is_newer = best
            .as_ref()
            .is_none_or(|(best_ver, _)| version > best_ver.as_str());
        if is_newer {
            best = Some((version.to_owned(), line.to_owned()));
        }
    }
    best.ok_or_else(|| {
        Error::Network(
            "OpenFreeMap's map index did not list a planet archive. Try again later.".into(),
        )
    })
}

/// Decompresses gzip bytes with an upper output limit.
///
/// # Errors
/// [`Error::InvalidInput`] if gzip decoding fails or output exceeds `max_bytes`.
pub fn gunzip_limited(bytes: &[u8], max_bytes: u64) -> Result<Vec<u8>> {
    let mut decoder = GzDecoder::new(bytes).take(max_bytes.saturating_add(1));
    let mut out = Vec::new();
    decoder
        .read_to_end(&mut out)
        .map_err(|_| Error::InvalidInput("Compressed map data could not be decoded.".into()))?;
    if (out.len() as u64) > max_bytes {
        return Err(Error::InvalidInput(
            "Decompressed map data exceeds safety limit.".into(),
        ));
    }
    Ok(out)
}

fn read_u64_le(bytes: &[u8], offset: usize) -> Result<u64> {
    let slice: [u8; 8] = bytes
        .get(offset..offset + 8)
        .and_then(|s| s.try_into().ok())
        .ok_or_else(|| Error::InvalidInput("Map archive header is truncated.".into()))?;
    Ok(u64::from_le_bytes(slice))
}

fn read_varint(bytes: &[u8], cursor: &mut usize) -> Result<u64> {
    let mut value = 0_u64;
    let mut shift = 0_u32;
    loop {
        let byte = *bytes
            .get(*cursor)
            .ok_or_else(|| Error::InvalidInput("PMTiles directory is truncated.".into()))?;
        *cursor += 1;
        let low = u64::from(byte & 0x7f);
        value |= low
            .checked_shl(shift)
            .ok_or_else(|| Error::InvalidInput("PMTiles varint overflow.".into()))?;
        if (byte & 0x80) == 0 {
            return Ok(value);
        }
        shift += 7;
        if shift >= 64 {
            return Err(Error::InvalidInput("PMTiles varint is too long.".into()));
        }
    }
}

fn read_varint_u32(bytes: &[u8], cursor: &mut usize) -> Result<u32> {
    let v = read_varint(bytes, cursor)?;
    u32::try_from(v).map_err(|_| Error::InvalidInput("PMTiles field exceeds 32 bits.".into()))
}

#[cfg(test)]
#[path = "pmtiles_tests.rs"]
mod tests;
