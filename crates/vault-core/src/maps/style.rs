//! OpenFreeMap style JSON structural URL rewriter and safe offline asset path validator
//! (task 2.4, design D5, ADR-013).

use std::path::{Path, PathBuf};

use serde_json::{Map, Value, json};

use super::tiles::MAX_ZOOM;
use crate::{Error, Result};

/// Official OpenStreetMap and OpenFreeMap attribution kept on offline maps.
pub const OPENFREEMAP_ATTRIBUTION: &str = "<a href=\"https://openfreemap.org\" target=\"_blank\">OpenFreeMap</a> <a href=\"https://www.openmaptiles.org/\" target=\"_blank\">&copy; OpenMapTiles</a> Data from <a href=\"https://www.openstreetmap.org/copyright\" target=\"_blank\">OpenStreetMap</a>";

/// Core Noto Sans font stacks used by OpenFreeMap `positron` and `dark` styles.
pub const CORE_FONT_STACKS: &[&str] = &["Noto Sans Regular", "Noto Sans Bold", "Noto Sans Italic"];

/// Core Unicode glyph ranges cached locally (Latin, Extended Latin, punctuation and symbols).
pub const CORE_GLYPH_RANGES: &[&str] = &["0-255", "256-511", "512-767", "768-1023", "8192-8447"];

/// Sprite file suffixes relative to `https://tiles.openfreemap.org/sprites/ofm_f384/ofm`.
pub const SPRITE_FILES: &[&str] = &["ofm.json", "ofm.png", "ofm@2x.json", "ofm@2x.png"];

/// Rewrites an OpenFreeMap `positron` or `dark` style JSON so vector tiles, sprites and
/// glyphs route through the `av-map://` custom protocol, and drops the optional
/// `ne2_shaded` low-zoom raster layer.
///
/// # Errors
/// [`Error::InvalidInput`] if `raw_json` is not valid style JSON or has no `openmaptiles`
/// source.
pub fn rewrite_style_for_offline(raw_json: &str) -> Result<String> {
    let mut doc: Value = serde_json::from_str(raw_json)
        .map_err(|_| Error::InvalidInput("Map style JSON could not be parsed.".into()))?;
    let root = doc
        .as_object_mut()
        .ok_or_else(|| Error::InvalidInput("Map style JSON must be an object.".into()))?;

    let sources = root
        .get_mut("sources")
        .and_then(Value::as_object_mut)
        .ok_or_else(|| Error::InvalidInput("Map style JSON has no sources object.".into()))?;
    sources.remove("ne2_shaded");

    let vector_key = if sources.contains_key("openmaptiles") {
        "openmaptiles".to_owned()
    } else {
        sources
            .iter()
            .find(|(_, v)| v.get("type").and_then(Value::as_str) == Some("vector"))
            .map(|(k, _)| k.clone())
            .ok_or_else(|| {
                Error::InvalidInput("Map style JSON has no vector tile source.".into())
            })?
    };

    let mut vector_source = Map::new();
    vector_source.insert("type".into(), json!("vector"));
    vector_source.insert("tiles".into(), json!(["av-map://tiles/{z}/{x}/{y}.pbf"]));
    vector_source.insert("minzoom".into(), json!(0));
    vector_source.insert("maxzoom".into(), json!(MAX_ZOOM));
    vector_source.insert("attribution".into(), json!(OPENFREEMAP_ATTRIBUTION));
    sources.insert(vector_key, Value::Object(vector_source));

    if let Some(layers) = root.get_mut("layers").and_then(Value::as_array_mut) {
        layers.retain(|layer| layer.get("source").and_then(Value::as_str) != Some("ne2_shaded"));
    }

    root.insert("sprite".into(), json!("av-map://sprites/ofm"));
    root.insert(
        "glyphs".into(),
        json!("av-map://fonts/{fontstack}/{range}.pbf"),
    );

    serde_json::to_string(&doc)
        .map_err(|_| Error::InvalidInput("Rewritten map style could not be serialised.".into()))
}

/// Validates a relative offline asset path requested by the UI via `av-map://` and returns
/// a safe relative `PathBuf` under `maps/assets/`.
///
/// Allowed forms:
/// - `sprites/ofm.json`, `sprites/ofm.png`, `sprites/ofm@2x.json`, `sprites/ofm@2x.png`
/// - `fonts/<fontstack>/<start>-<end>.pbf`
///
/// # Errors
/// [`Error::InvalidInput`] on path traversal, absolute paths or unknown asset paths.
pub fn validate_asset_rel_path(rel_path: &str) -> Result<PathBuf> {
    if rel_path.is_empty()
        || rel_path.starts_with('/')
        || rel_path.contains('\\')
        || rel_path.contains('\0')
        || rel_path.contains("..")
    {
        return Err(Error::InvalidInput(
            "Invalid offline map asset path.".into(),
        ));
    }
    if let Some(sprite) = rel_path.strip_prefix("sprites/") {
        if SPRITE_FILES.contains(&sprite) {
            return Ok(PathBuf::from("sprites").join(sprite));
        }
        return Err(Error::InvalidInput("Unknown offline map sprite.".into()));
    }
    if let Some(rest) = rel_path.strip_prefix("fonts/") {
        let mut parts = rest.split('/');
        let (Some(stack), Some(file), None) = (parts.next(), parts.next(), parts.next()) else {
            return Err(Error::InvalidInput("Invalid offline map font path.".into()));
        };
        if !is_safe_font_stack(stack) || !is_safe_glyph_file(file) {
            return Err(Error::InvalidInput("Invalid offline map font path.".into()));
        }
        return Ok(PathBuf::from("fonts").join(stack).join(file));
    }
    Err(Error::InvalidInput(
        "Unknown offline map asset path.".into(),
    ))
}

/// Resolves a validated relative asset path inside `assets_dir`, falling back to the first
/// font in a comma-separated fontstack (e.g. `"Noto Sans Regular,Noto Sans Bold"`) when the
/// combined stack folder is not cached.
///
/// # Errors
/// [`Error::InvalidInput`] for unsafe paths.
pub fn resolve_asset_path(assets_dir: &Path, rel_path: &str) -> Result<PathBuf> {
    let safe_rel = validate_asset_rel_path(rel_path)?;
    let direct = assets_dir.join(&safe_rel);
    if direct.is_file() {
        return Ok(direct);
    }
    if let Some(rest) = rel_path.strip_prefix("fonts/")
        && let Some((stack, file)) = rest.split_once('/')
        && let Some((first_font, _)) = stack.split_once(',')
    {
        let fallback_rel = format!("fonts/{}/{file}", first_font.trim());
        if let Ok(fallback) = validate_asset_rel_path(&fallback_rel) {
            let candidate = assets_dir.join(fallback);
            if candidate.is_file() {
                return Ok(candidate);
            }
        }
    }
    Ok(direct)
}

fn is_safe_font_stack(stack: &str) -> bool {
    !stack.is_empty()
        && stack.len() <= 128
        && stack
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b' ' | b'-' | b'_' | b','))
}

fn is_safe_glyph_file(file: &str) -> bool {
    let Some(range) = file.strip_suffix(".pbf") else {
        return false;
    };
    let Some((start, end)) = range.split_once('-') else {
        return false;
    };
    !start.is_empty()
        && !end.is_empty()
        && start.bytes().all(|b| b.is_ascii_digit())
        && end.bytes().all(|b| b.is_ascii_digit())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rewrites_openfreemap_style_and_strips_ne2_shaded() {
        let sample = r#"{
            "version": 8,
            "name": "Positron",
            "sprite": "https://tiles.openfreemap.org/sprites/ofm_f384/ofm",
            "glyphs": "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
            "sources": {
                "openmaptiles": {
                    "type": "vector",
                    "url": "https://tiles.openfreemap.org/planet"
                },
                "ne2_shaded": {
                    "type": "raster",
                    "tiles": ["https://tiles.openfreemap.org/natural_earth/ne2sr/{z}/{x}/{y}.png"],
                    "maxzoom": 6
                }
            },
            "layers": [
                { "id": "background", "type": "background" },
                { "id": "hillshade", "type": "raster", "source": "ne2_shaded" },
                { "id": "roads", "type": "line", "source": "openmaptiles" }
            ]
        }"#;
        let rewritten = rewrite_style_for_offline(sample).unwrap();
        let val: Value = serde_json::from_str(&rewritten).unwrap();
        assert_eq!(val["sprite"], "av-map://sprites/ofm");
        assert_eq!(val["glyphs"], "av-map://fonts/{fontstack}/{range}.pbf");
        assert!(val["sources"].get("ne2_shaded").is_none());
        assert_eq!(
            val["sources"]["openmaptiles"]["tiles"][0],
            "av-map://tiles/{z}/{x}/{y}.pbf"
        );
        assert!(val["sources"]["openmaptiles"].get("url").is_none());
        assert!(
            val["sources"]["openmaptiles"]["attribution"]
                .as_str()
                .unwrap()
                .contains("OpenStreetMap")
        );
        let layers = val["layers"].as_array().unwrap();
        assert_eq!(layers.len(), 2);
        assert_eq!(layers[0]["id"], "background");
        assert_eq!(layers[1]["id"], "roads");
    }

    #[test]
    fn validates_safe_asset_paths_and_blocks_traversal() {
        assert_eq!(
            validate_asset_rel_path("sprites/ofm.json").unwrap(),
            PathBuf::from("sprites/ofm.json")
        );
        assert_eq!(
            validate_asset_rel_path("sprites/ofm@2x.png").unwrap(),
            PathBuf::from("sprites/ofm@2x.png")
        );
        assert_eq!(
            validate_asset_rel_path("fonts/Noto Sans Regular/0-255.pbf").unwrap(),
            PathBuf::from("fonts/Noto Sans Regular/0-255.pbf")
        );
        for bad in [
            "",
            "/etc/passwd",
            "../profiles.json",
            "sprites/../packs.json",
            "sprites/other.json",
            "fonts/Noto Sans Regular/../../secret.pbf",
            "fonts/Noto Sans Regular/abc-def.pbf",
            "styles/positron.json",
        ] {
            assert!(validate_asset_rel_path(bad).is_err(), "should reject {bad}");
        }
    }
}
