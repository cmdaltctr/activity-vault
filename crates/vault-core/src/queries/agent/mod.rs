//! What an AI agent may read through MCP, checked on every call (tasks 10.1 and 10.2,
//! design D11, spec `agent-access`).
//!
//! [`AgentVault`] is the whole agent surface. The MCP tools in `src-tauri` only parse
//! input, call one method here and turn the result into JSON. Each method:
//!
//! 1. Reads the profile's access level from `profiles.json` (never cached, so a change in
//!    the app applies at once). `off`, an unknown ID or a malformed ID all give
//!    [`Error::ProfileNotAvailable`], so an agent cannot tell a hidden profile from a
//!    missing one.
//! 2. Opens a new connection with [`open_agent`]: query-only, version check, then the
//!    allowlist authorizer.
//! 3. Runs the same query as the app, drops positions at "Stats only", and closes the
//!    connection when it returns.

mod sql;

use std::time::Duration;

use rusqlite::Connection;
use serde::Serialize;
use uuid::Uuid;

pub use sql::{SQL_MAX_ROWS, SQL_TIME_LIMIT, SqlResult};

use super::{
    AGENT_MAX_POINTS, ActivityDetail, ActivityFilter, ActivityRow, HealthRange, Series,
    SeriesOptions, SleepSummary, SportTotals, TotalsPeriod, TrainingFitnessSummary,
};
use crate::db::{Refusals, StreamsRule, open_agent};
use crate::domain::AgentAccess;
use crate::logging::{AgentLogsResponse, LogLevel, read_agent_logs};
use crate::paths::VaultPaths;
use crate::profiles::ProfileStore;
use crate::{Error, Result};

/// A profile an agent may see: its level is "Stats only" or "Stats and routes".
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SharedProfile {
    /// Profile ID; pass it to the other tools.
    pub id: String,
    /// Profile name.
    pub name: String,
    /// `stats` or `stats_routes`.
    pub access: AgentAccess,
}

/// The agent's view of the vault. Holds no connection and no cached settings.
#[derive(Debug)]
pub struct AgentVault {
    paths: VaultPaths,
    profiles: ProfileStore,
}

impl AgentVault {
    /// The agent view of the vault under `paths`.
    #[must_use]
    pub fn new(paths: VaultPaths) -> Self {
        Self {
            profiles: ProfileStore::new(paths.clone()),
            paths,
        }
    }

    /// Privacy-safe diagnostic log entries for troubleshooting (no local paths or PII).
    ///
    /// # Errors
    /// [`Error::Io`] when an existing log file cannot be read.
    pub fn app_logs(
        &self,
        level: Option<LogLevel>,
        target: Option<&str>,
        limit: Option<usize>,
    ) -> Result<AgentLogsResponse> {
        read_agent_logs(&self.paths.log_file(), level, target, limit)
    }

    /// The profiles whose level is not `off`, in creation order.
    ///
    /// # Errors
    /// [`Error::Json`] or [`Error::Io`] when `profiles.json` cannot be read.
    pub fn list_profiles(&self) -> Result<Vec<SharedProfile>> {
        Ok(self
            .profiles
            .list()?
            .into_iter()
            .filter(|p| p.agent_access != AgentAccess::Off)
            .map(|p| SharedProfile {
                id: p.id.to_string(),
                name: p.name,
                access: p.agent_access,
            })
            .collect())
    }

    /// The activities of `profile` that match `filter`, newest first.
    ///
    /// # Errors
    /// See the module docs; then as [`super::list_activities`].
    pub fn list_activities(
        &self,
        profile: &str,
        filter: &ActivityFilter,
    ) -> Result<Vec<ActivityRow>> {
        let (_, conn, _) = self.open(profile, false)?;
        super::list_activities(&conn, filter)
    }

    /// One activity's summary and laps. The summary holds no coordinates at any level.
    ///
    /// # Errors
    /// See the module docs; then as [`super::get_activity`].
    pub fn get_activity(&self, profile: &str, id: i64) -> Result<ActivityDetail> {
        let (_, conn, _) = self.open(profile, false)?;
        super::get_activity(&conn, id)
    }

    /// One activity's series, thinned to [`AGENT_MAX_POINTS`]. Positions and route bounds
    /// only at "Stats and routes".
    ///
    /// # Errors
    /// See the module docs; then as [`super::get_series`].
    pub fn get_series(&self, profile: &str, id: i64) -> Result<Series> {
        let (level, conn, _) = self.open(profile, false)?;
        let options = SeriesOptions {
            max_points: Some(AGENT_MAX_POINTS),
            include_positions: level == AgentAccess::StatsRoutes,
        };
        super::get_series(&conn, id, options)
    }

    /// Totals per sport for `period`, the same numbers as the app's totals page.
    ///
    /// # Errors
    /// See the module docs; then as [`super::totals`].
    pub fn totals(&self, profile: &str, period: &TotalsPeriod) -> Result<Vec<SportTotals>> {
        let (_, conn, _) = self.open(profile, false)?;
        super::totals(&conn, period)
    }

    /// Sleep for `range` ending on `end_date`, the same numbers as the app's Sleep page.
    /// Sleep holds no positions, so every shared level sees it.
    ///
    /// # Errors
    /// See the module docs; then as [`super::get_sleep_summary`].
    pub fn sleep_summary(
        &self,
        profile: &str,
        range: HealthRange,
        start_date: Option<&str>,
        end_date: &str,
    ) -> Result<SleepSummary> {
        let (_, conn, _) = self.open(profile, false)?;
        super::get_sleep_summary(&conn, range, start_date, end_date)
    }

    /// VO2 Max, fitness age, training status and load for `range` ending on `end_date`,
    /// the same numbers as the app's Training & Fitness page. Holds no positions.
    ///
    /// # Errors
    /// See the module docs; then as [`super::get_training_fitness_summary`].
    pub fn training_fitness(
        &self,
        profile: &str,
        sport: Option<&str>,
        range: HealthRange,
        start_date: Option<&str>,
        end_date: &str,
    ) -> Result<TrainingFitnessSummary> {
        let (_, conn, _) = self.open(profile, false)?;
        super::get_training_fitness_summary(&conn, sport, range, start_date, end_date)
    }

    /// Runs one read-only SQL statement, stopped after [`SQL_TIME_LIMIT`], returning at
    /// most [`SQL_MAX_ROWS`] rows. `streams` is readable only at "Stats and routes".
    ///
    /// # Errors
    /// See the module docs; [`Error::PositionsNotShared`] for a read of `streams` at
    /// "Stats only"; [`Error::InvalidInput`] for a refused or too slow statement.
    pub fn run_sql(&self, profile: &str, sql: &str) -> Result<SqlResult> {
        self.run_sql_within(profile, sql, SQL_TIME_LIMIT)
    }

    /// [`Self::run_sql`] with a chosen time limit, so tests need not wait 2 seconds.
    pub(crate) fn run_sql_within(
        &self,
        profile: &str,
        sql: &str,
        limit: Duration,
    ) -> Result<SqlResult> {
        let (_, mut conn, refusals) = self.open(profile, true)?;
        sql::run_sql(&mut conn, sql, limit, &refusals)
    }

    /// Checks the access level and opens a new agent connection.
    ///
    /// `free_sql` is true for the SQL tool: it may read `streams` only at "Stats and
    /// routes". Fixed queries may read it at any shared level, because they drop positions
    /// in Rust.
    fn open(&self, profile: &str, free_sql: bool) -> Result<(AgentAccess, Connection, Refusals)> {
        let id = Uuid::parse_str(profile).map_err(|_| Error::ProfileNotAvailable)?;
        let level = self.level(id)?;
        let rule = if free_sql && level != AgentAccess::StatsRoutes {
            StreamsRule::Deny
        } else {
            StreamsRule::Allow
        };
        let (conn, refusals) = open_agent(&self.paths.database(id), rule)?;
        Ok((level, conn, refusals))
    }

    /// The current level of profile `id`, read from `profiles.json` now.
    fn level(&self, id: Uuid) -> Result<AgentAccess> {
        let level = match self.profiles.get(id) {
            Ok(profile) => profile.agent_access,
            Err(Error::NotFound(_)) => AgentAccess::Off,
            Err(other) => return Err(other),
        };
        if level == AgentAccess::Off {
            return Err(Error::ProfileNotAvailable);
        }
        Ok(level)
    }
}

#[cfg(test)]
mod fixture;

#[cfg(test)]
mod tests;
