use std::io::Write;

use flate2::Compression as GzLevel;
use flate2::write::GzEncoder;
use tempfile::TempDir;

use super::*;

fn sample_bbox() -> Bbox {
    Bbox {
        min_lon: -3.30,
        min_lat: 55.89,
        max_lon: -3.10,
        max_lat: 55.99,
    }
}

fn gzip(data: &[u8]) -> Vec<u8> {
    let mut enc = GzEncoder::new(Vec::new(), GzLevel::default());
    enc.write_all(data).unwrap();
    enc.finish().unwrap()
}

#[test]
fn disk_space_guard_enforces_100mb_margin() {
    let required = 20 * 1024 * 1024;
    let exact = required + FREE_SPACE_MARGIN_BYTES;
    assert!(check_disk_space_available(exact, required).is_ok());
    let err = check_disk_space_available(exact - 1, required).unwrap_err();
    assert_eq!(err.kind(), "invalid_input");
    assert!(err.to_string().contains("100 MB"));

    let dir = TempDir::new().unwrap();
    assert!(check_disk_space(&dir.path().join("nested/maps"), 1024).is_ok());
}

#[test]
fn mbtiles_writer_commits_atomically_and_serves_gunzipped_tiles() {
    let tmp = TempDir::new().unwrap();
    let paths = VaultPaths::new(tmp.path());
    let pack_id = Uuid::new_v4();
    let ed_tile = lon_lat_to_tile(-3.1883, 55.9533, 14);

    let mut writer = MbtilesPackWriter::create(&paths.maps_packs_dir(), pack_id).unwrap();
    writer.write_tile(ed_tile, &gzip(b"mvt-edinburgh")).unwrap();
    writer
        .write_tile(TileCoord { z: 0, x: 0, y: 0 }, b"raw-world")
        .unwrap();
    assert_eq!(writer.tile_count(), 2);

    let size_bytes = writer
        .finish(&MbtilesMetadata {
            name: "Edinburgh",
            bbox: sample_bbox(),
            min_zoom: 0,
            max_zoom: 14,
            planet_version: "20261122_124456_pt",
        })
        .unwrap();
    assert!(size_bytes > 0);

    let pack_file = paths
        .maps_packs_dir()
        .join(format!("{}.mbtiles", pack_id.hyphenated()));
    let tmp_file = paths
        .maps_packs_dir()
        .join(format!("{}.mbtiles.tmp", pack_id.hyphenated()));
    assert!(pack_file.is_file());
    assert!(!tmp_file.exists());

    let pack = MapPack {
        id: pack_id.hyphenated().to_string(),
        name: "Edinburgh".into(),
        region: Some("Scotland".into()),
        country: Some("United Kingdom".into()),
        bbox: sample_bbox(),
        min_zoom: 0,
        max_zoom: 14,
        tile_count: 2,
        size_bytes,
        created_at_utc: 1_765_000_000,
        planet_version: "20261122_124456_pt".into(),
    };
    let listed = register_pack(&paths, pack).unwrap();
    assert_eq!(listed.len(), 1);

    // Gzipped tile is returned uncompressed for MapLibre.
    let tile = read_tile_from_packs(&paths, ed_tile.z, ed_tile.x, ed_tile.y)
        .unwrap()
        .unwrap();
    assert_eq!(tile, b"mvt-edinburgh");

    // Uncompressed tile passes through untouched.
    let world = read_tile_from_packs(&paths, 0, 0, 0).unwrap().unwrap();
    assert_eq!(world, b"raw-world");

    // Tile outside pack bbox returns None cleanly.
    assert!(
        read_tile_from_packs(&paths, 14, 100, 100)
            .unwrap()
            .is_none()
    );

    // Delete removes both file and index entry.
    let after = delete_pack(&paths, &pack_id.hyphenated().to_string()).unwrap();
    assert!(after.is_empty());
    assert!(!pack_file.exists());
    assert!(delete_pack(&paths, "not-a-uuid").is_err());
    assert!(delete_pack(&paths, &pack_id.hyphenated().to_string()).is_err());
}

#[test]
fn dropping_unfinished_writer_deletes_tmp_file() {
    let tmp = TempDir::new().unwrap();
    let packs_dir = tmp.path().join("packs");
    let pack_id = Uuid::new_v4();
    let tmp_file = packs_dir.join(format!("{}.mbtiles.tmp", pack_id.hyphenated()));
    {
        let mut writer = MbtilesPackWriter::create(&packs_dir, pack_id).unwrap();
        writer
            .write_tile(TileCoord { z: 0, x: 0, y: 0 }, b"partial")
            .unwrap();
        assert!(tmp_file.exists());
    }
    assert!(!tmp_file.exists());
}

#[test]
fn clean_leftover_pack_tmps_removes_only_tmp_files() {
    let tmp = TempDir::new().unwrap();
    let packs_dir = tmp.path().join("packs");
    fs::create_dir_all(&packs_dir).unwrap();
    let good = packs_dir.join("abc.mbtiles");
    let stale = packs_dir.join("def.mbtiles.tmp");
    let stale_wal = packs_dir.join("def.mbtiles.tmp-wal");
    fs::write(&good, b"ok").unwrap();
    fs::write(&stale, b"stale").unwrap();
    fs::write(&stale_wal, b"wal").unwrap();

    let removed = clean_leftover_pack_tmps(&packs_dir).unwrap();
    assert_eq!(removed, 2);
    assert!(good.exists());
    assert!(!stale.exists());
    assert!(!stale_wal.exists());
}
