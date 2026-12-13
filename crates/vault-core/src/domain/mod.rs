//! Data types shared by the import pipeline, the queries, the UI and the MCP server.
//!
//! Every type here derives `serde` and `ts_rs::TS`, and `npm run gen:types` writes its
//! TypeScript form to `src/ipc/bindings/`. JSON field names are camelCase.
//!
//! **Units.** All values are SI or plain counts: metres, seconds, metres per second,
//! degrees (never semicircles), beats per minute, kilocalories, degrees Celsius.
//! Times are Unix seconds (UTC). The TypeScript normaliser (`src/shared/lib/fit/`)
//! converts FIT values into these units before it sends them to Rust.
//!
//! **Number types.** JavaScript numbers are exact only up to 2^53, and `ts-rs` maps
//! `i64` to `bigint` by default. So:
//! - Unix times are `i64` marked `#[ts(type = "number")]`: values near 2 x 10^9 are safe.
//! - Serials and counts are `u32` or smaller (always a JS `number`).
//! - Measurements are `f64`.
//!
//! **Privacy.** Positions exist only in [`Streams`] (AGENTS.md section 7). [`ParsedActivity`]
//! and [`Lap`] summaries hold no coordinates or place names.

mod activity;
mod agent_access;
mod app;
mod file_status;
mod monitoring;
mod streams;

pub use activity::{
    ActivityEffort, HrZone, HrZoneSource, HrZones, Lap, MultisportKind, ParsedActivity,
};
pub use agent_access::AgentAccess;
pub use app::{AppInfo, UpdateInfo, UpdateProgress};
pub use file_status::FileStatus;
pub use monitoring::{
    MonitoringDayInput, MonitoringHrSample, MonitoringStepBucket, ParsedMonitoring,
};
pub use streams::Streams;
