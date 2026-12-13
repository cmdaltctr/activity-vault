//! Route MCP tool tests: permission order, no HTTP before permission, privacy redaction at
//! "Stats only", and safe upstream errors. Photon and Valhalla are local fake servers.

use std::fs;
use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

use rmcp::handler::server::wrapper::Parameters;
use serde_json::{Value, json};
use vault_core::domain::AgentAccess;
use vault_core::paths::VaultPaths;
use vault_core::profiles::ProfileStore;
use vault_core::queries::agent::AgentVault;
use vault_core::{Error, Uuid};

use super::super::{Network, VaultServer};
use crate::maps::MapEndpoints;
use crate::net_throttle::FileThrottle;
use crate::routes::RoutingEndpoints;
use crate::routes::fake_http::{
    FakeServer, PARK_PATH, assert_no_connection, silent_listener, valhalla_reply,
};

/// A temporary home folder, removed when the test ends.
struct TempHome(PathBuf);

impl TempHome {
    fn new() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "activity-vault-mcp-routes-{}-{n}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
}

impl Drop for TempHome {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

struct Setup {
    server: VaultServer,
    paths: VaultPaths,
    profile: String,
    id: Uuid,
    _home: TempHome,
}

/// One profile at `access` with route writes `write_routes`, and a server whose Photon
/// and Valhalla URLs point at `photon_base` and `valhalla_base`.
fn setup(access: AgentAccess, write_routes: bool, photon_base: &str, valhalla_base: &str) -> Setup {
    let home = TempHome::new();
    let paths = VaultPaths::new(&home.0);
    let store = ProfileStore::with_zone_source(paths.clone(), || "UTC".to_owned());
    let id = store.create("Alex", "blue").unwrap().id;
    store.set_agent_access(id, access).unwrap();
    store.set_agent_write_routes(id, write_routes).unwrap();
    fs::create_dir_all(paths.profile_dir(id)).unwrap();
    let net = Network {
        map_endpoints: MapEndpoints {
            photon_base_url: format!("{photon_base}/api/"),
            ..MapEndpoints::default()
        },
        routing_endpoints: RoutingEndpoints {
            valhalla_route_url: format!("{valhalla_base}/route"),
        },
        photon_throttle: FileThrottle::new(
            paths.net_dir().join("photon.throttle"),
            Duration::from_millis(1),
        ),
        valhalla_throttle: FileThrottle::new(
            paths.net_dir().join("valhalla.throttle"),
            Duration::from_millis(1),
        ),
        client: std::sync::Mutex::default(),
    };
    Setup {
        server: VaultServer::with_network(AgentVault::new(paths.clone()), net),
        paths,
        profile: id.to_string(),
        id,
        _home: home,
    }
}

fn input<T: serde::de::DeserializeOwned>(value: Value) -> Parameters<T> {
    Parameters(serde_json::from_value(value).unwrap())
}

fn plan_args(profile: &str, save: bool) -> Value {
    json!({
        "profile_id": profile,
        "waypoints": [{ "lat": 51.507, "lon": -0.166 }, { "lat": 51.5097, "lon": -0.166 }],
        "sport": "walking",
        "hill_preference": "flat",
        "save": save,
        "name": "Park Loop 4k",
        "notes": "Near the lake",
    })
}

/// Calls every search, plan and write tool and returns their outcomes.
async fn call_write_tools(s: &Setup) -> Vec<Result<String, String>> {
    let p = &s.profile;
    vec![
        s.server
            .search_places(input(json!({ "profile_id": p, "query": "Hyde Park" })))
            .await,
        s.server.plan_route(input(plan_args(p, true))).await,
        s.server
            .save_route(input(json!({
                "profile_id": p, "name": "Loop", "sport": "walking",
                "points": [{ "lat": 51.5, "lon": -0.1 }, { "lat": 51.6, "lon": -0.1 }]
            })))
            .await,
        s.server
            .delete_route(input(json!({ "profile_id": p, "route_id": "r1" })))
            .await,
    ]
}

fn listeners() -> ((TcpListener, String), (TcpListener, String)) {
    (silent_listener(), silent_listener())
}

#[tokio::test]
async fn every_route_tool_refuses_a_profile_that_is_not_shared() {
    let ((photon, photon_base), (valhalla, valhalla_base)) = listeners();
    let s = setup(AgentAccess::Off, true, &photon_base, &valhalla_base);
    let mut outcomes = call_write_tools(&s).await;
    outcomes.push(
        s.server
            .list_routes(input(json!({ "profile_id": s.profile })))
            .await,
    );
    outcomes.push(
        s.server
            .get_route(input(json!({ "profile_id": s.profile, "route_id": "r1" })))
            .await,
    );
    for outcome in outcomes {
        assert_eq!(outcome, Err(Error::ProfileNotAvailable.to_string()));
    }
    assert_no_connection(&photon);
    assert_no_connection(&valhalla);
}

#[tokio::test]
async fn search_plan_and_writes_send_nothing_while_route_writes_are_off() {
    let ((photon, photon_base), (valhalla, valhalla_base)) = listeners();
    let s = setup(
        AgentAccess::StatsRoutes,
        false,
        &photon_base,
        &valhalla_base,
    );
    for outcome in call_write_tools(&s).await {
        assert_eq!(outcome, Err(Error::RouteWritesNotAllowed.to_string()));
    }
    assert_no_connection(&photon);
    assert_no_connection(&valhalla);
    assert!(!s.paths.routes_file(s.id).exists());
    assert_eq!(
        s.server
            .list_routes(input(json!({ "profile_id": s.profile })))
            .await,
        Ok("[]".to_owned())
    );
}

#[tokio::test]
async fn search_places_sends_only_the_query_and_returns_public_matches() {
    let body = json!({ "features": [{
        "geometry": { "type": "Point", "coordinates": [-0.1657, 51.5073] },
        "properties": { "name": "Hyde Park", "city": "London", "country": "United Kingdom" }
    }] })
    .to_string();
    let photon = FakeServer::start(vec![("200 OK", body)]);
    let (valhalla, valhalla_base) = silent_listener();
    let s = setup(AgentAccess::Stats, true, &photon.base, &valhalla_base);
    let text = s
        .server
        .search_places(input(
            json!({ "profile_id": s.profile, "query": " Hyde Park London " }),
        ))
        .await
        .unwrap();
    let places: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(places[0]["name"], "Hyde Park");
    assert_eq!(places[0]["lat"], 51.5073);
    assert_eq!(places[0]["bounds"], Value::Null);
    let request = photon.requests().remove(0);
    assert!(
        request.starts_with("GET /api/?q=Hyde+Park+London&limit=6 HTTP/1.1"),
        "{request}"
    );
    assert_no_connection(&valhalla);
}

#[tokio::test]
async fn plan_route_at_stats_only_saves_without_names_or_coordinates() {
    let rising: Vec<Option<f64>> = (0..=10).map(|i| Some(20.0 + f64::from(i))).collect();
    let valhalla = FakeServer::start(vec![("200 OK", valhalla_reply(&PARK_PATH, &rising))]);
    let (photon, photon_base) = silent_listener();
    let s = setup(AgentAccess::Stats, true, &photon_base, &valhalla.base);
    let text = s
        .server
        .plan_route(input(plan_args(&s.profile, true)))
        .await
        .unwrap();
    let planned: Value = serde_json::from_str(&text).unwrap();
    for hidden in ["name", "notes", "bounds", "points"] {
        assert!(planned.get(hidden).is_none(), "{hidden} leaked: {planned}");
    }
    assert_eq!(planned["source"], "routed");
    assert_eq!(planned["sport"], "walking");
    assert_eq!(planned["elevationAvailable"], true);
    assert!(planned["estimatedTimeS"].as_u64().unwrap() > 0);
    let request = valhalla.requests().remove(0);
    assert!(
        request
            .to_ascii_lowercase()
            .contains("x-client-id: activity-vault.desktop")
    );
    assert!(!request.contains("Park Loop"), "only waypoints are sent");

    let saved =
        vault_core::routes::get_route(&s.paths, s.id, planned["id"].as_str().unwrap()).unwrap();
    assert_eq!(saved.name, "Park Loop 4k");
    let listed = s
        .server
        .list_routes(input(json!({ "profile_id": s.profile })))
        .await
        .unwrap();
    assert!(!listed.contains("Park Loop"), "{listed}");
    assert_eq!(
        s.server
            .get_route(input(
                json!({ "profile_id": s.profile, "route_id": saved.id })
            ))
            .await,
        Err(Error::PositionsNotShared.to_string())
    );
    assert_no_connection(&photon);
}

#[tokio::test]
async fn plan_route_preview_at_stats_and_routes_has_bounds_and_saves_nothing() {
    let valhalla = FakeServer::start(vec![("200 OK", valhalla_reply(&PARK_PATH, &[None; 11]))]);
    let (_photon, photon_base) = silent_listener();
    let s = setup(AgentAccess::StatsRoutes, true, &photon_base, &valhalla.base);
    let text = s
        .server
        .plan_route(input(plan_args(&s.profile, false)))
        .await
        .unwrap();
    let planned: Value = serde_json::from_str(&text).unwrap();
    assert!(planned.get("id").is_none());
    assert_eq!(planned["name"], "Park Loop 4k");
    assert_eq!(planned["bounds"]["minLat"], 51.507);
    assert_eq!(planned["elevationAvailable"], false);
    assert!(!s.paths.routes_file(s.id).exists());
}

#[tokio::test]
async fn a_refused_route_gives_a_fixed_message_and_saves_nothing() {
    let echo =
        r#"{"error_code":442,"error":"No path could be found for input 51.507000,-0.166000"}"#;
    let valhalla = FakeServer::start(vec![("400 Bad Request", echo.to_owned())]);
    let (_photon, photon_base) = silent_listener();
    let s = setup(AgentAccess::StatsRoutes, true, &photon_base, &valhalla.base);
    let outcome = s
        .server
        .plan_route(input(plan_args(&s.profile, true)))
        .await;
    assert_eq!(
        outcome,
        Err("No path connects these waypoints. Try moving them.".to_owned())
    );
    assert!(!s.paths.routes_file(s.id).exists());
}

#[tokio::test]
async fn invalid_plan_inputs_are_refused_before_any_request() {
    let (valhalla, valhalla_base) = silent_listener();
    let (_photon, photon_base) = silent_listener();
    let s = setup(AgentAccess::Stats, true, &photon_base, &valhalla_base);
    let mut eleven = plan_args(&s.profile, false);
    eleven["waypoints"] = json!(
        (0..11)
            .map(|i| json!({ "lat": 51.5 + f64::from(i) * 0.001, "lon": -0.166 }))
            .collect::<Vec<_>>()
    );
    let mut replace_unsaved = plan_args(&s.profile, false);
    replace_unsaved["id"] = json!("r1");
    for args in [eleven, replace_unsaved] {
        assert!(s.server.plan_route(input(args)).await.is_err());
    }
    assert_no_connection(&valhalla);
}

#[tokio::test]
async fn agents_save_and_delete_their_routes_but_not_owner_imports() {
    let (_photon, photon_base) = silent_listener();
    let (_valhalla, valhalla_base) = silent_listener();
    let s = setup(AgentAccess::StatsRoutes, true, &photon_base, &valhalla_base);
    let text = s
        .server
        .save_route(input(json!({
            "profile_id": s.profile, "name": "Loop", "sport": "walking", "notes": "Flat",
            "points": [{ "lat": 51.5, "lon": -0.1, "altitude_m": 10.0 }, { "lat": 51.501, "lon": -0.1 }]
        })))
        .await
        .unwrap();
    let saved: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(saved["source"], "manual");
    assert_eq!(saved["name"], "Loop");
    assert!(saved.get("points").is_none());
    let route_id = saved["id"].as_str().unwrap();
    let deleted = s
        .server
        .delete_route(input(
            json!({ "profile_id": s.profile, "route_id": route_id }),
        ))
        .await
        .unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(&deleted).unwrap(),
        json!({ "deletedRouteId": route_id, "unlinkedEntryCount": 0 })
    );

    let gpx = br#"<gpx><trk><trkseg><trkpt lat="51.5" lon="-0.1"/><trkpt lat="51.501" lon="-0.1"/></trkseg></trk></gpx>"#;
    let owned =
        vault_core::routes::import_gpx_route(&s.paths, s.id, gpx, Some("Owner"), 1).unwrap();
    let refused = s
        .server
        .delete_route(input(
            json!({ "profile_id": s.profile, "route_id": owned.id }),
        ))
        .await
        .unwrap_err();
    assert!(
        refused.contains("can only be changed in Activity Vault"),
        "{refused}"
    );
    assert!(vault_core::routes::get_route(&s.paths, s.id, &owned.id).is_ok());
}
