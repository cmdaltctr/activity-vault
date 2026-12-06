//! `--mcp` mode: an MCP server over stdio (task 10.3, design D11, ADR-008).
//!
//! stdout carries only the protocol. Logs go to stderr and never hold positions, paths,
//! names or serials. No window is built and no port is opened.

mod params;
mod tools;

use std::ffi::OsString;

use rmcp::ServiceExt;
use vault_core::paths::VaultPaths;
use vault_core::queries::agent::AgentVault;

use tools::VaultServer;

/// True when the command line asks for MCP mode.
pub fn requested(args: impl IntoIterator<Item = OsString>) -> bool {
    args.into_iter().skip(1).any(|arg| arg == "--mcp")
}

/// Runs the MCP server on stdin and stdout until the client disconnects.
///
/// # Errors
/// A plain message when `HOME` is unset, the runtime cannot start or the handshake fails.
pub fn run() -> Result<(), String> {
    let paths = VaultPaths::from_env().map_err(|e| e.to_string())?;
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .map_err(|e| format!("The MCP runtime could not start: {e}"))?;
    runtime.block_on(serve(AgentVault::new(paths)))
}

async fn serve(vault: AgentVault) -> Result<(), String> {
    let service = VaultServer::new(vault)
        .serve(rmcp::transport::stdio())
        .await
        .map_err(|e| format!("The MCP handshake failed: {e}"))?;
    service
        .waiting()
        .await
        .map_err(|e| format!("The MCP server stopped unexpectedly: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<OsString> {
        list.iter().map(OsString::from).collect()
    }

    #[test]
    fn only_a_later_mcp_argument_selects_mcp_mode() {
        assert!(requested(args(&["app", "--mcp"])));
        assert!(requested(args(&["app", "-x", "--mcp"])));
        assert!(!requested(args(&["app"])));
        assert!(
            !requested(args(&["--mcp"])),
            "the program name is not an argument"
        );
        assert!(!requested(args(&["app", "--mcpx", "mcp"])));
    }
}
