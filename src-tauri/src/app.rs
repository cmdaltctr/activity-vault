//! GUI mode: builds and runs the Tauri app.

use std::sync::Arc;

use tauri::{Builder, Manager, Runtime};
use vault_core::paths::VaultPaths;

use crate::commands::{profiles, queries};
use crate::state::AppState;

pub fn run() -> tauri::Result<()> {
    with_commands(Builder::default())
        // Folder and zip picking happens in Rust commands, so the webview gets no dialog permission.
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let paths = VaultPaths::from_env()?;
            app.manage(Arc::new(AppState::new(paths)));
            Ok(())
        })
        .run(tauri::generate_context!())
}

/// Registers every command the UI calls. The IPC tests build the same list on Tauri's
/// mock runtime, so a renamed command or argument fails a test.
pub fn with_commands<R: Runtime>(builder: Builder<R>) -> Builder<R> {
    builder.invoke_handler(tauri::generate_handler![
        profiles::list_profiles,
        profiles::create_profile,
        profiles::rename_profile,
        profiles::set_agent_access,
        profiles::open_profile,
        profiles::close_profile,
        profiles::delete_profile,
        profiles::link_watch,
        profiles::move_watch,
        profiles::owner_of,
        queries::list_activities,
        queries::list_sports,
        queries::list_years,
        queries::get_activity,
        queries::get_activity_series,
        queries::get_totals,
        queries::get_monthly_distance,
    ])
}
