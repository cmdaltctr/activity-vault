use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::thread;
use std::time::Duration;

use flate2::Compression as GzLevel;
use flate2::write::GzEncoder;
use vault_core::maps::pmtiles::{DirEntry, PMTILES_HEADER_LEN, zxy_to_tile_id};
use vault_core::maps::storage::{load_packs, read_tile_from_packs};
use vault_core::maps::tiles::{Bbox, lon_lat_to_tile};
use vault_core::paths::VaultPaths;

use super::*;
use crate::maps::build_http_client;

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

fn tiny_bbox() -> Bbox {
    Bbox {
        min_lon: -3.19,
        min_lat: 55.95,
        max_lon: -3.18,
        max_lat: 55.96,
    }
}

fn build_test_pmtiles() -> Vec<u8> {
    let t0 = gzip_bytes(b"world-z0");
    let ed = lon_lat_to_tile(-3.185, 55.955, 14);
    let t_ed = gzip_bytes(b"edinburgh-z14");

    let entries = [
        DirEntry {
            tile_id: 0,
            offset: 0,
            length: t0.len() as u32,
            run_length: 1,
        },
        DirEntry {
            tile_id: zxy_to_tile_id(ed.z, ed.x, ed.y).unwrap(),
            offset: t0.len() as u64,
            length: t_ed.len() as u32,
            run_length: 1,
        },
    ];
    let root_gz = gzip_bytes(&encode_directory(&entries));
    let root_off = PMTILES_HEADER_LEN as u64;
    let tile_off = root_off + root_gz.len() as u64;
    let tile_len = (t0.len() + t_ed.len()) as u64;

    let mut hdr = vec![0_u8; PMTILES_HEADER_LEN];
    hdr[0..7].copy_from_slice(b"PMTiles");
    hdr[7] = 3;
    hdr[8..16].copy_from_slice(&root_off.to_le_bytes());
    hdr[16..24].copy_from_slice(&(root_gz.len() as u64).to_le_bytes());
    hdr[56..64].copy_from_slice(&tile_off.to_le_bytes());
    hdr[64..72].copy_from_slice(&tile_len.to_le_bytes());
    hdr[96] = 1;
    hdr[97] = 2; // gzip internal
    hdr[98] = 2; // gzip tile
    hdr[99] = 1; // MVT
    hdr[100] = 0;
    hdr[101] = 14;

    let mut out = hdr;
    out.extend_from_slice(&root_gz);
    out.extend_from_slice(&t0);
    out.extend_from_slice(&t_ed);
    out
}

const SAMPLE_STYLE: &str = r#"{
  "version": 8,
  "sprite": "https://tiles.openfreemap.org/sprites/ofm_f384/ofm",
  "glyphs": "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
  "sources": { "openmaptiles": { "type": "vector", "url": "https://tiles.openfreemap.org/planet" } },
  "layers": [{ "id": "bg", "type": "background" }]
}"#;

enum ServerMode {
    Ok,
    FailTileRange,
    IgnoreRangeReturn200,
}

fn mock_http_response(
    path: &str,
    range_hdr: Option<String>,
    pmtiles: &[u8],
    mode: &ServerMode,
) -> (&'static str, Vec<u8>) {
    if path == "/files.txt" {
        return (
            "200 OK",
            b"areas/planet/20261122_124456_pt/tiles.pmtiles\n".to_vec(),
        );
    }
    if path.ends_with("/tiles.pmtiles") {
        if matches!(mode, ServerMode::IgnoreRangeReturn200) {
            return ("200 OK", pmtiles.to_vec());
        }
        if let Some(r) = range_hdr {
            let (s_str, e_str) = r.split_once('-').unwrap_or(("0", "0"));
            let s: usize = s_str.parse().unwrap_or(0);
            let e: usize = e_str.parse().unwrap_or(0);
            if s > 0 && matches!(mode, ServerMode::FailTileRange) {
                return ("500 Internal Server Error", Vec::new());
            }
            let end = (e + 1).min(pmtiles.len());
            return (
                "206 Partial Content",
                pmtiles.get(s..end).unwrap_or_default().to_vec(),
            );
        }
        return ("200 OK", pmtiles.to_vec());
    }
    if path.starts_with("/styles/") {
        return ("200 OK", SAMPLE_STYLE.as_bytes().to_vec());
    }
    if path.starts_with("/sprites/") || path.starts_with("/fonts/") {
        return ("200 OK", b"asset-bytes".to_vec());
    }
    ("404 Not Found", Vec::new())
}

fn spawn_mock_openfreemap(
    pmtiles: Arc<Vec<u8>>,
    mode: ServerMode,
    cancel_after_hits: Option<(usize, Arc<AtomicBool>)>,
) -> (MapEndpoints, Arc<AtomicBool>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let stop = Arc::new(AtomicBool::new(false));
    let stop_clone = Arc::clone(&stop);
    let hits = Arc::new(AtomicUsize::new(0));
    listener.set_nonblocking(true).unwrap();

    thread::spawn(move || {
        while !stop_clone.load(Ordering::Relaxed) {
            let Ok((mut stream, _)) = listener.accept() else {
                thread::sleep(Duration::from_millis(5));
                continue;
            };
            let _ = stream.set_nonblocking(false);
            let mut buf = [0_u8; 4096];
            let n = stream.read(&mut buf).unwrap_or(0);
            if n == 0 {
                continue;
            }
            let req = String::from_utf8_lossy(&buf[..n]);
            let path = req
                .lines()
                .next()
                .and_then(|l| l.split_whitespace().nth(1))
                .unwrap_or("/");
            let hit_num = hits.fetch_add(1, Ordering::Relaxed) + 1;
            if let Some((threshold, ref flag)) = cancel_after_hits
                && hit_num >= threshold
            {
                flag.store(true, Ordering::Relaxed);
            }
            let range_hdr = req.lines().find_map(|l| {
                l.to_ascii_lowercase()
                    .strip_prefix("range: bytes=")
                    .map(|v| v.trim().to_owned())
            });
            let (status, body) = mock_http_response(path, range_hdr, &pmtiles, &mode);
            let header = format!(
                "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            let _ = stream.write_all(header.as_bytes());
            let _ = stream.write_all(&body);
        }
    });

    let base = format!("http://{addr}");
    (
        MapEndpoints {
            photon_base_url: format!("{base}/api/"),
            btrfs_base_url: base.clone(),
            tiles_base_url: base,
        },
        stop,
    )
}

fn temp_home(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("av-map-dl-{name}-{}", Uuid::new_v4().simple()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn downloads_pack_caches_assets_and_serves_tiles_offline() {
    let home = temp_home("happy");
    let paths = VaultPaths::new(&home);
    let pmtiles = Arc::new(build_test_pmtiles());
    let (endpoints, stop) = spawn_mock_openfreemap(pmtiles, ServerMode::Ok, None);
    let client = build_http_client().unwrap();
    let cancel = AtomicBool::new(false);
    let mut phases = Vec::new();

    let pack = download_pack(
        &client,
        &endpoints,
        &paths,
        DownloadRequest {
            name: "Edinburgh".into(),
            region: Some("Scotland".into()),
            country: Some("United Kingdom".into()),
            bbox: tiny_bbox(),
        },
        &cancel,
        |p| phases.push(p.phase),
    )
    .await
    .unwrap();
    stop.store(true, Ordering::Relaxed);

    assert_eq!(pack.name, "Edinburgh");
    assert_eq!(pack.planet_version, "20261122_124456_pt");
    assert_eq!(pack.tile_count, 2);
    assert!(phases.contains(&MapDownloadPhase::Resolving));
    assert!(phases.contains(&MapDownloadPhase::DownloadingAssets));
    assert!(phases.contains(&MapDownloadPhase::DownloadingTiles));
    assert!(phases.contains(&MapDownloadPhase::Finalising));

    // Shared styles, sprites and fonts were cached and rewritten.
    let positron =
        std::fs::read_to_string(paths.maps_assets_dir().join("styles/positron.json")).unwrap();
    assert!(positron.contains("av-map://tiles/{z}/{x}/{y}.pbf"));
    assert!(paths.maps_assets_dir().join("sprites/ofm.json").is_file());
    assert!(
        paths
            .maps_assets_dir()
            .join("fonts/Noto Sans Regular/0-255.pbf")
            .is_file()
    );

    // Saved tiles read back uncompressed.
    let ed = lon_lat_to_tile(-3.185, 55.955, 14);
    assert_eq!(
        read_tile_from_packs(&paths, ed.z, ed.x, ed.y)
            .unwrap()
            .unwrap(),
        b"edinburgh-z14"
    );
    assert_eq!(load_packs(&paths).unwrap().len(), 1);
    let _ = std::fs::remove_dir_all(&home);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn cancel_and_failed_transfer_remove_tmp_files_and_leave_no_partial_pack() {
    // 1. Cancellation mid-download cleans up .tmp and writes no pack.
    let home_cancel = temp_home("cancel");
    let paths_cancel = VaultPaths::new(&home_cancel);
    let cancel = Arc::new(AtomicBool::new(false));
    let (endpoints_c, stop_c) = spawn_mock_openfreemap(
        Arc::new(build_test_pmtiles()),
        ServerMode::Ok,
        Some((3, Arc::clone(&cancel))),
    );
    let client = build_http_client().unwrap();
    let err = download_pack(
        &client,
        &endpoints_c,
        &paths_cancel,
        DownloadRequest {
            name: "Cancelled".into(),
            region: None,
            country: None,
            bbox: tiny_bbox(),
        },
        &cancel,
        |_| {},
    )
    .await
    .unwrap_err();
    stop_c.store(true, Ordering::Relaxed);
    assert_eq!(err.kind(), "cancelled");
    assert!(load_packs(&paths_cancel).unwrap().is_empty());
    let leftover_c: Vec<_> = std::fs::read_dir(paths_cancel.maps_packs_dir())
        .map(|it| it.flatten().collect())
        .unwrap_or_default();
    assert!(leftover_c.is_empty());
    let _ = std::fs::remove_dir_all(&home_cancel);

    // 2. Failed tile range cleans up .tmp and writes no pack.
    let home_fail = temp_home("fail");
    let paths_fail = VaultPaths::new(&home_fail);
    let (endpoints_f, stop_f) = spawn_mock_openfreemap(
        Arc::new(build_test_pmtiles()),
        ServerMode::FailTileRange,
        None,
    );
    let err_f = download_pack(
        &client,
        &endpoints_f,
        &paths_fail,
        DownloadRequest {
            name: "Failed".into(),
            region: None,
            country: None,
            bbox: tiny_bbox(),
        },
        &AtomicBool::new(false),
        |_| {},
    )
    .await
    .unwrap_err();
    stop_f.store(true, Ordering::Relaxed);
    assert_eq!(err_f.kind(), "network");
    assert!(load_packs(&paths_fail).unwrap().is_empty());
    let leftover_f: Vec<_> = std::fs::read_dir(paths_fail.maps_packs_dir())
        .map(|it| it.flatten().collect())
        .unwrap_or_default();
    assert!(leftover_f.is_empty());
    let _ = std::fs::remove_dir_all(&home_fail);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn rejects_http_200_when_server_ignores_range_header() {
    let home = temp_home("range200");
    let paths = VaultPaths::new(&home);
    let (endpoints, stop) = spawn_mock_openfreemap(
        Arc::new(build_test_pmtiles()),
        ServerMode::IgnoreRangeReturn200,
        None,
    );
    let client = build_http_client().unwrap();
    let err = download_pack(
        &client,
        &endpoints,
        &paths,
        DownloadRequest {
            name: "NoRange".into(),
            region: None,
            country: None,
            bbox: tiny_bbox(),
        },
        &AtomicBool::new(false),
        |_| {},
    )
    .await
    .unwrap_err();
    stop.store(true, Ordering::Relaxed);
    assert_eq!(err.kind(), "network");
    assert!(err.to_string().contains("byte-range"));
    assert!(load_packs(&paths).unwrap().is_empty());
    let _ = std::fs::remove_dir_all(&home);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn resolves_nested_two_level_pmtiles_leaf_directories() {
    let ed = lon_lat_to_tile(-3.185, 55.955, 14);
    let ed_id = zxy_to_tile_id(ed.z, ed.x, ed.y).unwrap();
    let t_ed = gzip_bytes(b"nested-edinburgh-z14");

    // Level 2 leaf holds the actual tile entry.
    let leaf2 = gzip_bytes(&encode_directory(&[DirEntry {
        tile_id: ed_id,
        offset: 0,
        length: t_ed.len() as u32,
        run_length: 1,
    }]));
    // Level 1 leaf points to Level 2 leaf (run_length = 0).
    let leaf1 = gzip_bytes(&encode_directory(&[DirEntry {
        tile_id: ed_id,
        offset: 0,
        length: leaf2.len() as u32,
        run_length: 0,
    }]));
    // Root points to Level 1 leaf starting after leaf2.
    let root = gzip_bytes(&encode_directory(&[DirEntry {
        tile_id: 0,
        offset: leaf2.len() as u64,
        length: leaf1.len() as u32,
        run_length: 0,
    }]));

    let root_off = PMTILES_HEADER_LEN as u64;
    let leaf_off = root_off + root.len() as u64;
    let leaf_len = (leaf2.len() + leaf1.len()) as u64;
    let tile_off = leaf_off + leaf_len;

    let mut hdr = vec![0_u8; PMTILES_HEADER_LEN];
    hdr[0..7].copy_from_slice(b"PMTiles");
    hdr[7] = 3;
    hdr[8..16].copy_from_slice(&root_off.to_le_bytes());
    hdr[16..24].copy_from_slice(&(root.len() as u64).to_le_bytes());
    hdr[40..48].copy_from_slice(&leaf_off.to_le_bytes());
    hdr[48..56].copy_from_slice(&leaf_len.to_le_bytes());
    hdr[56..64].copy_from_slice(&tile_off.to_le_bytes());
    hdr[64..72].copy_from_slice(&(t_ed.len() as u64).to_le_bytes());
    hdr[96] = 1;
    hdr[97] = 2;
    hdr[98] = 2;
    hdr[99] = 1;
    hdr[101] = 14;

    let mut pmtiles = hdr;
    pmtiles.extend_from_slice(&root);
    pmtiles.extend_from_slice(&leaf2);
    pmtiles.extend_from_slice(&leaf1);
    pmtiles.extend_from_slice(&t_ed);

    let home = temp_home("nested-leaf");
    let paths = VaultPaths::new(&home);
    let (endpoints, stop) = spawn_mock_openfreemap(Arc::new(pmtiles), ServerMode::Ok, None);
    let client = build_http_client().unwrap();
    let pack = download_pack(
        &client,
        &endpoints,
        &paths,
        DownloadRequest {
            name: "Nested".into(),
            region: None,
            country: None,
            bbox: tiny_bbox(),
        },
        &AtomicBool::new(false),
        |_| {},
    )
    .await
    .unwrap();
    stop.store(true, Ordering::Relaxed);
    assert_eq!(pack.tile_count, 1);
    assert_eq!(
        read_tile_from_packs(&paths, ed.z, ed.x, ed.y)
            .unwrap()
            .unwrap(),
        b"nested-edinburgh-z14"
    );
    let _ = std::fs::remove_dir_all(&home);
}
