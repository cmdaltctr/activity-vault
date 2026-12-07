//! Clean app relaunch after an update or macOS permission change (TDR-012).
//!
//! Tauri 2.13's `AppHandle::request_restart()` invokes `/usr/bin/open -n -g <bundle>` before
//! the current process exits. Because `-n` starts a second concurrent instance while the old
//! process still owns the pinned Dock tile, macOS Dock creates a duplicate icon.
//!
//! When running inside a macOS `.app` bundle, this module spawns a detached `/bin/sh` helper
//! that waits for the current PID to exit (up to 10 seconds) and then runs `/usr/bin/open`
//! without `-n` or `-g`, while calling `app.exit(0)` immediately so the Dock tile is freed
//! before the updated bundle launches. Outside a `.app` bundle (such as `tauri dev`), it falls
//! back to `AppHandle::request_restart()`.

use std::ffi::OsStr;
#[cfg(unix)]
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use tauri::{AppHandle, Runtime};

const RELAUNCH_SCRIPT: &str = r#"pid=$1
bundle=$2
i=0
while kill -0 "$pid" 2>/dev/null && [ "$i" -lt 100 ]; do
  sleep 0.1
  i=$((i + 1))
done
exec /usr/bin/open "$bundle""#;

/// Returns the enclosing `.app` bundle path when `exe` lives at `<bundle>.app/Contents/MacOS/<bin>`.
pub fn macos_app_bundle(exe: &Path) -> Option<PathBuf> {
    let macos_dir = exe.parent()?;
    if macos_dir.file_name() != Some(OsStr::new("MacOS")) {
        return None;
    }
    let contents_dir = macos_dir.parent()?;
    if contents_dir.file_name() != Some(OsStr::new("Contents")) {
        return None;
    }
    let bundle_dir = contents_dir.parent()?;
    if bundle_dir.extension() != Some(OsStr::new("app")) {
        return None;
    }
    Some(bundle_dir.to_path_buf())
}

/// Builds a detached helper command that waits for `pid` to exit and opens `bundle`.
fn relaunch_command(pid: u32, bundle: &Path) -> Command {
    let mut cmd = Command::new("/bin/sh");
    cmd.arg("-c")
        .arg(RELAUNCH_SCRIPT)
        .arg("_")
        .arg(pid.to_string())
        .arg(bundle)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(unix)]
    cmd.process_group(0);
    cmd
}

/// Restarts the app without creating a duplicate macOS Dock icon.
pub fn relaunch<R: Runtime>(app: &AppHandle<R>) {
    #[cfg(target_os = "macos")]
    {
        let bundle = std::env::current_exe()
            .ok()
            .and_then(|exe| macos_app_bundle(&exe));
        if let Some(bundle) = bundle {
            if relaunch_command(std::process::id(), &bundle)
                .spawn()
                .is_ok()
            {
                app.exit(0);
                return;
            }
            eprintln!("activity-vault: relaunch helper failed; falling back to Tauri restart");
        }
    }
    app.request_restart();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn macos_app_bundle_extracts_standard_bundle_with_spaces() {
        let exe = Path::new("/Applications/Activity Vault.app/Contents/MacOS/activity-vault");
        assert_eq!(
            macos_app_bundle(exe),
            Some(PathBuf::from("/Applications/Activity Vault.app"))
        );
    }

    #[test]
    fn macos_app_bundle_rejects_non_bundle_paths() {
        assert_eq!(
            macos_app_bundle(Path::new("/work/target/debug/activity-vault")),
            None
        );
        assert_eq!(
            macos_app_bundle(Path::new(
                "/Applications/Activity Vault.app/Contents/Other/activity-vault"
            )),
            None
        );
        assert_eq!(
            macos_app_bundle(Path::new(
                "/Applications/Activity Vault.app/Wrong/MacOS/activity-vault"
            )),
            None
        );
        assert_eq!(
            macos_app_bundle(Path::new(
                "/Applications/Activity Vault/Contents/MacOS/activity-vault"
            )),
            None
        );
    }

    #[test]
    fn relaunch_command_passes_pid_and_bundle_as_positional_args_without_new_instance_flag() {
        let bundle = Path::new("/Applications/Activity Vault.app");
        let cmd = relaunch_command(4242, bundle);
        assert_eq!(cmd.get_program(), OsStr::new("/bin/sh"));
        let args: Vec<&OsStr> = cmd.get_args().collect();
        assert_eq!(
            args,
            vec![
                OsStr::new("-c"),
                OsStr::new(RELAUNCH_SCRIPT),
                OsStr::new("_"),
                OsStr::new("4242"),
                OsStr::new("/Applications/Activity Vault.app"),
            ]
        );
        assert!(RELAUNCH_SCRIPT.contains("exec /usr/bin/open \"$bundle\""));
        assert!(!RELAUNCH_SCRIPT.contains("open -n"));
        assert!(!RELAUNCH_SCRIPT.contains("open -g"));
    }

    #[cfg(unix)]
    #[test]
    fn wait_loop_waits_for_child_pid_to_exit_before_running_open_step() {
        let mut sleeper = Command::new("/bin/sleep").arg("0.2").spawn().unwrap();
        let wait_only =
            RELAUNCH_SCRIPT.replace("exec /usr/bin/open \"$bundle\"", "printf '%s' \"$bundle\"");
        let helper = Command::new("/bin/sh")
            .arg("-c")
            .arg(wait_only)
            .arg("_")
            .arg(sleeper.id().to_string())
            .arg("/Applications/Activity Vault.app")
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let _ = sleeper.wait();
        let output = helper.wait_with_output().unwrap();
        assert!(output.status.success());
        assert_eq!(
            String::from_utf8_lossy(&output.stdout),
            "/Applications/Activity Vault.app"
        );
    }
}
