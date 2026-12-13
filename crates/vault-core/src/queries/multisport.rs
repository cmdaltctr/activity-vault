//! The legs of a multi-session file (design D4, D9).
//!
//! The legs of one file share `file_sha256`; `session_index` orders them. No table links
//! them. Privacy: nothing here reads `streams` or returns a position.

use rusqlite::types::{FromSql, FromSqlError, FromSqlResult, ValueRef};
use rusqlite::{Connection, Row};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::Result;
use crate::domain::MultisportKind;

/// One leg of the file an activity came from. Holds no coordinates.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ActivityLeg {
    /// Activity id of the leg.
    #[ts(type = "number")]
    pub id: i64,
    /// Leg index in the file, from 0.
    pub session_index: u32,
    /// Sport key of the leg (`transition` for a transition).
    pub sport: String,
}

/// Marks a row as one leg of a multisport activity. `None` on a single-session row.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MultisportRef {
    /// Triathlon, duathlon or multisport.
    pub kind: MultisportKind,
    /// Activity id of the file's first leg (`session_index` 0).
    #[ts(type = "number")]
    pub first_leg_id: i64,
    /// Number of legs in the file, whatever a filter left out.
    pub leg_count: u32,
    /// This row's leg index in the file, from 0.
    pub session_index: u32,
}

impl FromSql for MultisportKind {
    fn column_result(value: ValueRef<'_>) -> FromSqlResult<Self> {
        match value.as_str()? {
            "triathlon" => Ok(Self::Triathlon),
            "duathlon" => Ok(Self::Duathlon),
            "multisport" => Ok(Self::Multisport),
            _ => Err(FromSqlError::InvalidType),
        }
    }
}

/// The four columns [`multisport_ref`] reads, for a query over `activities a`:
/// kind, first leg id, leg count and leg index. The lookups run only for a multisport row.
macro_rules! multisport_columns {
    () => {
        "a.multisport, \
         CASE WHEN a.multisport IS NULL THEN NULL ELSE \
           (SELECT f.id FROM activities f \
            WHERE f.file_sha256 = a.file_sha256 AND f.session_index = 0) END, \
         CASE WHEN a.multisport IS NULL THEN NULL ELSE \
           (SELECT count(*) FROM activities c WHERE c.file_sha256 = a.file_sha256) END, \
         a.session_index"
    };
}
pub(super) use multisport_columns;

/// Reads the columns of [`multisport_columns`] starting at `first`.
pub(super) fn multisport_ref(
    row: &Row<'_>,
    first: usize,
) -> rusqlite::Result<Option<MultisportRef>> {
    let kind: Option<MultisportKind> = row.get(first)?;
    let first_leg_id: Option<i64> = row.get(first + 1)?;
    let (Some(kind), Some(first_leg_id)) = (kind, first_leg_id) else {
        return Ok(None);
    };
    Ok(Some(MultisportRef {
        kind,
        first_leg_id,
        leg_count: row.get(first + 2)?,
        session_index: row.get(first + 3)?,
    }))
}

const LEGS_SQL: &str = "\
    SELECT l.id, l.session_index, l.sport \
    FROM activities a JOIN activities l ON l.file_sha256 = a.file_sha256 \
    WHERE a.id = ?1 \
    ORDER BY l.session_index";

/// Every leg of the file activity `id` came from, in leg order. One entry for a
/// single-session activity; empty when `id` does not exist.
pub(super) fn legs_of(conn: &Connection, id: i64) -> Result<Vec<ActivityLeg>> {
    let mut stmt = conn.prepare_cached(LEGS_SQL)?;
    let rows = stmt.query_map([id], |r| {
        Ok(ActivityLeg {
            id: r.get(0)?,
            session_index: r.get(1)?,
            sport: r.get(2)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}
