//! GUI mode: builds and runs the Tauri app.

use std::path::PathBuf;
use std::sync::Arc;

use tauri::{AppHandle, Builder, Manager, Runtime};
use tauri_plugin_dialog::DialogExt;
use vault_core::import::scan::clean_leftover_imports;
use vault_core::logging::{LogLevel, append_log};
use vault_core::maps::storage::clean_leftover_pack_tmps;
use vault_core::paths::VaultPaths;

use crate::commands::{
    calendar, garmin_json, icloud, import, logs, maps, profiles, queries, rebuild, routes, updates,
    watch, watch_ops,
};
use crate::state::{AppState, PickKind};

pub fn run() -> tauri::Result<()> {
    with_commands(Builder::default())
        // Folder and zip picking happens in Rust commands, so the webview gets no dialog permission.
        .plugin(tauri_plugin_dialog::init())
        // Update checks and installs run in Rust commands, so the webview gets no updater permission.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let paths = VaultPaths::from_env()?;
            append_log(
                &paths.log_file(),
                LogLevel::Info,
                "app",
                "Application started",
                Some(serde_json::json!({ "version": env!("CARGO_PKG_VERSION") })),
            );
            // Extraction folders and partial map packs left by a crash or forced quit.
            if clean_leftover_imports(&paths.cache_dir()).is_err() {
                eprintln!("activity-vault: leftover import folders could not be deleted");
            }
            if clean_leftover_pack_tmps(&paths.maps_packs_dir()).is_err() {
                eprintln!("activity-vault: leftover offline map temp files could not be deleted");
            }
            let mut state = AppState::new(paths);
            let handle = app.handle().clone();
            state.picker = Box::new(move |kind| pick(&handle, kind));
            let save_handle = app.handle().clone();
            state.save_picker = Box::new(move |name| pick_save(&save_handle, name));
            let shared = Arc::new(state);
            app.manage(Arc::clone(&shared));
            icloud::spawn_auto_sync(app.handle(), &shared);
            Ok(())
        })
        .run(tauri::generate_context!())
}

/// Shows the import or GPX dialog. Runs on a blocking thread (the dialog's blocking API must not
/// run on the main thread).
fn pick(app: &AppHandle, kind: PickKind) -> Option<PathBuf> {
    let dialog = app.dialog().file();
    let chosen = match kind {
        PickKind::Folder => dialog
            .set_title("Choose a folder to import")
            .blocking_pick_folder(),
        PickKind::Zip => dialog
            .set_title("Choose a zip file to import")
            .add_filter("Zip files", &["zip"])
            .blocking_pick_file(),
        PickKind::Gpx => dialog
            .set_title("Choose a GPX file to import")
            .add_filter("GPX files", &["gpx"])
            .blocking_pick_file(),
    };
    chosen.and_then(|path| path.into_path().ok())
}

fn pick_save(app: &AppHandle, default_name: &str) -> Option<PathBuf> {
    app.dialog()
        .file()
        .set_title("Save watch backup")
        .set_file_name(default_name)
        .add_filter("Zip archive", &["zip"])
        .blocking_save_file()
        .and_then(|path| path.into_path().ok())
}

/// Registers every command the UI calls. The IPC tests build the same list on Tauri's
/// mock runtime, so a renamed command or argument fails a test.
#[allow(clippy::too_many_lines)] // One line per command name: a list, not logic to split.
pub fn with_commands<R: Runtime>(builder: Builder<R>) -> Builder<R> {
    builder.invoke_handler(tauri::generate_handler![
        profiles::list_profiles,
        profiles::create_profile,
        profiles::rename_profile,
        profiles::set_agent_access,
        profiles::set_agent_write_workouts,
        profiles::set_agent_write_routes,
        profiles::set_fitness_details,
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
        queries::get_personal_records,
        queries::get_heart_rate_summary,
        queries::get_steps_summary,
        garmin_json::get_sleep_summary,
        garmin_json::list_abnormal_hr_events,
        garmin_json::get_training_fitness_summary,
        garmin_json::get_hydration_summary,
        garmin_json::list_gear,
        garmin_json::list_imported_workouts,
        garmin_json::hide_imported_workouts,
        garmin_json::list_imported_training_plans,
        garmin_json::list_weekly_training_reports,
        import::start_import,
        import::read_import_file,
        import::save_import_file,
        import::save_import_monitoring,
        import::import_json_file,
        import::skip_import_file,
        import::end_import,
        watch::detect_watches,
        watch::eject_watch,
        watch::open_watch_access_settings,
        watch::open_repository_url,
        rebuild::begin_rebuild,
        rebuild::read_rebuild_file,
        rebuild::insert_rebuilt_file,
        rebuild::insert_rebuilt_monitoring,
        rebuild::insert_rebuilt_json,
        rebuild::skip_rebuilt_file,
        rebuild::commit_rebuild,
        rebuild::abort_rebuild,
        updates::app_info,
        updates::restart_app,
        updates::check_for_update,
        updates::install_update,
        watch_ops::list_watch_snapshots,
        watch_ops::take_watch_snapshot,
        watch_ops::verify_watch_snapshot,
        watch_ops::export_watch_snapshot,
        watch_ops::delete_watch_snapshot,
        watch_ops::set_watch_auto_backup,
        watch_ops::plan_watch_restore,
        watch_ops::restore_watch_snapshot,
        watch_ops::restore_watch_activities,
        watch_ops::send_course_to_watch,
        watch_ops::send_workout_to_watch,
        watch_ops::send_workout_with_course_to_watch,
        calendar::list_calendar_activities,
        calendar::get_calendar_year_days,
        calendar::get_training_calendar,
        calendar::save_workout_template,
        calendar::delete_workout_template,
        calendar::set_calendar_entry,
        calendar::delete_calendar_entry,
        calendar::watch_schedule_support,
        calendar::read_watch_schedule,
        calendar::sync_training_calendar_to_watch,
        logs::get_app_logs,
        logs::clear_app_logs,
        icloud::icloud_sync_status,
        icloud::set_icloud_sync_settings,
        icloud::sync_icloud_backup,
        icloud::open_icloud_backup_folder,
        maps::search_map_places,
        maps::download_map_pack,
        maps::cancel_map_download,
        maps::map_download_active,
        maps::list_map_packs,
        maps::delete_map_pack,
        maps::get_offline_map_style,
        maps::read_offline_map_tile,
        maps::read_offline_map_asset,
        routes::list_saved_routes,
        routes::get_saved_route,
        routes::save_saved_route,
        routes::update_saved_route_metadata,
        routes::delete_saved_route,
        routes::import_gpx_route,
        routes::save_activity_as_route,
        routes::snap_route_to_paths,
    ])
}
