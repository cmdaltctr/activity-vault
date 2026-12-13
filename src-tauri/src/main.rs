mod app;
mod commands;
mod error;
mod guard;
mod install_location;
mod maps;
mod mcp;
mod net_throttle;
mod restart;
mod routes;
mod state;
mod watch_queue;

fn main() -> tauri::Result<()> {
    // MCP mode is chosen before Tauri starts, so it never builds a window (design D11).
    if mcp::requested(std::env::args_os()) {
        if let Err(message) = mcp::run() {
            eprintln!("activity-vault --mcp: {message}");
            std::process::exit(1);
        }
        return Ok(());
    }
    app::run()
}
