use std::collections::HashSet;
use std::io::Write;

use flate2::Compression as GzLevel;
use flate2::write::GzEncoder;

use super::*;

fn encode_varint(mut v: u64, out: &mut Vec<u8>) {
    loop {
        let mut byte = (v & 0x7f) as u8;
        v >>= 7;
        if v != 0 {
            byte |= 0x80;
        }
        out.push(byte);
        if v == 0 {
            break;
        }
    }
}

fn encode_directory(entries: &[DirEntry]) -> Vec<u8> {
    let mut out = Vec::new();
    encode_varint(entries.len() as u64, &mut out);
    let mut last_id = 0_u64;
    for e in entries {
        encode_varint(e.tile_id - last_id, &mut out);
        last_id = e.tile_id;
    }
    for e in entries {
        encode_varint(u64::from(e.run_length), &mut out);
    }
    for e in entries {
        encode_varint(u64::from(e.length), &mut out);
    }
    for (i, e) in entries.iter().enumerate() {
        if i > 0 && e.offset == entries[i - 1].offset + u64::from(entries[i - 1].length) {
            encode_varint(0, &mut out);
        } else {
            encode_varint(e.offset + 1, &mut out);
        }
    }
    out
}

fn gzip_bytes(input: &[u8]) -> Vec<u8> {
    let mut enc = GzEncoder::new(Vec::new(), GzLevel::default());
    enc.write_all(input).unwrap();
    enc.finish().unwrap()
}

/// Builds a valid synthetic PMTiles v3 binary archive with a root directory, one leaf
/// directory, and real tile payloads.
fn build_synthetic_pmtiles() -> Vec<u8> {
    let tile0_data = gzip_bytes(b"tile-0-0-0-payload");
    let tile1_data = gzip_bytes(b"tile-1-0-1-payload");
    let tile2_data = gzip_bytes(b"tile-2-1-1-payload");

    let t0_off = 0_u64;
    let t1_off = tile0_data.len() as u64;
    let t2_off = t1_off + tile1_data.len() as u64;

    // Leaf directory holds z=2 tile (id = 7) and a run-length 2 entry at id = 10..12
    let leaf_entries = [
        DirEntry {
            tile_id: zxy_to_tile_id(2, 1, 1).unwrap(), // 7
            offset: t2_off,
            length: tile2_data.len() as u32,
            run_length: 1,
        },
        DirEntry {
            tile_id: 10,
            offset: t2_off,
            length: tile2_data.len() as u32,
            run_length: 2,
        },
    ];
    let leaf_dir_gz = gzip_bytes(&encode_directory(&leaf_entries));

    // Root directory holds z=0 (id=0), z=1 (id=2), and a leaf pointer starting at id=5
    let root_entries = [
        DirEntry {
            tile_id: 0,
            offset: t0_off,
            length: tile0_data.len() as u32,
            run_length: 1,
        },
        DirEntry {
            tile_id: zxy_to_tile_id(1, 0, 1).unwrap(), // 2
            offset: t1_off,
            length: tile1_data.len() as u32,
            run_length: 1,
        },
        DirEntry {
            tile_id: 5,
            offset: 0,
            length: leaf_dir_gz.len() as u32,
            run_length: 0, // leaf pointer
        },
    ];
    let root_dir_gz = gzip_bytes(&encode_directory(&root_entries));

    let root_offset = PMTILES_HEADER_LEN as u64;
    let leaf_offset = root_offset + root_dir_gz.len() as u64;
    let tile_data_offset = leaf_offset + leaf_dir_gz.len() as u64;
    let tile_data_len = (tile0_data.len() + tile1_data.len() + tile2_data.len()) as u64;

    let mut header = vec![0_u8; PMTILES_HEADER_LEN];
    header[0..7].copy_from_slice(b"PMTiles");
    header[7] = 3;
    header[8..16].copy_from_slice(&root_offset.to_le_bytes());
    header[16..24].copy_from_slice(&(root_dir_gz.len() as u64).to_le_bytes());
    header[40..48].copy_from_slice(&leaf_offset.to_le_bytes());
    header[48..56].copy_from_slice(&(leaf_dir_gz.len() as u64).to_le_bytes());
    header[56..64].copy_from_slice(&tile_data_offset.to_le_bytes());
    header[64..72].copy_from_slice(&tile_data_len.to_le_bytes());
    header[72..80].copy_from_slice(&4_u64.to_le_bytes());
    header[80..88].copy_from_slice(&4_u64.to_le_bytes());
    header[88..96].copy_from_slice(&3_u64.to_le_bytes());
    header[96] = 1; // clustered
    header[97] = 2; // gzip internal
    header[98] = 2; // gzip tile
    header[99] = 1; // MVT
    header[100] = 0; // min_zoom
    header[101] = 14; // max_zoom

    let mut archive = header;
    archive.extend_from_slice(&root_dir_gz);
    archive.extend_from_slice(&leaf_dir_gz);
    archive.extend_from_slice(&tile0_data);
    archive.extend_from_slice(&tile1_data);
    archive.extend_from_slice(&tile2_data);
    archive
}

#[test]
fn zxy_to_tile_id_matches_pmtiles_v3_hilbert_order() {
    assert_eq!(zxy_to_tile_id(0, 0, 0).unwrap(), 0);
    assert_eq!(zxy_to_tile_id(1, 0, 0).unwrap(), 1);
    assert_eq!(zxy_to_tile_id(1, 0, 1).unwrap(), 2);
    assert_eq!(zxy_to_tile_id(1, 1, 1).unwrap(), 3);
    assert_eq!(zxy_to_tile_id(1, 1, 0).unwrap(), 4);
    assert_eq!(zxy_to_tile_id(2, 0, 0).unwrap(), 5);
    assert_eq!(zxy_to_tile_id(2, 1, 0).unwrap(), 6);
    assert_eq!(zxy_to_tile_id(2, 1, 1).unwrap(), 7);
    assert_eq!(zxy_to_tile_id(2, 0, 1).unwrap(), 8);
    assert_eq!(zxy_to_tile_id(2, 3, 0).unwrap(), 20);

    // Bijection check for z=3 (64 unique IDs in 21..85)
    let mut seen = HashSet::new();
    for x in 0..8 {
        for y in 0..8 {
            let id = zxy_to_tile_id(3, x, y).unwrap();
            assert!((21..85).contains(&id));
            assert!(seen.insert(id));
        }
    }
    // Exact z=3 Hilbert checks including quadrant (1, 0) where y-inversion matters
    assert_eq!(zxy_to_tile_id(3, 5, 1).unwrap(), 77);
    assert_eq!(zxy_to_tile_id(3, 7, 0).unwrap(), 84);
    assert!(zxy_to_tile_id(26, 0, 0).is_ok());
    assert!(zxy_to_tile_id(27, 0, 0).is_err());
    assert!(zxy_to_tile_id(2, 4, 0).is_err());
    assert!(zxy_to_tile_id(2, 0, 4).is_err());
}

#[test]
fn synthetic_pmtiles_header_root_leaf_and_tiles_round_trip() {
    let archive = build_synthetic_pmtiles();
    let hdr = parse_header(&archive).unwrap();
    assert_eq!(hdr.internal_compression, Compression::Gzip);
    assert_eq!(hdr.tile_compression, Compression::Gzip);
    assert_eq!(hdr.tile_type, TileType::Mvt);
    assert!(hdr.clustered);
    assert_eq!(hdr.min_zoom, 0);
    assert_eq!(hdr.max_zoom, 14);

    let root_slice = &archive
        [hdr.root_dir_offset as usize..(hdr.root_dir_offset + hdr.root_dir_length) as usize];
    let root = decode_directory(root_slice, hdr.internal_compression).unwrap();
    assert_eq!(root.len(), 3);

    // Tile 0 (0/0/0) directly in root
    let DirLookup::Tile { offset, length } = find_dir_entry(&root, 0) else {
        panic!("expected tile 0");
    };
    let start = (hdr.tile_data_offset + offset) as usize;
    let payload = gunzip_limited(&archive[start..start + length as usize], 18).unwrap();
    assert_eq!(payload, b"tile-0-0-0-payload");
    assert!(gunzip_limited(&archive[start..start + length as usize], 17).is_err());

    // Tile 1 (1/0/1 -> id=2) uses contiguous offset encoding (tmp == 0 at i == 1)
    let id_101 = zxy_to_tile_id(1, 0, 1).unwrap();
    let DirLookup::Tile {
        offset: off1,
        length: len1,
    } = find_dir_entry(&root, id_101)
    else {
        panic!("expected tile 1/0/1");
    };
    let s1 = (hdr.tile_data_offset + off1) as usize;
    let payload1 = gunzip_limited(&archive[s1..s1 + len1 as usize], 1024).unwrap();
    assert_eq!(payload1, b"tile-1-0-1-payload");

    // Missing tile (id=1)
    assert_eq!(find_dir_entry(&root, 1), DirLookup::Missing);

    // Leaf lookup for (2, 1, 1) -> id=7
    let id_211 = zxy_to_tile_id(2, 1, 1).unwrap();
    let DirLookup::Leaf {
        offset: leaf_off,
        length: leaf_len,
    } = find_dir_entry(&root, id_211)
    else {
        panic!("expected leaf pointer");
    };
    let leaf_start = (hdr.leaf_dirs_offset + leaf_off) as usize;
    let leaf = decode_directory(
        &archive[leaf_start..leaf_start + leaf_len as usize],
        hdr.internal_compression,
    )
    .unwrap();
    let DirLookup::Tile {
        offset: t_off,
        length: t_len,
    } = find_dir_entry(&leaf, id_211)
    else {
        panic!("expected tile in leaf");
    };
    let abs = (hdr.tile_data_offset + t_off) as usize;
    let payload2 = gunzip_limited(&archive[abs..abs + t_len as usize], 1024).unwrap();
    assert_eq!(payload2, b"tile-2-1-1-payload");

    // Run-length entry covers 10 and 11, not 12
    assert!(matches!(find_dir_entry(&leaf, 10), DirLookup::Tile { .. }));
    assert!(matches!(find_dir_entry(&leaf, 11), DirLookup::Tile { .. }));
    assert_eq!(find_dir_entry(&leaf, 12), DirLookup::Missing);
}

#[test]
fn rejects_bad_headers_and_directories() {
    assert_eq!(MAX_RANGE_BATCH_BYTES, 2_097_152);
    assert_eq!(MAX_RANGE_GAP_BYTES, 65_536);
    assert!(parse_header(&[0_u8; PMTILES_HEADER_LEN - 1]).is_err());
    let mut exact = vec![0_u8; PMTILES_HEADER_LEN];
    exact[0..7].copy_from_slice(b"PMTiles");
    exact[7] = 3;
    // Exercise every valid Compression and TileType code
    for (c_byte, expected_c) in [
        (0, Compression::Unknown),
        (1, Compression::None),
        (2, Compression::Gzip),
        (3, Compression::Brotli),
        (4, Compression::Zstd),
    ] {
        exact[97] = c_byte;
        assert_eq!(
            parse_header(&exact).unwrap().internal_compression,
            expected_c
        );
    }
    exact[97] = 99;
    assert!(parse_header(&exact).is_err());
    exact[97] = 1;
    for (t_byte, expected_t) in [
        (0, TileType::Unknown),
        (1, TileType::Mvt),
        (2, TileType::Png),
        (3, TileType::Jpeg),
        (4, TileType::Webp),
        (5, TileType::Avif),
    ] {
        exact[99] = t_byte;
        assert_eq!(parse_header(&exact).unwrap().tile_type, expected_t);
    }
    exact[99] = 99;
    assert!(parse_header(&exact).is_err());

    let mut bad_magic = vec![0_u8; PMTILES_HEADER_LEN];
    bad_magic[0..7].copy_from_slice(b"NOTPMT!");
    assert!(parse_header(&bad_magic).is_err());
    let mut bad_ver = vec![0_u8; PMTILES_HEADER_LEN];
    bad_ver[0..7].copy_from_slice(b"PMTiles");
    bad_ver[7] = 2;
    assert!(parse_header(&bad_ver).is_err());

    // Multi-byte varint (>127) and overlong varint + zero first offset
    let big_entries = [DirEntry {
        tile_id: 300,
        offset: 500,
        length: 200,
        run_length: 1,
    }];
    let encoded_big = encode_directory(&big_entries);
    assert_eq!(
        decode_directory(&encoded_big, Compression::None).unwrap(),
        big_entries
    );
    // First entry with tmp == 0 is invalid
    assert!(decode_directory(&[1, 0, 1, 10, 0], Compression::None).is_err());
    // Overlong varint (> 64 bits)
    assert!(decode_directory(&[0x80; 11], Compression::None).is_err());
    assert!(decode_directory(&[], Compression::None).is_err());
    assert!(decode_directory(b"not-gzip", Compression::Gzip).is_err());
    assert!(decode_directory(&[0], Compression::Brotli).is_err());
    assert_eq!(find_dir_entry(&[], 0), DirLookup::Missing);
}

#[test]
fn plan_range_batches_coalesces_adjacent_and_splits_large_gaps_or_size() {
    let c = |x| TileCoord { z: 10, x, y: 0 };
    let ranges = vec![
        TileByteRange {
            coord: c(3),
            offset: 200_000,
            length: 1_000,
        },
        TileByteRange {
            coord: c(0),
            offset: 1_000,
            length: 500,
        },
        TileByteRange {
            coord: c(1),
            offset: 1_500,
            length: 500,
        }, // contiguous
        TileByteRange {
            coord: c(2),
            offset: 2_500,
            length: 500,
        }, // 500 B gap -> coalesced
    ];
    let batches = plan_range_batches(&ranges, MAX_RANGE_BATCH_BYTES, MAX_RANGE_GAP_BYTES);
    assert_eq!(batches.len(), 2);
    assert_eq!(batches[0].start, 1_000);
    assert_eq!(batches[0].end_exclusive, 3_000);
    assert_eq!(batches[0].items.len(), 3);
    assert_eq!(batches[0].byte_len(), 2_000);
    assert_eq!(batches[0].http_range_header(), "bytes=1000-2999");

    assert_eq!(batches[1].start, 200_000);
    assert_eq!(batches[1].end_exclusive, 201_000);
    assert_eq!(batches[1].items.len(), 1);

    // Enforces max_batch_bytes split
    let tight = plan_range_batches(&ranges[1..4], 1_200, MAX_RANGE_GAP_BYTES);
    assert_eq!(tight.len(), 2);
    assert!(plan_range_batches(&[], MAX_RANGE_BATCH_BYTES, MAX_RANGE_GAP_BYTES).is_empty());
}

#[test]
fn parse_latest_planet_pmtiles_picks_newest_version() {
    let listing = "\
areas/monaco/20261129_001001_pt/tiles.pmtiles
areas/planet//tiles.pmtiles
areas/planet/20261129/nested/tiles.pmtiles
areas/planet/20261115_120000_pt/tiles.pmtiles
./areas/planet/20261122_124456_pt/tiles.pmtiles
areas/planet/20261108_120000_pt/tiles.pmtiles
areas/planet/20261122_124456_pt/other.txt
";
    let (ver, path) = parse_latest_planet_pmtiles(listing).unwrap();
    assert_eq!(ver, "20261122_124456_pt");
    assert_eq!(path, "areas/planet/20261122_124456_pt/tiles.pmtiles");
    assert!(parse_latest_planet_pmtiles("areas/monaco/20261122/tiles.pmtiles").is_err());
}
