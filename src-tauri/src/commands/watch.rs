//! Watch detection command (task 5.6, spec `activity-import`; auto-backup task 3.3).

use std::sync::Arc;

use tauri::State;
use vault_core::watch::poll::WatchStatus;

use crate::error::CommandError;
use crate::state::SharedState;

#[cfg(any(target_os = "macos", test))]
const PRIVACY_FILES_AND_FOLDERS_URL: &str =
    "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders";

#[cfg(any(target_os = "macos", test))]
const REPOSITORY_URL: &str = "https://github.com/cmdaltctr/activity-vault";

/// The mounted watches with model, unit ID, owner and the open profile's new-file count.
/// Triggers an automatic daily snapshot when enabled on an owned watch (design D4).
#[tauri::command]
pub async fn detect_watches(
    state: State<'_, SharedState>,
) -> Result<Vec<WatchStatus>, CommandError> {
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || state.detect_watches_with_auto_backup()).await?
}

/// Safely ejects a mounted Garmin watch volume when no watch job is running.
#[tauri::command]
pub async fn eject_watch(state: State<'_, SharedState>, unit_id: u32) -> Result<(), CommandError> {
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || state.eject_watch(unit_id)).await?
}

/// Opens macOS System Settings at Privacy & Security > Files & Folders so the owner can
/// allow Removable Volumes for Activity Vault.
#[tauri::command]
pub async fn open_watch_access_settings() -> Result<(), CommandError> {
    open_macos_url(
        PRIVACY_FILES_AND_FOLDERS_URL,
        "Could not open System Settings. Open Privacy & Security > Files & Folders manually.",
    )
    .await
}

/// Opens the public Activity Vault GitHub repository in the default browser.
#[tauri::command]
pub async fn open_repository_url() -> Result<(), CommandError> {
    open_macos_url(REPOSITORY_URL, "Could not open the GitHub repository link.").await
}

#[cfg(target_os = "macos")]
async fn open_macos_url(url: &'static str, err_message: &'static str) -> Result<(), CommandError> {
    tauri::async_runtime::spawn_blocking(move || {
        let status = std::process::Command::new("/usr/bin/open")
            .arg(url)
            .status()
            .map_err(|err| CommandError::from(vault_core::Error::from(err)))?;
        if status.success() {
            Ok(())
        } else {
            Err(CommandError::from(vault_core::Error::Io(
                std::io::Error::other(err_message),
            )))
        }
    })
    .await?
}

#[cfg(not(target_os = "macos"))]
async fn open_macos_url(
    _url: &'static str,
    _err_message: &'static str,
) -> Result<(), CommandError> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{PRIVACY_FILES_AND_FOLDERS_URL, REPOSITORY_URL};

    #[test]
    fn privacy_url_targets_files_and_folders() {
        assert!(PRIVACY_FILES_AND_FOLDERS_URL.starts_with("x-apple.systempreferences:"));
        assert!(PRIVACY_FILES_AND_FOLDERS_URL.contains("Privacy_FilesAndFolders"));
    }

    #[test]
    fn repository_url_is_https_github() {
        assert_eq!(
            REPOSITORY_URL,
            "https://github.com/cmdaltctr/activity-vault"
        );
    }
}
