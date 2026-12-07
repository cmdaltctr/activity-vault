//! How much of a profile an AI agent may read through MCP (design D11, AGENTS.md section 7).

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// The agent access level of one profile, stored in `profiles.json` as `agent_access`.
///
/// The MCP server reads it on every tool call, so a change in the app applies at once.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum AgentAccess {
    /// No agent access. The profile is hidden from `list_profiles`. Default for new profiles.
    #[default]
    Off,
    /// Summaries, laps and series without positions. The `streams` table is blocked in SQL.
    Stats,
    /// Everything, including positions.
    StatsRoutes,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_profiles_start_off() {
        assert_eq!(AgentAccess::default(), AgentAccess::Off);
    }

    #[test]
    fn json_text_matches_profiles_json_format() {
        let cases = [
            (AgentAccess::Off, "\"off\""),
            (AgentAccess::Stats, "\"stats\""),
            (AgentAccess::StatsRoutes, "\"stats_routes\""),
        ];
        for (level, json) in cases {
            assert_eq!(serde_json::to_string(&level).unwrap(), json);
            assert_eq!(serde_json::from_str::<AgentAccess>(json).unwrap(), level);
        }
    }
}
