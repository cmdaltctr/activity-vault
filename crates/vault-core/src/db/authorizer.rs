//! The allowlist authorizer of every MCP connection (task 10.2, design D11, ADR-008).
//!
//! SQLite asks the authorizer about each action while it prepares a statement. This one
//! allows only reads:
//!
//! - `SELECT`, recursive common table expressions and SQL functions (except
//!   `load_extension`).
//! - Reads of `activities`, `laps`, `devices`, the monitoring tables and the Garmin Connect
//!   JSON tables (schema v3, ADR-017).
//! - Reads of `streams` only when the caller allows them ([`StreamsRule`]). Its blob and
//!   route bounds hold positions.
//! - `count(*)` over a CTE or subquery. SQLite reports it as a read of a table named after
//!   the CTE, with no column. Such a name is allowed only when it is not a real table or
//!   view, so a CTE named `files` stays refused. Every read inside the CTE body is checked
//!   on its own.
//!
//! It denies everything else: `files` (source names can hold account names), `sqlite_*`
//! and `pragma_*` tables, columns of other table-valued functions, `PRAGMA`, `ATTACH`,
//! transactions and every write. Denying `PRAGMA` also stops SQL that runs
//! `PRAGMA query_only = OFF`. Temp tables cannot be created, so only the main schema can
//! hold real names.

use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use rusqlite::Connection;
use rusqlite::hooks::{AuthAction, AuthContext, Authorization};

use super::open_mcp;
use crate::Result;

/// Tables every MCP query may read.
/// The Garmin Connect JSON tables (schema v3, ADR-017) hold no positions.
const READABLE_TABLES: [&str; 17] = [
    "activities",
    "laps",
    "devices",
    "activity_efforts",
    "monitoring_days",
    "monitoring_hr_samples",
    "monitoring_step_buckets",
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

/// The table whose blob and route bounds hold positions.
const STREAMS_TABLE: &str = "streams";

/// Name prefixes that are always refused: schema tables and pragma table-valued functions
/// (`pragma_database_list` shows the database path).
const DENIED_PREFIXES: [&str; 2] = ["sqlite_", "pragma_"];

/// The one SQL function that is denied: it would load native code.
const DENIED_FUNCTION: &str = "load_extension";

/// Whether a connection may read the `streams` table.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StreamsRule {
    /// Fixed queries (series, activity) at any shared level, and the SQL tool at
    /// "Stats and routes". Fixed queries drop positions in Rust when the level is "Stats only".
    Allow,
    /// The SQL tool at "Stats only".
    Deny,
}

/// Remembers whether the authorizer refused a read of `streams`, so the caller can answer
/// "Positions are not shared for this profile." instead of a general refusal.
#[derive(Debug, Clone, Default)]
pub struct Refusals {
    streams: Arc<AtomicBool>,
}

impl Refusals {
    /// True when a statement on this connection tried to read `streams` and was refused.
    #[must_use]
    pub fn streams_refused(&self) -> bool {
        self.streams.load(Ordering::Relaxed)
    }
}

/// Opens a profile database for one MCP tool call and installs the allowlist authorizer.
///
/// The order is fixed (design D11): [`open_mcp`] opens without create, sets
/// `query_only` and the busy timeout, and checks `user_version`; only then does the
/// authorizer go in, because it denies `PRAGMA`. Drop the connection when the call ends.
///
/// # Errors
/// As [`open_mcp`]; [`crate::Error::Sqlite`] when the authorizer cannot be installed.
pub fn open_agent(path: &Path, streams: StreamsRule) -> Result<(Connection, Refusals)> {
    let mut conn = open_mcp(path)?;
    let refusals = install_allowlist(&mut conn, streams)?;
    Ok((conn, refusals))
}

/// Installs the allowlist authorizer on `conn`. Statements prepared before this call are
/// not checked, so install it before any agent SQL is prepared.
///
/// # Errors
/// [`crate::Error::Sqlite`] when the table names cannot be read or SQLite refuses the hook.
pub fn install_allowlist(conn: &mut Connection, streams: StreamsRule) -> Result<Refusals> {
    let real = real_tables(conn)?;
    let refusals = Refusals::default();
    let flag = Arc::clone(&refusals.streams);
    conn.authorizer(Some(move |ctx: AuthContext<'_>| {
        match decide(ctx.action, streams, &real) {
            Decision::Allow => Authorization::Allow,
            Decision::Deny => Authorization::Deny,
            Decision::DenyStreams => {
                flag.store(true, Ordering::Relaxed);
                Authorization::Deny
            }
        }
    }))?;
    Ok(refusals)
}

/// The names of the real tables and views in the main schema, in lower case.
fn real_tables(conn: &Connection) -> Result<Vec<String>> {
    let mut stmt =
        conn.prepare("SELECT name FROM sqlite_schema WHERE type IN ('table', 'view')")?;
    let names = stmt.query_map([], |r| r.get::<_, String>(0))?;
    let mut real = Vec::new();
    for name in names {
        real.push(name?.to_ascii_lowercase());
    }
    Ok(real)
}

/// The authorizer's answer for one action.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Decision {
    Allow,
    Deny,
    /// Deny, and remember that `streams` was asked for.
    DenyStreams,
}

/// Decides one action. Anything not listed here is denied.
fn decide(action: AuthAction<'_>, streams: StreamsRule, real: &[String]) -> Decision {
    match action {
        AuthAction::Select | AuthAction::Recursive => Decision::Allow,
        AuthAction::Function { function_name } => {
            if function_name.eq_ignore_ascii_case(DENIED_FUNCTION) {
                Decision::Deny
            } else {
                Decision::Allow
            }
        }
        AuthAction::Read {
            table_name,
            column_name,
        } => decide_read(table_name, column_name, streams, real),
        _ => Decision::Deny,
    }
}

/// Decides a read of `column` of `table`. An empty column is a whole-row read, as in
/// `count(*)`. SQLite gives the table name as written there, so names ignore case.
fn decide_read(table: &str, column: &str, streams: StreamsRule, real: &[String]) -> Decision {
    let table = table.to_ascii_lowercase();
    if DENIED_PREFIXES
        .iter()
        .any(|prefix| table.starts_with(prefix))
    {
        return Decision::Deny;
    }
    if !real.contains(&table) {
        // A CTE or subquery name: its body was authorized read by read.
        return if column.is_empty() {
            Decision::Allow
        } else {
            Decision::Deny
        };
    }
    if READABLE_TABLES.contains(&table.as_str()) {
        return Decision::Allow;
    }
    if table != STREAMS_TABLE {
        return Decision::Deny;
    }
    match streams {
        StreamsRule::Allow => Decision::Allow,
        StreamsRule::Deny => Decision::DenyStreams,
    }
}

#[cfg(test)]
#[path = "authorizer_tests.rs"]
mod tests;
