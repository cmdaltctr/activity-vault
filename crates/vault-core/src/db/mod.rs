//! The per-profile SQLite database (design D3, D11).
//!
//! - [`open_app`]: the GUI connection. Creates the file and schema when new.
//! - [`open_mcp`]: a query-only connection, opened anew for each MCP tool call.
//! - [`open_agent`]: [`open_mcp`] plus the allowlist authorizer, for agent queries.
//! - [`encode_streams`] and [`decode_streams`]: the stored form of [`crate::domain::Streams`].
//!
//! The schema is in `schema.sql`. Its version is [`SCHEMA_VERSION`], kept in
//! `PRAGMA user_version`. A different version is refused with
//! [`crate::Error::SchemaMismatch`]; there are no migrations.

mod authorizer;
mod codec;
mod open;
mod schema;

pub use authorizer::{Refusals, StreamsRule, install_allowlist, open_agent};
pub use codec::{decode_streams, encode_streams};
pub use open::{BUSY_TIMEOUT, open_app, open_mcp};
pub use schema::SCHEMA_VERSION;

/// The SQLite connection type. Re-exported so adapters (Tauri commands, MCP) can hold a
/// connection without their own `rusqlite` dependency, and the version can never drift.
pub use rusqlite::Connection;
