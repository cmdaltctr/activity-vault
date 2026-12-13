//! The 27 MCP tools. Each one parses its input, runs [`AgentVault`] methods on a blocking
//! thread (and, for `search_places` and `plan_route`, one throttled HTTP request after the
//! permission checks) and returns the result as JSON text. A vault-core error becomes a
//! tool error with its plain message; nothing panics into the protocol.

mod calendar;
mod read;
mod routes;

use std::sync::{Arc, Mutex};

use rmcp::handler::server::router::tool::ToolRouter;
use rmcp::model::{Implementation, ServerCapabilities, ServerConfig};
use rmcp::{ServerHandler, tool_handler};
use serde::Serialize;
use vault_core::paths::VaultPaths;
use vault_core::queries::agent::AgentVault;

use crate::maps::{MapEndpoints, build_http_client};
use crate::net_throttle::FileThrottle;
use crate::routes::RoutingEndpoints;

/// What a tool returns: JSON text on success, a plain message on failure.
pub(super) type ToolResult = Result<String, String>;

const INSTRUCTIONS: &str = "Access to Activity Vault, a local archive of Garmin activities, \
health metrics and training calendars. Call list_profiles first; only profiles the owner shared \
are listed, with their read access (stats or stats_routes), whether workout and calendar \
writes are enabled (canWriteWorkouts) and whether route planning is enabled (canWriteRoutes). \
Read tools (including list_routes) work on every shared profile; get_route needs stats_routes; \
run_sql is always strictly read-only. Workout and calendar write tools (save_workout, \
delete_workout, schedule_workout, unschedule_workout) are opt-in per profile and only succeed \
when canWriteWorkouts is true. Route tools that search, plan or write (search_places, \
plan_route, save_route, delete_route) only succeed when canWriteRoutes is true; search_places \
and plan_route send only the given place text or waypoints to public OpenStreetMap services. \
Garmin watches, archived FIT files and SQLite databases are never modified. Units: metres, \
seconds, metres per second, beats per minute, millilitres. Times are Unix seconds (UTC); local \
time is start_time_utc + utc_offset_s.";

/// The public services the route tools call, shared by every tool call. The throttles
/// are files under `<data>/net/`, shared with the GUI and other `--mcp` processes.
#[derive(Debug)]
pub(super) struct Network {
    /// Photon place search URL.
    pub map_endpoints: MapEndpoints,
    /// Valhalla `/route` URL.
    pub routing_endpoints: RoutingEndpoints,
    /// Cross-process >= 1 s gap between Photon requests.
    pub photon_throttle: FileThrottle,
    /// Cross-process >= 1.1 s gap between Valhalla requests.
    pub valhalla_throttle: FileThrottle,
    client: Mutex<Option<reqwest::Client>>,
}

impl Network {
    /// The real services, with throttle files in the data folder under `paths`.
    pub fn new(paths: &VaultPaths) -> Self {
        Self {
            map_endpoints: MapEndpoints::default(),
            routing_endpoints: RoutingEndpoints::default(),
            photon_throttle: FileThrottle::photon(paths),
            valhalla_throttle: FileThrottle::valhalla(paths),
            client: Mutex::default(),
        }
    }

    /// The shared HTTP client, built on first use. The lock is never held across `.await`.
    pub fn client(&self) -> Result<reqwest::Client, String> {
        let mut slot = self
            .client
            .lock()
            .map_err(|_| "The tool stopped unexpectedly. Try again.".to_owned())?;
        if let Some(client) = slot.as_ref() {
            return Ok(client.clone());
        }
        let client = build_http_client().map_err(|e| e.to_string())?;
        *slot = Some(client.clone());
        Ok(client)
    }
}

/// The MCP server: the tools over one [`AgentVault`].
#[derive(Debug, Clone)]
pub struct VaultServer {
    vault: Arc<AgentVault>,
    net: Arc<Network>,
    tool_router: ToolRouter<Self>,
}

impl VaultServer {
    /// A server over the data folder under `paths`.
    pub fn new(paths: VaultPaths) -> Self {
        let net = Network::new(&paths);
        Self::with_network(AgentVault::new(paths), net)
    }

    /// A server over `vault` that reaches the services in `net` (tests point it at local
    /// fake servers).
    pub(super) fn with_network(vault: AgentVault, net: Network) -> Self {
        Self {
            vault: Arc::new(vault),
            net: Arc::new(net),
            tool_router: Self::read_router() + Self::calendar_router() + Self::routes_router(),
        }
    }

    /// Runs `work` on a blocking thread with a fresh view of the vault, then turns the
    /// result into JSON text or a plain error message.
    pub(super) async fn call<T, F>(&self, tool: &'static str, work: F) -> ToolResult
    where
        T: Serialize,
        F: FnOnce(&AgentVault) -> Result<T, String> + Send + 'static,
        T: Send + 'static,
    {
        reply(tool, self.blocking(work).await)
    }

    /// Runs `work` on a blocking thread with a fresh view of the vault.
    pub(super) async fn blocking<T, F>(&self, work: F) -> Result<T, String>
    where
        F: FnOnce(&AgentVault) -> Result<T, String> + Send + 'static,
        T: Send + 'static,
    {
        let vault = Arc::clone(&self.vault);
        tokio::task::spawn_blocking(move || work(&vault))
            .await
            .unwrap_or_else(|_| Err("The tool stopped unexpectedly. Try again.".to_owned()))
    }
}

/// A tool outcome as JSON text or a plain error message. Logs only the tool name on
/// failure: arguments and messages can hold SQL, IDs or place names.
pub(super) fn reply<T: Serialize>(tool: &'static str, outcome: Result<T, String>) -> ToolResult {
    let reply = outcome.and_then(|value| {
        serde_json::to_string(&value)
            .map_err(|_| "The result could not be turned into JSON.".to_owned())
    });
    if reply.is_err() {
        eprintln!("activity-vault --mcp: {tool} failed");
    }
    reply
}

#[tool_handler(router = self.tool_router)]
impl ServerHandler for VaultServer {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new(
                "activity-vault",
                env!("CARGO_PKG_VERSION"),
            ))
            .with_instructions(INSTRUCTIONS)
    }
}

/// A vault-core result with the error as its plain message.
pub(super) fn plain<T>(result: vault_core::Result<T>) -> Result<T, String> {
    result.map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_server_offers_exactly_the_twenty_seven_tools() {
        let server = VaultServer::new(VaultPaths::new("/nowhere"));
        let mut names: Vec<String> = server
            .tool_router
            .list_all()
            .into_iter()
            .map(|t| t.name.to_string())
            .collect();
        names.sort();
        assert_eq!(
            names,
            [
                "delete_route",
                "delete_workout",
                "get_activity",
                "get_activity_series",
                "get_app_logs",
                "get_fitness_library",
                "get_heart_rate_summary",
                "get_hydration_summary",
                "get_monthly_distance",
                "get_personal_records",
                "get_route",
                "get_sleep_summary",
                "get_steps_summary",
                "get_totals",
                "get_training_calendar",
                "get_training_fitness",
                "list_abnormal_hr_events",
                "list_activities",
                "list_profiles",
                "list_routes",
                "plan_route",
                "run_sql",
                "save_route",
                "save_workout",
                "schedule_workout",
                "search_places",
                "unschedule_workout",
            ]
        );
    }

    /// The legs of a multisport file are separate `activities` rows; the description names
    /// the columns that link them (design D7, task 6.2).
    #[test]
    fn sql_description_explains_multisport_legs() {
        let text = read::SQL_DESCRIPTION;
        assert!(
            text.contains("activities (id, file_sha256, session_index, multisport, device_serial,"),
            "{text}"
        );
        assert!(text.contains("share file_sha256"), "{text}");
        assert!(text.contains("'transition'"), "{text}");
    }

    /// Every column of every Garmin Connect JSON table is named in the `run_sql` description,
    /// so an agent never has to guess (task 6.2).
    #[test]
    fn sql_description_names_every_json_table_column() {
        let dir =
            std::env::temp_dir().join(format!("activity-vault-mcp-sql-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let conn = vault_core::db::open_app(&dir.join("activities.db")).unwrap();
        let tables = [
            "sleep_nights",
            "abnormal_hr_events",
            "vo2_max_records",
            "max_met_metrics",
            "training_history",
            "hydration_logs",
            "gear",
            "imported_workouts",
            "imported_training_plans",
            "weekly_training_reports",
        ];
        for table in tables {
            let mut stmt = conn
                .prepare("SELECT name FROM pragma_table_info(?1) WHERE name <> 'source_sha256'")
                .unwrap();
            let columns: Vec<String> = stmt
                .query_map([table], |r| r.get(0))
                .unwrap()
                .collect::<Result<_, _>>()
                .unwrap();
            assert!(!columns.is_empty(), "{table} has no columns");
            let listed = format!("{table} ({})", columns.join(", "));
            assert!(read::SQL_DESCRIPTION.contains(&listed), "missing: {listed}");
        }
        assert!(!read::SQL_DESCRIPTION.contains("files ("));
        drop(conn);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
