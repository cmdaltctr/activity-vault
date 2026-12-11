//! The nine MCP tools. Each one parses its input, runs one [`AgentVault`] method on a
//! blocking thread and returns the result as JSON text. A vault-core error becomes a tool
//! error with its plain message; nothing panics into the protocol.

use std::sync::Arc;

use rmcp::handler::server::router::tool::ToolRouter;
use rmcp::handler::server::wrapper::Parameters;
use rmcp::model::{Implementation, ServerCapabilities, ServerConfig};
use rmcp::{ServerHandler, tool, tool_handler, tool_router};
use serde::Serialize;
use vault_core::queries::agent::AgentVault;

use super::params::{
    ActivityInput, ListActivitiesInput, LogsInput, SleepRangeInput, SqlInput, TotalsInput,
    TrainingFitnessInput,
};

/// What a tool returns: JSON text on success, a plain message on failure.
type ToolResult = Result<String, String>;

const INSTRUCTIONS: &str = "Read-only access to Activity Vault, a local archive of Garmin \
activities. Call list_profiles first; only profiles the owner shared are listed. Units: \
metres, seconds, metres per second, beats per minute. Times are Unix seconds (UTC); local \
time is start_time_utc + utc_offset_s.";

const SQL_DESCRIPTION: &str = "Run exactly one read-only SQLite SELECT on a profile. Stops \
after 2 seconds and returns at most 500 rows (truncated is true when rows were cut). \
Readable tables: activities (id, device_serial, time_created, sport, sub_sport, \
start_time_utc, utc_offset_s, offset_estimated, distance, elapsed_time, moving_time, timer_time, \
ascent, descent, min_altitude, max_altitude, avg_heart_rate, max_heart_rate, calories, \
avg_speed, max_speed, avg_cadence, max_cadence, steps, avg_power, max_power, \
aerobic_training_effect, anaerobic_training_effect, hr_zones_json, pool_length, num_lengths), \
laps (activity_id, lap_index, start_time_utc, elapsed_time, moving_time, timer_time, distance, \
avg_speed, max_speed, avg_gap, avg_heart_rate, max_heart_rate, ascent, descent, calories, \
avg_power, avg_cadence), activity_efforts (activity_id, sport_group, category, duration_s, \
distance_m, value), monitoring_days (local_date, steps, distance_m, resting_hr, min_hr, max_hr), \
monitoring_hr_samples (local_date, minute_of_day, heart_rate), monitoring_step_buckets \
(local_date, hour_of_day, steps), devices (serial, product). From Garmin Connect JSON \
(calendar_date is YYYY-MM-DD, *_utc times are Unix seconds UTC): sleep_nights (calendar_date, \
sleep_start_utc, sleep_end_utc, deep_sleep_s, light_sleep_s, rem_sleep_s, awake_sleep_s, \
unmeasurable_s, confirmation_type, retro), abnormal_hr_events (event_utc, hr_value, \
calendar_date, threshold_value, device_serial), vo2_max_records (calendar_date, sport, \
timestamp_utc, sub_sport, vo2_max, garmin_activity_id), max_met_metrics (calendar_date, sport, \
vo2_max, max_met, max_met_category, fitness_age, fitness_age_description, calibrated), \
training_history (calendar_date, sport, timestamp_utc, sub_sport, training_status, \
fitness_level_trend, load_level_trend, weekly_load_sum, load_tunnel_min, load_tunnel_max), \
hydration_logs (calendar_date, timestamp_local, hydration_source, garmin_activity_id, value_ml, \
estimated_sweat_loss_ml, measured_sweat_loss_ml, capped), gear (gear_key, display_name, \
make_name, model_name, gear_type, status, date_begin, date_end, max_distance_m, \
reported_distance_m, reported_activities), imported_workouts (workout_key, name, sport, \
description, estimated_duration_s, estimated_distance_m, updated_date, steps_json), \
imported_training_plans (plan_key, name, plan_type, sport, start_date, end_date, status, \
sessions_json), weekly_training_reports (week_start_date, week_end_date, activity_count, \
distance_m, duration_s, calories, summary_json); each also has source_sha256. streams (activity_id, sample_count, \
min_lat, max_lat, min_lon, max_lon) only when the profile shares routes. Binary columns cannot \
be returned.";

/// The MCP server: the tools over one [`AgentVault`].
#[derive(Debug, Clone)]
pub struct VaultServer {
    vault: Arc<AgentVault>,
    tool_router: ToolRouter<Self>,
}

#[tool_router(router = tool_router)]
impl VaultServer {
    /// A server over `vault`.
    pub fn new(vault: AgentVault) -> Self {
        Self {
            vault: Arc::new(vault),
            tool_router: Self::tool_router(),
        }
    }

    /// Runs `work` on a blocking thread with a fresh view of the vault, then turns the
    /// result into JSON text or a plain error message.
    async fn call<T, F>(&self, tool: &'static str, work: F) -> ToolResult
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

    #[tool(
        description = "List the profiles the owner shared with agents: id, name and \
        access (stats, or stats_routes when positions are shared)."
    )]
    async fn list_profiles(&self) -> ToolResult {
        self.call("list_profiles", |v| plain(v.list_profiles()))
            .await
    }

    #[tool(
        description = "List a profile's activities, newest first. Optional filters: \
        sport, local year, local date range from and to (YYYY-MM-DD, both included)."
    )]
    async fn list_activities(
        &self,
        Parameters(input): Parameters<ListActivitiesInput>,
    ) -> ToolResult {
        self.call("list_activities", move |v| {
            plain(v.list_activities(&input.profile_id, &input.filter()))
        })
        .await
    }

    #[tool(
        description = "Get one activity's summary, recording device and laps. Holds no \
        positions."
    )]
    async fn get_activity(&self, Parameters(input): Parameters<ActivityInput>) -> ToolResult {
        self.call("get_activity", move |v| {
            plain(v.get_activity(&input.profile_id, input.activity_id))
        })
        .await
    }

    #[tool(
        description = "Get one activity's time series, thinned to at most 1,000 points: \
        time, distance, altitude, heart rate, speed, cadence, temperature. Latitude, \
        longitude and route bounds only when the profile shares routes."
    )]
    async fn get_activity_series(
        &self,
        Parameters(input): Parameters<ActivityInput>,
    ) -> ToolResult {
        self.call("get_activity_series", move |v| {
            plain(v.get_series(&input.profile_id, input.activity_id))
        })
        .await
    }

    #[tool(
        description = "Get totals per sport (count, distance, moving time, ascent) for a \
        local year, a year and month, or a date range from and to (YYYY-MM-DD). The same \
        numbers as the app's totals page."
    )]
    async fn get_totals(&self, Parameters(input): Parameters<TotalsInput>) -> ToolResult {
        self.call("get_totals", move |v| {
            let period = input.period()?;
            plain(v.totals(&input.profile_id, &period))
        })
        .await
    }

    #[tool(
        description = "Get sleep for a profile: nights counted, average total, deep, light, \
        REM and awake seconds, and one point per day, week or month. range is day1, days7, \
        weeks4, year1, all or custom (custom needs start_date). end_date (YYYY-MM-DD) is the \
        last local date. day1 also returns that night's sleepStartUtc and sleepEndUtc (Unix \
        seconds), its confirmation type and Garmin's retro flag. availableYears lists \
        the years with nights, newest first."
    )]
    async fn get_sleep_summary(
        &self,
        Parameters(input): Parameters<SleepRangeInput>,
    ) -> ToolResult {
        self.call("get_sleep_summary", move |v| {
            let range = input.parsed_range()?;
            plain(v.sleep_summary(
                &input.profile_id,
                range,
                input.start_date.as_deref(),
                &input.end_date,
            ))
        })
        .await
    }

    #[tool(
        description = "Get training and fitness for a profile: the latest VO2 Max, fitness \
        age, training status and weekly training load (weeklyLoad, with the optimal load \
        tunnel tunnelMin and tunnelMax), and their history (vo2MaxPoints, loadPoints, \
        statusHistory). availableYears lists the years with values, newest first. Optional sport (for \
        example running or cycling); the reply lists the sports that have values. range is \
        day1, days7, weeks4, year1, all or custom (custom needs start_date). end_date \
        (YYYY-MM-DD) is the last local date."
    )]
    async fn get_training_fitness(
        &self,
        Parameters(input): Parameters<TrainingFitnessInput>,
    ) -> ToolResult {
        self.call("get_training_fitness", move |v| {
            let range = input.parsed_range()?;
            plain(v.training_fitness(
                &input.profile_id,
                input.sport.as_deref(),
                range,
                input.start_date.as_deref(),
                &input.end_date,
            ))
        })
        .await
    }

    #[tool(description = SQL_DESCRIPTION)]
    async fn run_sql(&self, Parameters(input): Parameters<SqlInput>) -> ToolResult {
        self.call("run_sql", move |v| {
            plain(v.run_sql(&input.profile_id, &input.sql))
        })
        .await
    }

    #[tool(
        description = "Read recent privacy-safe Activity Vault diagnostic logs (no GPS, file \
        paths, profile names or watch serials) to diagnose app, import, watch, rebuild or iCloud \
        issues. Optional filters: level (info, warn, error), target (app, profile, import, \
        rebuild, watch, icloud, mcp), and limit (default 200, max 500)."
    )]
    async fn get_app_logs(&self, Parameters(input): Parameters<LogsInput>) -> ToolResult {
        self.call("get_app_logs", move |v| {
            let level = input.parsed_level()?;
            let limit = input
                .limit
                .map(|n| usize::try_from(n).unwrap_or(usize::MAX));
            plain(v.app_logs(level, input.target.as_deref(), limit))
        })
        .await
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
fn plain<T>(result: vault_core::Result<T>) -> Result<T, String> {
    result.map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_server_offers_exactly_the_nine_tools() {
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
                "get_activity",
                "get_activity_series",
                "get_app_logs",
                "get_sleep_summary",
                "get_totals",
                "get_training_fitness",
                "list_activities",
                "list_profiles",
                "run_sql"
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
            assert!(SQL_DESCRIPTION.contains(&listed), "missing: {listed}");
        }
        assert!(!SQL_DESCRIPTION.contains("files ("));
        drop(conn);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
