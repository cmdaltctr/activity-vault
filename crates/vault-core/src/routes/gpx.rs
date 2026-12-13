//! GPX route import with the existing `roxmltree` parser (design D3).
//!
//! Reads `<trk>/<trkseg>/<trkpt>` points (all segments, in order) and falls back to
//! `<rte>/<rtept>` when the file has no track points. DTDs are refused by `roxmltree`'s
//! defaults, and files over [`MAX_GPX_BYTES`] are refused before parsing.

use roxmltree::{Document, Node};

use super::math::route_sport_for_activity;
use super::model::{MAX_ROUTE_NAME_CHARS, RoutePointInput, validate_position};
use crate::{Error, Result};

/// Largest GPX file accepted, in bytes (10 MB).
pub const MAX_GPX_BYTES: usize = 10 * 1024 * 1024;

/// Name used when the file has no usable name.
pub const FALLBACK_ROUTE_NAME: &str = "Imported Route";

/// The contents of a GPX file, ready to save as a route.
#[derive(Debug, Clone, PartialEq)]
pub struct ParsedGpx {
    /// Watch-safe name from the file (or [`FALLBACK_ROUTE_NAME`]).
    pub name: String,
    /// Route sport from the track `<type>`, else `generic`.
    pub sport: &'static str,
    /// At least 2 points, in file order.
    pub points: Vec<RoutePointInput>,
}

/// Parses a GPX file. `file_stem` is the file name without extension, used as the name
/// when the file has none.
///
/// # Errors
/// [`Error::InvalidInput`] with a plain message when the file is too large, is not UTF-8
/// XML, has a DTD, has a point with a missing or out-of-range position, or has fewer
/// than 2 points.
pub fn parse_gpx(bytes: &[u8], file_stem: Option<&str>) -> Result<ParsedGpx> {
    if bytes.len() > MAX_GPX_BYTES {
        return Err(invalid("This GPX file is larger than 10 MB."));
    }
    let text = std::str::from_utf8(bytes).map_err(|_| damaged())?;
    let doc = Document::parse(text).map_err(|_| damaged())?;
    let root = doc.root_element();
    if root.tag_name().name() != "gpx" {
        return Err(damaged());
    }

    let mut points = collect_points(root, "trkpt")?;
    let mut container = "trk";
    if points.is_empty() {
        points = collect_points(root, "rtept")?;
        container = "rte";
    }
    if points.len() < 2 {
        return Err(invalid(
            "This GPX file has fewer than 2 track or route points.",
        ));
    }

    let first_container = child_elements(root, container).next();
    let named = |node: Node<'_, '_>| child_text(node, "name").and_then(|n| sanitise_route_name(&n));
    let file_name = first_container
        .and_then(named)
        .or_else(|| child_elements(root, "metadata").find_map(named));
    let name = file_name
        .or_else(|| file_stem.and_then(sanitise_route_name))
        .unwrap_or_else(|| FALLBACK_ROUTE_NAME.to_owned());
    let sport = first_container
        .and_then(|c| child_text(c, "type"))
        .map_or("generic", |t| {
            route_sport_for_activity(&t.trim().to_lowercase())
        });

    Ok(ParsedGpx {
        name,
        sport,
        points,
    })
}

/// Turns any text into a watch-safe name: printable ASCII only, runs of spaces
/// collapsed, trimmed and cut to 15 characters. `None` when nothing is left.
#[must_use]
pub fn sanitise_route_name(raw: &str) -> Option<String> {
    let ascii: String = raw
        .chars()
        .map(|c| if c.is_whitespace() { ' ' } else { c })
        .filter(|c| (' '..='~').contains(c))
        .collect();
    let collapsed = ascii.split_whitespace().collect::<Vec<_>>().join(" ");
    let cut: String = collapsed.chars().take(MAX_ROUTE_NAME_CHARS).collect();
    let name = cut.trim_end();
    (!name.is_empty()).then(|| name.to_owned())
}

fn collect_points(root: Node<'_, '_>, tag: &str) -> Result<Vec<RoutePointInput>> {
    root.descendants()
        .filter(|n| n.is_element() && n.tag_name().name() == tag)
        .map(point)
        .collect()
}

fn point(node: Node<'_, '_>) -> Result<RoutePointInput> {
    let coordinate = |attr: &str| {
        node.attribute(attr)
            .and_then(|v| v.trim().parse::<f64>().ok())
    };
    let (Some(lat), Some(lon)) = (coordinate("lat"), coordinate("lon")) else {
        return Err(bad_point());
    };
    validate_position(lat, lon).map_err(|_| bad_point())?;
    let altitude_m = child_text(node, "ele").and_then(|t| t.trim().parse::<f64>().ok());
    Ok(RoutePointInput {
        lat,
        lon,
        altitude_m: super::model::usable_altitude(altitude_m),
    })
}

fn child_elements<'a, 'input: 'a>(
    node: Node<'a, 'input>,
    tag: &'a str,
) -> impl Iterator<Item = Node<'a, 'input>> + 'a {
    node.children()
        .filter(move |n| n.is_element() && n.tag_name().name() == tag)
}

fn child_text(node: Node<'_, '_>, tag: &str) -> Option<String> {
    child_elements(node, tag)
        .next()
        .and_then(|n| n.text())
        .map(str::to_owned)
}

fn invalid(message: &str) -> Error {
    Error::InvalidInput(message.into())
}

fn damaged() -> Error {
    invalid("This file is not a readable GPX file.")
}

fn bad_point() -> Error {
    invalid("This GPX file has a point with a missing or out-of-range position.")
}

#[cfg(test)]
#[path = "gpx_tests.rs"]
mod tests;
