//! The read-only SQL tool (task 10.2, spec agent-access "Read-only SQL tool").
//!
//! It runs exactly one statement on a connection that already has the allowlist
//! authorizer ([`crate::db::open_agent`]). A progress handler stops it after a time
//! limit, it returns at most [`SQL_MAX_ROWS`] rows, and no string or blob it builds may
//! be larger than 1 MB.
//!
//! **Binary values are refused.** The only blob in the schema is the compressed
//! sample data in `streams`. Hex of it is large and useless to an agent, so a query that
//! returns a blob fails with a message that names the column.

use std::time::{Duration, Instant};

use rusqlite::limits::Limit;
use rusqlite::types::ValueRef;
use rusqlite::{Connection, ErrorCode, Row};
use serde::Serialize;
use serde_json::Value;

use crate::db::Refusals;
use crate::{Error, Result};

/// How long one SQL tool call may run (design D11).
pub const SQL_TIME_LIMIT: Duration = Duration::from_secs(2);

/// The most rows one SQL tool call returns (design D11).
pub const SQL_MAX_ROWS: usize = 500;

/// The largest string or blob, in bytes, a SQL tool statement may build or return
/// (`SQLITE_LIMIT_LENGTH`). The progress handler only runs between steps, so without this
/// one call such as `randomblob(999999999)` could take a gigabyte of memory. Set on the SQL
/// tool only: fixed queries read `streams.data`, which can be larger for a long activity.
const SQL_MAX_VALUE_BYTES: i32 = 1_000_000;

/// SQLite virtual machine steps between two checks of the time limit.
const PROGRESS_STEPS: i32 = 1000;

/// The result of one SQL tool call.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SqlResult {
    /// Column names, in result order.
    pub columns: Vec<String>,
    /// At most [`SQL_MAX_ROWS`] rows. Each row has one JSON value per column: `null`,
    /// a number or a string. A non-finite real is the string `inf`, `-inf` or `NaN`.
    pub rows: Vec<Vec<Value>>,
    /// True when the query had more rows than [`SQL_MAX_ROWS`] and the rest were cut.
    pub truncated: bool,
}

/// Runs one read-only statement on `conn`, stopping it after `limit`.
///
/// `refusals` must come from the authorizer installed on `conn`.
///
/// # Errors
/// - [`Error::PositionsNotShared`] when the query reads `streams` and the authorizer
///   refused it.
/// - [`Error::InvalidInput`] for empty SQL, more than one statement, a refused write or
///   other refused action, a query that ran too long, a value over 1 MB, or a binary
///   column.
/// - [`Error::Sqlite`] for other SQLite errors, such as a syntax error.
pub(crate) fn run_sql(
    conn: &mut Connection,
    sql: &str,
    limit: Duration,
    refusals: &Refusals,
) -> Result<SqlResult> {
    conn.set_limit(Limit::SQLITE_LIMIT_LENGTH, SQL_MAX_VALUE_BYTES)?;
    let deadline = Instant::now() + limit;
    conn.progress_handler(PROGRESS_STEPS, Some(move || Instant::now() >= deadline))?;
    query(conn, sql).map_err(|error| explain(error, refusals))
}

/// Prepares one statement and reads up to [`SQL_MAX_ROWS`] rows.
fn query(conn: &Connection, sql: &str) -> Result<SqlResult> {
    let mut stmt = conn.prepare(sql)?;
    let columns: Vec<String> = stmt.column_names().map(String::from).collect();
    let mut rows = stmt.query([])?;
    let mut out = Vec::new();
    while let Some(row) = rows.next()? {
        if out.len() == SQL_MAX_ROWS {
            return Ok(SqlResult {
                columns,
                rows: out,
                truncated: true,
            });
        }
        out.push(row_values(row, &columns)?);
    }
    Ok(SqlResult {
        columns,
        rows: out,
        truncated: false,
    })
}

/// One row as JSON values.
fn row_values(row: &Row<'_>, columns: &[String]) -> Result<Vec<Value>> {
    let mut values = Vec::with_capacity(columns.len());
    for (index, name) in columns.iter().enumerate() {
        values.push(to_json(row.get_ref(index)?, name)?);
    }
    Ok(values)
}

/// One SQLite value as JSON. Blobs are refused (see the module docs).
fn to_json(value: ValueRef<'_>, column: &str) -> Result<Value> {
    Ok(match value {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(i) => Value::from(i),
        ValueRef::Real(f) => serde_json::Number::from_f64(f)
            .map_or_else(|| Value::String(f.to_string()), Value::Number),
        ValueRef::Text(bytes) => Value::String(String::from_utf8_lossy(bytes).into_owned()),
        ValueRef::Blob(_) => {
            return Err(Error::InvalidInput(format!(
                "Column \"{column}\" holds binary data, which this tool cannot return. \
                 Leave it out of the query."
            )));
        }
    })
}

/// Turns a SQLite failure into a message an agent can act on.
fn explain(error: Error, refusals: &Refusals) -> Error {
    if refusals.streams_refused() {
        return Error::PositionsNotShared;
    }
    let Error::Sqlite(sqlite) = &error else {
        return error;
    };
    if matches!(sqlite, rusqlite::Error::MultipleStatement) {
        return Error::InvalidInput("Send exactly one SQL statement.".into());
    }
    if matches!(sqlite, rusqlite::Error::Empty) {
        return Error::InvalidInput("The SQL is empty. Send one SELECT statement.".into());
    }
    match sqlite.sqlite_error_code() {
        Some(ErrorCode::AuthorizationForStatementDenied) => Error::InvalidInput(
            "This tool is read-only and refused the statement. Send one SELECT that reads \
             only the tables activities, laps and devices (and streams when routes are \
             shared)."
                .into(),
        ),
        Some(ErrorCode::OperationInterrupted) => Error::InvalidInput(format!(
            "The query took too long and was stopped (the limit is {} seconds). Make it \
             simpler or narrower.",
            SQL_TIME_LIMIT.as_secs()
        )),
        Some(ErrorCode::TooBig) => Error::InvalidInput(
            "A value in the query is larger than 1 MB, which this tool does not allow. Make \
             the query return smaller values."
                .into(),
        ),
        _ => error,
    }
}

#[cfg(test)]
#[path = "sql_tests.rs"]
mod tests;
