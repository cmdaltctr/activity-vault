//! Automatic-by-default iCloud Drive backup sync and folder icon commands (`ADR-016`).

use std::path::PathBuf;
use std::sync::Arc;

use serde_json::json;
use tauri::{AppHandle, Manager, Runtime, State};
use vault_core::Error;
use vault_core::icloud::{
    IcloudSyncOutcome, IcloudSyncSettings, IcloudSyncStatus, icloud_status, load_icloud_settings,
    save_icloud_settings, sync_with_icloud,
};
use vault_core::logging::LogLevel;

use super::blocking;
use crate::error::CommandError;
use crate::state::SharedState;

/// Reports iCloud Drive availability, settings, and existing backup item counts.
#[tauri::command]
pub async fn icloud_sync_status(
    state: State<'_, SharedState>,
) -> Result<IcloudSyncStatus, CommandError> {
    blocking(&state, |s| Ok(icloud_status(s.paths())?)).await
}

/// Saves per-Mac iCloud Drive sync preferences (`enabled` and `autoSync`). When both are
/// enabled, spawns a background sync so the backup folder is created and up to date.
#[tauri::command]
pub async fn set_icloud_sync_settings<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, SharedState>,
    enabled: bool,
    auto_sync: bool,
) -> Result<IcloudSyncStatus, CommandError> {
    let status = blocking(&state, move |s| {
        save_icloud_settings(s.paths(), IcloudSyncSettings { enabled, auto_sync })?;
        s.log(
            LogLevel::Info,
            "icloud",
            "iCloud Drive settings updated",
            Some(json!({ "enabled": enabled, "autoSync": auto_sync })),
        );
        Ok(icloud_status(s.paths())?)
    })
    .await?;
    if enabled && auto_sync {
        spawn_auto_sync(&app, state.inner());
    }
    Ok(status)
}

/// Syncs `profiles.json`, SHA-256 archives, and verified watch snapshots with iCloud Drive.
#[tauri::command]
pub async fn sync_icloud_backup<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, SharedState>,
) -> Result<IcloudSyncOutcome, CommandError> {
    let icon = resolve_icon_path(&app);
    let state_arc = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let _sync_guard = state_arc
            .icloud_sync_lock
            .lock()
            .map_err(|_| CommandError::internal())?;
        let _work = state_arc.guard.start_work()?;
        let outcome = sync_with_icloud(state_arc.paths()).map_err(|err| {
            let cmd_err = CommandError::from(err);
            state_arc.log(
                LogLevel::Warn,
                "icloud",
                "iCloud sync failed",
                Some(json!({ "mode": "manual", "kind": cmd_err.kind() })),
            );
            cmd_err
        })?;
        apply_vault_folder_icon(&state_arc.paths().icloud_vault_dir(), icon.as_deref());
        log_sync_outcome(&state_arc, "manual", &outcome);
        Ok(outcome)
    })
    .await?
}

/// Spawns a background two-way iCloud Drive sync when `enabled` and `auto_sync` are both on
/// and iCloud Drive is available on this Mac. Silently skips if another sync is already running
/// or an app update is pending.
pub fn spawn_auto_sync<R: Runtime>(app: &AppHandle<R>, state: &SharedState) {
    let icon = resolve_icon_path(app);
    let state_arc = Arc::clone(state);
    tauri::async_runtime::spawn_blocking(move || {
        let Ok(settings) = load_icloud_settings(state_arc.paths()) else {
            return;
        };
        if !settings.enabled || !settings.auto_sync {
            return;
        }
        if !state_arc.paths().icloud_drive_dir().is_dir() {
            return;
        }
        let Ok(_sync_guard) = state_arc.icloud_sync_lock.try_lock() else {
            return;
        };
        let Ok(_work) = state_arc.guard.start_work() else {
            return;
        };
        match sync_with_icloud(state_arc.paths()) {
            Ok(outcome) => {
                apply_vault_folder_icon(&state_arc.paths().icloud_vault_dir(), icon.as_deref());
                log_sync_outcome(&state_arc, "auto", &outcome);
            }
            Err(err) => {
                let cmd_err = CommandError::from(err);
                state_arc.log(
                    LogLevel::Warn,
                    "icloud",
                    "Automatic iCloud sync failed",
                    Some(json!({ "mode": "auto", "kind": cmd_err.kind() })),
                );
            }
        }
    });
}

fn log_sync_outcome(state: &SharedState, mode: &str, outcome: &IcloudSyncOutcome) {
    state.log(
        LogLevel::Info,
        "icloud",
        "iCloud sync complete",
        Some(json!({
            "mode": mode,
            "profilesPushed": outcome.profiles_pushed,
            "profilesPulled": outcome.profiles_pulled,
            "archivesPushed": outcome.archives_pushed,
            "archivesPulled": outcome.archives_pulled,
            "snapshotsPushed": outcome.snapshots_pushed,
            "snapshotsPulled": outcome.snapshots_pulled
        })),
    );
}

/// Opens the iCloud Drive backup folder in Finder.
#[tauri::command]
pub async fn open_icloud_backup_folder(state: State<'_, SharedState>) -> Result<(), CommandError> {
    blocking(&state, |s| {
        let vault = s.paths().icloud_vault_dir();
        let target = if vault.is_dir() {
            vault
        } else {
            let root = s.paths().icloud_drive_dir();
            if !root.is_dir() {
                return Err(
                    Error::NotFound("iCloud Drive is not available on this Mac.".into()).into(),
                );
            }
            root
        };
        open_folder_in_finder(&target)
    })
    .await
}

fn resolve_icon_path<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    if let Ok(dir) = app.path().resource_dir() {
        let bundled = dir.join("icon.icns");
        if bundled.is_file() {
            return Some(bundled);
        }
    }
    let dev = PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/icons/icon.icns"));
    dev.is_file().then_some(dev)
}

#[cfg(target_os = "macos")]
fn apply_vault_folder_icon(folder: &std::path::Path, icon: Option<&std::path::Path>) {
    let Some(icon_path) = icon else {
        return;
    };
    if !folder.is_dir() || folder.join("Icon\r").exists() {
        return;
    }
    const SCRIPT: &str = "ObjC.import('AppKit');function run(argv){var i=$.NSImage.alloc.initWithContentsOfFile($(argv[0]));if(!i||i.isNil())return;$.NSWorkspace.sharedWorkspace.setIconForFileOptions(i,$(argv[1]),0);}";
    let _ = std::process::Command::new("/usr/bin/osascript")
        .arg("-l")
        .arg("JavaScript")
        .arg("-e")
        .arg(SCRIPT)
        .arg(icon_path)
        .arg(folder)
        .status();
}

#[cfg(not(target_os = "macos"))]
fn apply_vault_folder_icon(_folder: &std::path::Path, _icon: Option<&std::path::Path>) {}

#[cfg(target_os = "macos")]
fn open_folder_in_finder(folder: &std::path::Path) -> Result<(), CommandError> {
    let status = std::process::Command::new("/usr/bin/open")
        .arg(folder)
        .status()
        .map_err(|err| CommandError::from(Error::from(err)))?;
    if status.success() {
        Ok(())
    } else {
        Err(Error::Io(std::io::Error::other("Could not open Finder.")).into())
    }
}

#[cfg(not(target_os = "macos"))]
fn open_folder_in_finder(_folder: &std::path::Path) -> Result<(), CommandError> {
    Ok(())
}
