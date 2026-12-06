//! App and update information for Settings and the update notice (task 11.1, design D12).

use serde::Serialize;
use ts_rs::TS;

/// The installed app, for Settings and the agent access section.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AppInfo {
    /// The installed version, for example `1.2.0`.
    pub version: String,
    /// The app's executable, for the `claude mcp add` command and the Claude Desktop entry.
    /// Shown to the user only; never logged.
    pub executable_path: String,
}

/// A newer version on the release feed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UpdateInfo {
    /// The new version, for example `1.3.0`.
    pub version: String,
    /// The installed version.
    pub current_version: String,
    /// The release notes, when the release has any.
    pub notes: Option<String>,
}

/// Download progress of an update. `total` is `null` when the server does not send a size.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UpdateProgress {
    /// Bytes downloaded so far.
    #[ts(type = "number")]
    pub downloaded: u64,
    /// Bytes to download, when known.
    #[ts(type = "number | null")]
    pub total: Option<u64>,
}
