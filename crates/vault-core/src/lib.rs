//! Core logic for Activity Vault: archive, database, queries, import, profiles and paths.
//!
//! This crate must not depend on `tauri` or `rmcp`. The Tauri commands and the MCP
//! server are thin adapters over it.
