//! Saved-route, place search and route planning MCP inputs (task 3.4, saved-routes D6).

use rmcp::schemars::JsonSchema;
use serde::Deserialize;
use vault_core::queries::agent::{AgentSaveRouteInput, PlanRouteRequest};
use vault_core::routes::{HillPreference, RoutePointInput, RouteWaypoint};

/// Input of `list_routes`.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
pub struct ListRoutesInput {
    /// Profile ID from `list_profiles`.
    pub profile_id: String,
}

/// Input of `get_route` and `delete_route`.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
pub struct RouteInput {
    /// Profile ID from `list_profiles`.
    pub profile_id: String,
    /// Saved route ID from `list_routes`.
    pub route_id: String,
}

/// Input of `search_places`.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
pub struct SearchPlacesInput {
    /// Profile ID from `list_profiles` (must have `canWriteRoutes: true`).
    pub profile_id: String,
    /// Public place name to look up, for example "Hyde Park London". Only this text is sent.
    pub query: String,
}

/// A position in degrees.
#[derive(Debug, Clone, Copy, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
pub struct WaypointInput {
    /// Latitude, -90 to 90.
    pub lat: f64,
    /// Longitude, -180 to 180.
    pub lon: f64,
}

/// How much the router should avoid or seek hills.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
#[schemars(crate = "rmcp::schemars")]
pub enum HillInput {
    /// Avoid hills where possible.
    Flat,
    /// No preference.
    #[default]
    Balanced,
    /// Prefer hills.
    Hilly,
}

impl From<HillInput> for HillPreference {
    fn from(hills: HillInput) -> Self {
        match hills {
            HillInput::Flat => Self::Flat,
            HillInput::Balanced => Self::Balanced,
            HillInput::Hilly => Self::Hilly,
        }
    }
}

/// Input of `plan_route`.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
pub struct PlanRouteInput {
    /// Profile ID from `list_profiles` (must have `canWriteRoutes: true`).
    pub profile_id: String,
    /// 2 to 10 ordered waypoints; no two in a row at the same place.
    pub waypoints: Vec<WaypointInput>,
    /// Route sport: walking, running, hiking, cycling or generic.
    pub sport: String,
    /// flat, balanced (default) or hilly.
    #[serde(default)]
    pub hill_preference: HillInput,
    /// Save the planned route into the profile's saved routes (default false: preview only).
    #[serde(default)]
    pub save: bool,
    /// Existing manual or routed route to replace (needs `save: true`).
    pub id: Option<String>,
    /// Name for the saved route, 1-15 printable ASCII characters (default "Planned Route").
    pub name: Option<String>,
    /// Notes for the saved route, up to 512 characters.
    pub notes: Option<String>,
}

impl PlanRouteInput {
    /// The vault-core request.
    pub fn into_core(self) -> PlanRouteRequest {
        PlanRouteRequest {
            waypoints: self
                .waypoints
                .into_iter()
                .map(|w| RouteWaypoint {
                    lat: w.lat,
                    lon: w.lon,
                })
                .collect(),
            sport: self.sport,
            hill_preference: self.hill_preference.into(),
            save: self.save,
            id: self.id,
            name: self.name,
            notes: self.notes,
        }
    }
}

/// One explicit route point.
#[derive(Debug, Clone, Copy, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
pub struct PointInput {
    /// Latitude, -90 to 90.
    pub lat: f64,
    /// Longitude, -180 to 180.
    pub lon: f64,
    /// Altitude in metres, if known.
    pub altitude_m: Option<f64>,
}

/// Input of `save_route`.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
pub struct SaveRouteInput {
    /// Profile ID from `list_profiles` (must have `canWriteRoutes: true`).
    pub profile_id: String,
    /// Existing manual or routed route to change; omit to create a new manual route.
    pub id: Option<String>,
    /// Name, 1-15 printable ASCII characters (required to create).
    pub name: Option<String>,
    /// Route sport: walking, running, hiking, cycling or generic (required to create).
    pub sport: Option<String>,
    /// Notes, up to 512 characters.
    pub notes: Option<String>,
    /// At least 2 points (required to create). New points on an existing route make it manual.
    pub points: Option<Vec<PointInput>>,
}

impl SaveRouteInput {
    /// The vault-core input.
    pub fn into_core(self) -> AgentSaveRouteInput {
        AgentSaveRouteInput {
            id: self.id,
            name: self.name,
            sport: self.sport,
            notes: self.notes,
            points: self.points.map(|points| {
                points
                    .into_iter()
                    .map(|p| RoutePointInput {
                        lat: p.lat,
                        lon: p.lon,
                        altitude_m: p.altitude_m,
                    })
                    .collect()
            }),
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::mcp::params::property_names;

    #[test]
    fn route_input_schemas_expose_expected_snake_case_fields() {
        assert_eq!(property_names::<ListRoutesInput>(), ["profile_id"]);
        assert_eq!(property_names::<RouteInput>(), ["profile_id", "route_id"]);
        assert_eq!(
            property_names::<SearchPlacesInput>(),
            ["profile_id", "query"]
        );
        assert_eq!(
            property_names::<PlanRouteInput>(),
            [
                "hill_preference",
                "id",
                "name",
                "notes",
                "profile_id",
                "save",
                "sport",
                "waypoints"
            ]
        );
        assert_eq!(
            property_names::<SaveRouteInput>(),
            ["id", "name", "notes", "points", "profile_id", "sport"]
        );
    }

    #[test]
    fn plan_route_defaults_to_a_balanced_preview() {
        let input: PlanRouteInput = serde_json::from_value(json!({
            "profile_id": "p",
            "waypoints": [{ "lat": 51.507, "lon": -0.166 }, { "lat": 51.509, "lon": -0.166 }],
            "sport": "walking",
        }))
        .unwrap();
        let core = input.into_core();
        assert_eq!(core.hill_preference, HillPreference::Balanced);
        assert!(!core.save);
        assert_eq!(core.waypoints.len(), 2);
        assert!((core.waypoints[1].lat - 51.509).abs() < 1e-12);
        assert_eq!((core.id, core.name, core.notes), (None, None, None));

        let flat: PlanRouteInput = serde_json::from_value(json!({
            "profile_id": "p", "waypoints": [], "sport": "cycling",
            "hill_preference": "flat", "save": true, "name": "Loop"
        }))
        .unwrap();
        let core = flat.into_core();
        assert_eq!(core.hill_preference, HillPreference::Flat);
        assert!(core.save);
        assert_eq!(core.name.as_deref(), Some("Loop"));
        assert_eq!(
            HillPreference::from(HillInput::Hilly),
            HillPreference::Hilly
        );
    }

    #[test]
    fn save_route_keeps_points_and_optional_altitude() {
        let input: SaveRouteInput = serde_json::from_value(json!({
            "profile_id": "p",
            "name": "Loop",
            "sport": "walking",
            "points": [{ "lat": 51.5, "lon": -0.1, "altitude_m": 12.5 }, { "lat": 51.6, "lon": -0.1 }],
        }))
        .unwrap();
        let core = input.into_core();
        let points = core.points.unwrap();
        assert_eq!(points[0].altitude_m, Some(12.5));
        assert_eq!(points[1].altitude_m, None);
        assert_eq!(core.id, None);
        assert_eq!(core.notes, None);
    }

    #[test]
    fn route_inputs_reject_unknown_or_camel_case_fields() {
        for bad in [
            json!({ "profile_id": "p", "routeId": "r" }),
            json!({ "profile_id": "p", "route_id": "r", "extra": 1 }),
        ] {
            assert!(serde_json::from_value::<RouteInput>(bad).is_err());
        }
        assert!(
            serde_json::from_value::<PlanRouteInput>(json!({
                "profile_id": "p", "waypoints": [], "sport": "walking", "hillPreference": "flat"
            }))
            .is_err()
        );
        assert!(
            serde_json::from_value::<PlanRouteInput>(json!({
                "profile_id": "p", "waypoints": [], "sport": "walking", "hill_preference": "steep"
            }))
            .is_err()
        );
        assert!(
            serde_json::from_value::<SaveRouteInput>(json!({
                "profile_id": "p", "points": [{ "lat": 1.0, "lon": 2.0, "altitudeM": 3.0 }]
            }))
            .is_err()
        );
    }
}
