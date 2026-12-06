//! Watch detection command (task 5.6, spec `activity-import`; auto-backup task 3.3).

use std::sync::Arc;

use tauri::State;
use vault_core::watch::poll::WatchStatus;

use crate::error::CommandError;
use crate::state::SharedState;

#[cfg(any(target_os = "macos", test))]
const PRIVACY_FILES_AND_FOLDERS_URL: &str =
    "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders";

/// The mounted watches with model, unit ID, owner and the open profile's new-file count.
/// Triggers an automatic daily snapshot when enabled on an owned watch (design D4).
#[tauri::command]
pub async fn detect_watches(
    state: State<'_, SharedState>,
) -> Result<Vec<WatchStatus>, CommandError> {
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || state.detect_watches_with_auto_backup()).await?
}

/// Opens macOS System Settings at Privacy & Security > Files & Folders so the owner can
/// allow Removable Volumes for Activity Vault.
#[tauri::command]
pub async fn open_watch_access_settings() -> Result<(), CommandError> {
    #[cfg(target_os = "macos")]
    {
        tauri::async_runtime::spawn_blocking(|| {
            let status = std::process::Command::new("/usr/bin/open")
                .arg(PRIVACY_FILES_AND_FOLDERS_URL)
                .status()
                .map_err(|err| CommandError::from(vault_core::Error::from(err)))?;
            if status.success() {
                Ok(())
            } else {
                Err(CommandError::from(vault_core::Error::Io(
                    std::io::Error::other(
                        "Could not open System Settings. Open Privacy & Security > Files & Folders manually.",
                    ),
                )))
            }
        })
        .await?
    }
    #[cfg(not(target_os = "macos"))]
    {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::PRIVACY_FILES_AND_FOLDERS_URL;

    #[test]
    fn privacy_url_targets_files_and_folders() {
        assert!(PRIVACY_FILES_AND_FOLDERS_URL.starts_with("x-apple.systempreferences:"));
        assert!(PRIVACY_FILES_AND_FOLDERS_URL.contains("Privacy_FilesAndFolders"));
    }
}
