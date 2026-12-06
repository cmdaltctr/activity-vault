mod app;
mod commands;
mod error;
mod mcp;
mod state;

fn main() -> tauri::Result<()> {
    app::run()
}
