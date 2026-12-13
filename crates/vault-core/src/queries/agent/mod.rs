//! What an AI agent may read and write through MCP, checked on every call.
//!
//! [`AgentVault`] is the whole agent surface. The MCP tools in `src-tauri` only parse
//! input, call one method here and turn the result into JSON. Each method:
//!
//! 1. Reads the profile's access level (and the workout or route write toggle for writes) from
//!    `profiles.json` (never cached, so a change in the app applies at once). `off`, an
//!    unknown ID or a malformed ID all give [`Error::ProfileNotAvailable`], so an agent
//!    cannot tell a hidden profile from a missing one.
//! 2. For database reads, opens a new connection with [`open_agent`]: query-only, version
//!    check, then the allowlist authorizer.
//! 3. Runs the same query or calendar operation as the app, drops positions at "Stats
//!    only", and closes the connection when it returns.

mod calendar;
mod health;
mod library;
mod routes;
mod sql;

use std::time::Duration;

use rusqlite::Connection;
use serde::Serialize;
use uuid::Uuid;

pub use calendar::{
    DeletedWorkoutOutcome, ScheduleWorkoutAction, TrainingCalendarView, UnscheduledOutcome,
};
pub use library::{FitnessLibrary, FitnessLibrarySection};
pub use routes::{
    AgentPlannedRoute, AgentSaveRouteInput, DEFAULT_PLANNED_ROUTE_NAME, DeletedRouteOutcome,
    PlanRouteRequest,
};
pub use sql::{SQL_MAX_ROWS, SQL_TIME_LIMIT, SqlResult};

use super::{
    AGENT_MAX_POINTS, ActivityDetail, ActivityFilter, ActivityRow, Series, SeriesOptions,
    SportTotals, TotalsPeriod,
};
use crate::db::{Refusals, StreamsRule, open_agent};
use crate::domain::AgentAccess;
use crate::logging::{AgentLogsResponse, LogLevel, read_agent_logs};
use crate::paths::VaultPaths;
use crate::profiles::{Profile, ProfileStore};
use crate::{Error, Result};

/// A profile an agent may see: its level is "Stats only" or "Stats and routes".
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedProfile {
    /// Profile ID; pass it to the other tools.
    pub id: String,
    /// Profile name.
    pub name: String,
    /// `stats` or `stats_routes`.
    pub access: AgentAccess,
    /// Whether this profile allows AI agents to create, edit, delete or schedule workouts.
    pub can_write_workouts: bool,
    /// Whether this profile allows AI agents to search places, plan routes and save or
    /// delete their own routes.
    pub can_write_routes: bool,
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

    /// The profiles whose level is not `off`, in creation order. Never exposes `sex` or
    /// `birth_year`.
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
                can_write_workouts: p.agent_write_workouts,
                can_write_routes: p.agent_write_routes,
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
        let (_, _, conn, _) = self.open(profile, false)?;
        super::list_activities(&conn, filter)
    }

    /// One activity's summary and laps. The summary holds no coordinates at any level.
    ///
    /// # Errors
    /// See the module docs; then as [`super::get_activity`].
    pub fn get_activity(&self, profile: &str, id: i64) -> Result<ActivityDetail> {
        let (_, _, conn, _) = self.open(profile, false)?;
        super::get_activity(&conn, id)
    }

    /// One activity's series, thinned to [`AGENT_MAX_POINTS`]. Positions and route bounds
    /// only at "Stats and routes".
    ///
    /// # Errors
    /// See the module docs; then as [`super::get_series`].
    pub fn get_series(&self, profile: &str, id: i64) -> Result<Series> {
        let (_, level, conn, _) = self.open(profile, false)?;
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
        let (_, _, conn, _) = self.open(profile, false)?;
        super::totals(&conn, period)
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
        let (_, _, mut conn, refusals) = self.open(profile, true)?;
        sql::run_sql(&mut conn, sql, limit, &refusals)
    }

    /// Loads a shared profile (`stats` or `stats_routes`), returning
    /// [`Error::ProfileNotAvailable`] for a malformed ID, unknown ID or `off` profile.
    fn shared_profile(&self, profile: &str) -> Result<(Uuid, Profile)> {
        let id = Uuid::parse_str(profile).map_err(|_| Error::ProfileNotAvailable)?;
        let record = match self.profiles.get(id) {
            Ok(record) => record,
            Err(Error::NotFound(_)) => return Err(Error::ProfileNotAvailable),
            Err(other) => return Err(other),
        };
        if record.agent_access == AgentAccess::Off {
            return Err(Error::ProfileNotAvailable);
        }
        Ok((id, record))
    }

    /// Checks that `profile` exists and is shared (`stats` or `stats_routes`).
    ///
    /// Returns [`Error::ProfileNotAvailable`] for a malformed ID, unknown ID or `off`
    /// profile. Propagates storage errors (`Json`, `Io`) untouched.
    pub(super) fn require_read(&self, profile: &str) -> Result<(Uuid, AgentAccess)> {
        let (id, record) = self.shared_profile(profile)?;
        Ok((id, record.agent_access))
    }

    /// Checks that `profile` exists, is shared, has workout writes enabled, and still
    /// has its profile folder on disk.
    ///
    /// Returns [`Error::ProfileNotAvailable`] for a malformed ID, unknown ID, `off`
    /// profile (even if `agent_write_workouts` was enabled earlier) or a removed profile
    /// folder, and [`Error::WritesNotAllowed`] when the profile is shared with workout
    /// writes off.
    pub(super) fn require_write(&self, profile: &str) -> Result<Uuid> {
        let (id, record) = self.shared_profile(profile)?;
        if !record.agent_write_workouts {
            return Err(Error::WritesNotAllowed);
        }
        if !self.paths.profile_dir(id).is_dir() {
            return Err(Error::ProfileNotAvailable);
        }
        Ok(id)
    }

    /// Opens a new agent database connection for an already-checked profile `id`.
    ///
    /// `free_sql` is true for the SQL tool: it may read `streams` only at "Stats and
    /// routes". Fixed queries may read it at any shared level, because they drop positions
    /// in Rust.
    pub(super) fn open_for_id(
        &self,
        id: Uuid,
        level: AgentAccess,
        free_sql: bool,
    ) -> Result<(Connection, Refusals)> {
        let rule = if free_sql && level != AgentAccess::StatsRoutes {
            StreamsRule::Deny
        } else {
            StreamsRule::Allow
        };
        open_agent(&self.paths.database(id), rule)
    }

    /// Checks read access and opens a new agent connection.
    pub(super) fn open(
        &self,
        profile: &str,
        free_sql: bool,
    ) -> Result<(Uuid, AgentAccess, Connection, Refusals)> {
        let (id, level) = self.require_read(profile)?;
        let (conn, refusals) = self.open_for_id(id, level, free_sql)?;
        Ok((id, level, conn, refusals))
    }
}

#[cfg(test)]
mod fixture;

#[cfg(test)]
mod tests;

#[cfg(test)]
mod calendar_tests;

#[cfg(test)]
mod queries_tests;

#[cfg(test)]
mod multisport_tests;
