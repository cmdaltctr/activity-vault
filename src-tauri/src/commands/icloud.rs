//! Opt-in iCloud Drive backup sync and folder icon commands (`ADR-012`).

use std::path::PathBuf;
use std::sync::Arc;

use tauri::{AppHandle, Manager, Runtime, State};
use vault_core::Error;
use vault_core::icloud::{IcloudSyncOutcome, IcloudSyncStatus, icloud_status, sync_with_icloud};

use super::blocking;
use crate::error::CommandError;
use crate::state::SharedState;

/// Reports iCloud Drive availability and existing backup item counts.
#[tauri::command]
pub async fn icloud_sync_status(
    state: State<'_, SharedState>,
) -> Result<IcloudSyncStatus, CommandError> {
    blocking(&state, |s| Ok(icloud_status(s.paths())?)).await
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
        let _work = state_arc.guard.start_work()?;
        let outcome = sync_with_icloud(state_arc.paths())?;
        apply_vault_folder_icon(&state_arc.paths().icloud_vault_dir(), icon.as_deref());
        Ok(outcome)
    })
    .await?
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
