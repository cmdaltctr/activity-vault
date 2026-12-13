//! App info and update commands (task 11.1, spec `app-updates`, design D12).
//! Wrapped by `src/ipc/app.ts` and `src/ipc/updates.ts`.
//!
//! The updater runs in Rust (`tauri-plugin-updater`), so the webview needs no plugin
//! permission. "Update and restart":
//!
//! 1. refuses when the app cannot replace itself (disk image, App Translocation, a
//!    read-only folder): `app_not_in_applications`;
//! 2. queues the update, so new imports and rebuilds are refused;
//! 3. downloads and verifies the update, sending progress;
//! 4. waits until no import or rebuild runs, installs, then relaunches cleanly through
//!    `crate::restart::relaunch` (TDR-012; `tauri-plugin-process` is not needed).
//!
//! A failure in steps 3 or 4 clears the queued update and keeps the checked update, so
//! "Try again" works. The installed app is unchanged.

use std::sync::Arc;

use tauri::ipc::Channel;
use tauri::{AppHandle, Runtime, State};
use tauri_plugin_updater::{Error as UpdaterError, Update, UpdaterExt};
use vault_core::Error;
use vault_core::domain::{AppInfo, UpdateInfo, UpdateProgress};

use crate::error::CommandError;
use crate::install_location::{can_write, cannot_self_update};
use crate::state::SharedState;

/// The installed version and the app's executable path.
#[tauri::command]
pub fn app_info<R: Runtime>(app: AppHandle<R>) -> Result<AppInfo, CommandError> {
    let exe = std::env::current_exe().map_err(Error::from)?;
    Ok(AppInfo {
        version: app.package_info().version.to_string(),
        executable_path: exe.to_string_lossy().into_owned(),
    })
}

/// Restarts the app when no update is being installed and no import, rebuild or watch
/// write is running. The check and the "no new work" claim are one step
/// ([`crate::guard::UpdateGuard::claim_restart`]).
#[tauri::command]
pub fn restart_app<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, SharedState>,
) -> Result<(), CommandError> {
    state.guard.claim_restart()?;
    crate::restart::relaunch(&app);
    Ok(())
}

/// Checks the release feed. Returns the newer version, or `null` when this is the latest.
/// The found update is kept for `install_update`.
#[tauri::command]
pub async fn check_for_update<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, SharedState>,
) -> Result<Option<UpdateInfo>, CommandError> {
    let found = app
        .updater()
        .map_err(check_failed)?
        .check()
        .await
        .map_err(check_failed)?;
    let info = found.as_ref().map(|update| UpdateInfo {
        version: update.version.clone(),
        current_version: update.current_version.clone(),
        notes: update.body.clone(),
    });
    *state.pending_update()? = found;
    Ok(info)
}

/// Installs the checked update and restarts the app ("Update and restart").
#[tauri::command]
pub async fn install_update<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, SharedState>,
    on_progress: Channel<UpdateProgress>,
) -> Result<(), CommandError> {
    let exe = std::env::current_exe().map_err(Error::from)?;
    // The probe creates and deletes a file, so it runs on a blocking thread. It runs
    // before the update is taken, so a failure here cannot lose the checked update.
    let probe = exe.clone();
    let read_only =
        tauri::async_runtime::spawn_blocking(move || cannot_self_update(&probe, can_write)).await?;
    let update = state
        .pending_update()?
        .take()
        .ok_or_else(|| Error::InvalidInput("Check for updates first.".into()))?;
    if read_only {
        *state.pending_update()? = Some(update);
        return Err(Error::AppNotInApplications.into());
    }
    let state = Arc::clone(state.inner());
    if !state.guard.queue_update() {
        // Another install runs; keep the update for a later retry.
        *state.pending_update()? = Some(update);
        return Err(Error::UpdatePending.into());
    }
    match download_and_install(&state, &update, &on_progress).await {
        Ok(()) => {
            crate::restart::relaunch_from_exe(&app, Some(&exe));
            Ok(())
        }
        Err(error) => {
            state.guard.cancel_update();
            *state.pending_update()? = Some(update);
            Err(error)
        }
    }
}

/// Downloads and verifies the update, waits until no import or rebuild runs, then
/// installs it.
async fn download_and_install(
    state: &SharedState,
    update: &Update,
    on_progress: &Channel<UpdateProgress>,
) -> Result<(), CommandError> {
    let mut downloaded = 0u64;
    let on_chunk = |chunk: usize, total: Option<u64>| {
        downloaded = downloaded.saturating_add(chunk as u64);
        // A closed webview cannot get progress; the download goes on without it.
        drop(on_progress.send(UpdateProgress { downloaded, total }));
    };
    let bytes = update
        .download(on_chunk, || {})
        .await
        .map_err(install_failed)?;
    let guard = Arc::clone(&state.guard);
    tauri::async_runtime::spawn_blocking(move || guard.wait_until_idle()).await?;
    let update = update.clone();
    tauri::async_runtime::spawn_blocking(move || update.install(bytes))
        .await?
        .map_err(install_failed)
}

/// A failed check: one log line, then `update_check_failed`. The launch check ignores it.
fn check_failed(_error: UpdaterError) -> CommandError {
    // No detail: updater errors can hold paths.
    eprintln!("activity-vault: update check failed");
    Error::UpdateCheckFailed.into()
}

/// A failed download or install. A signature problem is `update_not_verified`; anything
/// else is `update_failed`.
fn install_failed(error: UpdaterError) -> CommandError {
    let error = match error {
        UpdaterError::Minisign(_)
        | UpdaterError::Base64(_)
        | UpdaterError::SignatureUtf8(_)
        | UpdaterError::SignedVersionMismatch { .. }
        | UpdaterError::MissingSignedVersion => Error::UpdateNotVerified,
        _ => Error::UpdateFailed,
    };
    eprintln!("activity-vault: update install stopped ({})", error.kind());
    error.into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signature_problems_are_not_verified_and_the_rest_failed() {
        let kind = |error| install_failed(error).kind().to_owned();
        let bad_sig = UpdaterError::SignatureUtf8("x".into());
        assert_eq!(kind(bad_sig), "update_not_verified");
        assert_eq!(
            kind(UpdaterError::MissingSignedVersion),
            "update_not_verified"
        );
        let mismatch = UpdaterError::SignedVersionMismatch {
            signed: "1.0.0".into(),
            announced: "2.0.0".into(),
        };
        assert_eq!(kind(mismatch), "update_not_verified");
        let network = UpdaterError::Network("stopped".into());
        assert_eq!(kind(network), "update_failed");
        assert_eq!(kind(UpdaterError::TempDirNotFound), "update_failed");
    }

    /// Only the refusals are exercised: a successful call would relaunch the test binary.
    #[test]
    fn restart_app_is_refused_during_an_update_or_running_work() {
        use serde_json::json;

        use crate::commands::ipc_harness::Harness;

        let harness = Harness::new();
        let work = harness.state.guard.start_work().unwrap();
        let busy = harness.err("restart_app", json!({}));
        assert_eq!(busy["kind"], "invalid_input");
        drop(work);

        assert!(harness.state.guard.queue_update());
        let updating = harness.err("restart_app", json!({}));
        assert_eq!(updating["kind"], "update_pending");
    }

    #[test]
    fn a_failed_check_is_update_check_failed() {
        let error = check_failed(UpdaterError::ReleaseNotFound);
        assert_eq!(error.kind(), "update_check_failed");
    }
}
