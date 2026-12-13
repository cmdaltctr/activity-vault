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
use crate::state::{AppState, SharedState};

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
        let outcome = run_sync(&state_arc).map_err(|err| {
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
        match run_sync(&state_arc) {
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

/// Runs one sync through the app's profile store. A profile another Mac deleted is closed
/// and its folder moved to the Bin, as a delete in this app does (ADR-026).
fn run_sync(state: &AppState) -> vault_core::Result<IcloudSyncOutcome> {
    sync_with_icloud(&state.store, |id| {
        if let Err(err) = state.bin_profile_deleted_elsewhere(id) {
            state.log(
                LogLevel::Warn,
                "icloud",
                "A profile deleted on another Mac kept its folder",
                Some(json!({ "kind": err.kind() })),
            );
        }
    })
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

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::Path;

    use vault_core::paths::VaultPaths;
    use vault_core::profiles::ProfileStore;
    use vault_core::queries::{ActivityFilter, list_activities};

    use super::*;

    /// A fake Bin that refuses while the database is still open (its `-wal` file exists),
    /// then renames the folder to `<uuid>.binned`.
    fn fake_bin(folder: &Path) -> vault_core::Result<()> {
        if folder.join("activities.db-wal").exists() {
            return Err(Error::InvalidInput("still open".into()));
        }
        fs::rename(folder, folder.with_extension("binned"))?;
        Ok(())
    }

    #[test]
    fn a_profile_deleted_on_another_mac_is_closed_and_binned_here() {
        let home = tempfile_home();
        let paths = VaultPaths::new(&home);
        fs::create_dir_all(paths.icloud_vault_dir()).unwrap();
        let store = ProfileStore::with_zone_source(paths.clone(), || "UTC".into());
        let mut state = AppState::with_store(paths.clone(), store);
        state.bin = fake_bin;
        let gone = state.store.create("Gone", "blue").unwrap();
        let kept = state.store.create("Kept", "green").unwrap();
        state.open_profile(gone.id).unwrap();
        state
            .with_open(|conn| list_activities(conn, &ActivityFilter::default()))
            .unwrap();
        let wal = paths.profile_dir(gone.id).join("activities.db-wal");
        assert!(wal.is_file(), "an open WAL database has a -wal file");
        // The other Mac deleted `gone` and has already synced.
        let remote = format!(
            r#"{{"version":2,"profiles":[],"deletedProfiles":[{{"id":"{}","deletedAt":1}}]}}"#,
            gone.id.hyphenated()
        );
        fs::write(paths.icloud_vault_dir().join("profiles.json"), remote).unwrap();

        run_sync(&state).unwrap();

        let ids: Vec<_> = state.store.list().unwrap().iter().map(|p| p.id).collect();
        assert_eq!(ids, vec![kept.id]);
        let folder = paths.profile_dir(gone.id);
        assert!(!folder.exists());
        assert!(folder.with_extension("binned").is_dir());
        assert!(state.with_open(|_| Ok(())).is_err(), "it is still open");
        // A profile that is still listed is never binned.
        state.bin_profile_deleted_elsewhere(kept.id).unwrap();
        assert!(paths.profile_dir(kept.id).is_dir());
        let _ = fs::remove_dir_all(&home);
    }

    fn tempfile_home() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "activity-vault-icloud-test-{}",
            vault_core::Uuid::new_v4()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }
}
