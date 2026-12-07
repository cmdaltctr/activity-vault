use std::fs;

use serde_json::json;
use vault_core::Uuid;
use vault_core::maps::storage::{MapPack, MbtilesMetadata, MbtilesPackWriter, register_pack};
use vault_core::maps::tiles::{Bbox, TileCoord, lon_lat_to_tile};

use super::ipc_harness::Harness;

const CHANNEL: &str = "__CHANNEL__:1";

fn edinburgh_bbox() -> Bbox {
    Bbox {
        min_lon: -3.30,
        min_lat: 55.89,
        max_lon: -3.10,
        max_lat: 55.99,
    }
}

fn seed_sample_pack(h: &Harness) -> (Uuid, TileCoord) {
    let pack_id = Uuid::new_v4();
    let ed_tile = lon_lat_to_tile(-3.1883, 55.9533, 14);
    let mut writer = MbtilesPackWriter::create(&h.paths.maps_packs_dir(), pack_id).unwrap();
    writer.write_tile(ed_tile, b"mvt-tile-bytes").unwrap();
    let size_bytes = writer
        .finish(&MbtilesMetadata {
            name: "Edinburgh",
            bbox: edinburgh_bbox(),
            min_zoom: 0,
            max_zoom: 14,
            planet_version: "20261122_124456_pt",
        })
        .unwrap();
    register_pack(
        &h.paths,
        MapPack {
            id: pack_id.hyphenated().to_string(),
            name: "Edinburgh".into(),
            region: Some("Scotland".into()),
            country: Some("United Kingdom".into()),
            bbox: edinburgh_bbox(),
            min_zoom: 0,
            max_zoom: 14,
            tile_count: 1,
            size_bytes,
            created_at_utc: 1_765_000_000,
            planet_version: "20261122_124456_pt".into(),
        },
    )
    .unwrap();

    let styles_dir = h.paths.maps_assets_dir().join("styles");
    let sprites_dir = h.paths.maps_assets_dir().join("sprites");
    fs::create_dir_all(&styles_dir).unwrap();
    fs::create_dir_all(&sprites_dir).unwrap();
    fs::write(styles_dir.join("positron.json"), r#"{"version":8}"#).unwrap();
    fs::write(sprites_dir.join("ofm.json"), b"{}").unwrap();
    (pack_id, ed_tile)
}

#[test]
fn list_read_and_delete_map_packs_work_over_ipc() {
    let h = Harness::new();
    assert_eq!(h.ok("list_map_packs", json!({})), json!([]));
    assert_eq!(
        h.ok("get_offline_map_style", json!({ "appearance": "light" })),
        json!(null)
    );
    let bad_style = h.err("get_offline_map_style", json!({ "appearance": "sepia" }));
    assert_eq!(bad_style["kind"], "invalid_input");

    let (pack_id, ed_tile) = seed_sample_pack(&h);

    let listed = h.ok("list_map_packs", json!({}));
    assert_eq!(listed.as_array().unwrap().len(), 1);
    assert_eq!(listed[0]["name"], "Edinburgh");

    let style = h.ok("get_offline_map_style", json!({ "appearance": "light" }));
    assert_eq!(style, json!(r#"{"version":8}"#));

    let tile_bytes = h.bytes(
        "read_offline_map_tile",
        json!({ "z": ed_tile.z, "x": ed_tile.x, "y": ed_tile.y }),
    );
    assert_eq!(tile_bytes, b"mvt-tile-bytes");

    let missing_tile = h.err(
        "read_offline_map_tile",
        json!({ "z": 14, "x": 10, "y": 10 }),
    );
    assert_eq!(missing_tile["kind"], "not_found");

    let sprite = h.bytes(
        "read_offline_map_asset",
        json!({ "path": "sprites/ofm.json" }),
    );
    assert_eq!(sprite, b"{}");

    let traversal = h.err("read_offline_map_asset", json!({ "path": "../packs.json" }));
    assert_eq!(traversal["kind"], "invalid_input");

    let missing_asset = h.err(
        "read_offline_map_asset",
        json!({ "path": "fonts/Noto Sans Regular/0-255.pbf" }),
    );
    assert_eq!(missing_asset["kind"], "not_found");

    // Delete removes the pack and its file.
    let remaining = h.ok(
        "delete_map_pack",
        json!({ "id": pack_id.hyphenated().to_string() }),
    );
    assert_eq!(remaining, json!([]));
    assert_eq!(
        h.err(
            "read_offline_map_tile",
            json!({ "z": ed_tile.z, "x": ed_tile.x, "y": ed_tile.y })
        )["kind"],
        "not_found"
    );
}

#[test]
fn queued_update_refuses_map_download_and_cancel_handles_idle() {
    let h = Harness::new();
    assert_eq!(h.ok("map_download_active", json!({})), json!(false));
    assert_eq!(h.ok("cancel_map_download", json!({})), json!(false));
    assert_eq!(
        h.ok("search_map_places", json!({ "query": "   " })),
        json!([])
    );

    // Holding a download slot reports active=true and allows cancel_map_download=true.
    {
        let _slot = h.state.begin_map_download().unwrap();
        assert_eq!(h.ok("map_download_active", json!({})), json!(true));
        assert_eq!(h.ok("cancel_map_download", json!({})), json!(true));
    }
    assert_eq!(h.ok("map_download_active", json!({})), json!(false));

    assert!(h.state.guard.queue_update());
    let err = h.err(
        "download_map_pack",
        json!({
            "name": "Edinburgh",
            "region": "Scotland",
            "country": "United Kingdom",
            "bbox": edinburgh_bbox(),
            "onProgress": CHANNEL
        }),
    );
    assert_eq!(err["kind"], "update_pending");
    assert!(err["message"].as_str().unwrap().contains("update"));
    // Keep unused import check happy for TileCoord if needed later
    let _ = TileCoord { z: 0, x: 0, y: 0 };
}
