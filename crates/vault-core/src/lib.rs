//! Core logic for Activity Vault: archive, database, queries, import, profiles and paths.
//!
//! This crate must not depend on `tauri` or `rmcp`. The Tauri commands and the MCP
//! server are thin adapters over it.
//!
//! - [`paths`] finds the data and cache folders from the bundle ID.
//! - [`domain`] holds the data types shared with the UI (exported to TypeScript by `ts-rs`).
//! - [`db`] creates and opens a profile database, and encodes the stored time series.
//! - [`error`] is the one error type. Its [`Error::kind`] gives the UI a stable code.

pub mod archive;
pub mod calendar;
pub mod db;
pub mod domain;
pub mod error;
pub mod hidden_workouts;
pub mod icloud;
pub mod import;
pub mod logging;
pub mod maps;
pub mod paths;
pub mod profiles;
pub mod queries;
pub mod routes;
pub(crate) mod storage;
pub mod watch;

pub use error::{Error, ErrorPayload, Result};
/// Profile and activity IDs. Re-exported so adapters need no direct `uuid` dependency.
pub use uuid::Uuid;
