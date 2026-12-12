//! The 21 MCP tools. Each one parses its input, runs one [`AgentVault`] method on a
//! blocking thread and returns the result as JSON text. A vault-core error becomes a tool
//! error with its plain message; nothing panics into the protocol.

mod calendar;
mod read;

use std::sync::Arc;

use rmcp::handler::server::router::tool::ToolRouter;
use rmcp::model::{Implementation, ServerCapabilities, ServerConfig};
use rmcp::{ServerHandler, tool_handler};
use serde::Serialize;
use vault_core::queries::agent::AgentVault;

/// What a tool returns: JSON text on success, a plain message on failure.
pub(super) type ToolResult = Result<String, String>;

const INSTRUCTIONS: &str = "Access to Activity Vault, a local archive of Garmin activities, \
health metrics and training calendars. Call list_profiles first; only profiles the owner shared \
are listed, with their read access (stats or stats_routes) and whether workout and calendar \
writes are enabled (canWriteWorkouts). Read tools work on every shared profile; run_sql is \
always strictly read-only. Workout and calendar write tools (save_workout, delete_workout, \
schedule_workout, unschedule_workout) are opt-in per profile and only succeed when \
canWriteWorkouts is true. Garmin watches, archived FIT files and SQLite databases are never \
modified. Units: metres, seconds, metres per second, beats per minute, millilitres. Times are \
Unix seconds (UTC); local time is start_time_utc + utc_offset_s.";

/// The MCP server: the tools over one [`AgentVault`].
#[derive(Debug, Clone)]
pub struct VaultServer {
    vault: Arc<AgentVault>,
    tool_router: ToolRouter<Self>,
}

impl VaultServer {
    /// A server over `vault`.
    pub fn new(vault: AgentVault) -> Self {
        Self {
            vault: Arc::new(vault),
            tool_router: Self::read_router() + Self::calendar_router(),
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
        let vault = Arc::clone(&self.vault);
        let outcome = tokio::task::spawn_blocking(move || work(&vault))
            .await
            .unwrap_or_else(|_| Err("The tool stopped unexpectedly. Try again.".to_owned()));
        let reply = outcome.and_then(|value| {
            serde_json::to_string(&value)
                .map_err(|_| "The result could not be turned into JSON.".to_owned())
        });
        if reply.is_err() {
            // Tool name only: arguments and messages can hold SQL or IDs.
            eprintln!("activity-vault --mcp: {tool} failed");
        }
        reply
    }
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
    fn the_server_offers_exactly_the_twenty_one_tools() {
        let server = VaultServer::new(AgentVault::new(vault_core::paths::VaultPaths::new(
            "/nowhere",
        )));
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
                "delete_workout",
                "get_activity",
                "get_activity_series",
                "get_app_logs",
                "get_fitness_library",
                "get_heart_rate_summary",
                "get_hydration_summary",
                "get_monthly_distance",
                "get_personal_records",
                "get_sleep_summary",
                "get_steps_summary",
                "get_totals",
                "get_training_calendar",
                "get_training_fitness",
                "list_abnormal_hr_events",
                "list_activities",
                "list_profiles",
                "run_sql",
                "save_workout",
                "schedule_workout",
                "unschedule_workout",
            ]
        );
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
