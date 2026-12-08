//! Clean app relaunch after an update or macOS permission change (TDR-014, superseding TDR-012).
//!
//! Tauri 2.13's `AppHandle::request_restart()` invokes `/usr/bin/open -n -g <bundle>` before
//! the current process exits. Because `-n` starts a second concurrent instance while the old
//! process still owns the pinned Dock tile, macOS Dock creates a duplicate icon.
//!
//! When running inside a macOS `.app` bundle, this module spawns a detached `/bin/sh` helper
//! that:
//! 1. waits for the exiting PID to disappear from the OS process table (up to 10 s);
//! 2. waits for LaunchServices (`lsappinfo`) to clear that PID's ASN (up to 3 s);
//! 3. refreshes the swapped bundle's LaunchServices record (`lsregister -f`) and pauses 300 ms;
//! 4. runs `/usr/bin/open` without `-n` or `-g` and retries up to 4 times until the new GUI
//!    instance registers under the app's bundle ID (ignoring headless `--mcp` processes).
//!
//! Outside a `.app` bundle (such as `tauri dev`) or if spawning the helper fails, it falls back
//! to `AppHandle::request_restart()`.

use std::ffi::OsStr;
#[cfg(unix)]
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use tauri::{AppHandle, Runtime};

const RELAUNCH_SCRIPT: &str = r#"pid=$1
bundle=$2
bundle_id=$3
lsapp=${AV_LSAPPINFO:-/usr/bin/lsappinfo}
lsreg=${AV_LSREGISTER:-/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister}
opener=${AV_OPEN:-/usr/bin/open}

i=0
while kill -0 "$pid" 2>/dev/null && [ "$i" -lt 100 ]; do
  sleep 0.1
  i=$((i + 1))
done

if [ -x "$lsapp" ]; then
  i=0
  while [ -n "$("$lsapp" find "pid=$pid" 2>/dev/null)" ] && [ "$i" -lt 30 ]; do
    sleep 0.1
    i=$((i + 1))
  done
fi

if [ -x "$lsreg" ]; then
  "$lsreg" -f "$bundle" >/dev/null 2>&1 || true
fi

sleep 0.3

attempt=0
while [ "$attempt" -lt 4 ]; do
  if [ -x "$lsapp" ] && [ -n "$("$lsapp" find "bundleid=$bundle_id" 2>/dev/null)" ]; then
    exit 0
  fi
  "$opener" "$bundle" >/dev/null 2>&1 || true
  if [ ! -x "$lsapp" ]; then
    exit 0
  fi
  w=0
  while [ "$w" -lt 15 ]; do
    if [ -n "$("$lsapp" find "bundleid=$bundle_id" 2>/dev/null)" ]; then
      exit 0
    fi
    sleep 0.1
    w=$((w + 1))
  done
  attempt=$((attempt + 1))
  if [ -x "$lsreg" ]; then
    "$lsreg" -f "$bundle" >/dev/null 2>&1 || true
  fi
  sleep 0.3
done"#;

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
fn relaunch_command(pid: u32, bundle: &Path, bundle_id: &str) -> Command {
    let mut cmd = Command::new("/bin/sh");
    cmd.arg("-c")
        .arg(RELAUNCH_SCRIPT)
        .arg("_")
        .arg(pid.to_string())
        .arg(bundle)
        .arg(bundle_id)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(unix)]
    cmd.process_group(0);
    cmd
}

/// Restarts the app without creating a duplicate macOS Dock icon.
pub fn relaunch<R: Runtime>(app: &AppHandle<R>) {
    relaunch_from_exe(app, None);
}

/// Restarts the app, preferring an executable path captured before an in-place bundle swap.
pub fn relaunch_from_exe<R: Runtime>(app: &AppHandle<R>, pre_install_exe: Option<&Path>) {
    #[cfg(target_os = "macos")]
    {
        let bundle = pre_install_exe.and_then(macos_app_bundle).or_else(|| {
            std::env::current_exe()
                .ok()
                .and_then(|e| macos_app_bundle(&e))
        });
        if let Some(bundle) = bundle {
            let bundle_id = app.config().identifier.as_str();
            if relaunch_command(std::process::id(), &bundle, bundle_id)
                .spawn()
                .is_ok()
            {
                app.exit(0);
                return;
            }
            eprintln!("activity-vault: relaunch helper failed; falling back to Tauri restart");
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = pre_install_exe;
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
    fn relaunch_command_passes_pid_bundle_and_bundle_id_without_new_instance_flag() {
        let bundle = Path::new("/Applications/Activity Vault.app");
        let cmd = relaunch_command(4242, bundle, "dev.activityvault.desktop");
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
                OsStr::new("dev.activityvault.desktop"),
            ]
        );
        assert!(RELAUNCH_SCRIPT.contains("\"$opener\" \"$bundle\""));
        assert!(RELAUNCH_SCRIPT.contains("\"$lsapp\" find \"pid=$pid\""));
        assert!(RELAUNCH_SCRIPT.contains("\"$lsapp\" find \"bundleid=$bundle_id\""));
        assert!(RELAUNCH_SCRIPT.contains("\"$lsreg\" -f \"$bundle\""));
        assert!(!RELAUNCH_SCRIPT.contains("open -n"));
        assert!(!RELAUNCH_SCRIPT.contains("open -g"));
    }

    #[cfg(unix)]
    fn write_executable(path: &Path, body: &str) {
        use std::os::unix::fs::PermissionsExt;
        std::fs::write(path, body).unwrap();
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn relaunch_script_waits_for_pid_and_lsappinfo_then_retries_until_registered() {
        let dir = std::env::temp_dir().join(format!("av-relaunch-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let log_file = dir.join("events.log");
        let open_count = dir.join("open_count");
        let pid_checks = dir.join("pid_checks");
        let fake_open = dir.join("open");
        let fake_lsapp = dir.join("lsappinfo");
        let fake_lsreg = dir.join("lsregister");

        // Simulates a LaunchServices race: the first `open` call returns 0 without launching,
        // and the second `open` succeeds so `lsappinfo find bundleid=...` reports the new app.
        write_executable(
            &fake_open,
            &format!(
                "#!/bin/sh\nc=$(cat \"{count}\" 2>/dev/null || echo 0)\nc=$((c + 1))\necho \"$c\" > \"{count}\"\necho \"open:$c:$1\" >> \"{log}\"\n",
                count = open_count.display(),
                log = log_file.display()
            ),
        );
        // Keeps the old PID's ASN alive for one check after `kill -0` succeeds, then clears it;
        // reports the new bundle ID only after the 2nd `open` attempt.
        write_executable(
            &fake_lsapp,
            &format!(
                "#!/bin/sh\ncase \"$2\" in\n  pid=*)\n    p=$(cat \"{pc}\" 2>/dev/null || echo 0)\n    p=$((p + 1))\n    echo \"$p\" > \"{pc}\"\n    if [ \"$p\" -eq 1 ]; then echo 'ASN:0x0-old:'; fi\n    ;;\n  bundleid=*)\n    c=$(cat \"{count}\" 2>/dev/null || echo 0)\n    if [ \"$c\" -ge 2 ]; then echo 'ASN:0x0-new:'; fi\n    ;;\nesac\n",
                pc = pid_checks.display(),
                count = open_count.display()
            ),
        );
        write_executable(
            &fake_lsreg,
            &format!(
                "#!/bin/sh\necho \"lsreg:$1:$2\" >> \"{log}\"\n",
                log = log_file.display()
            ),
        );

        let mut sleeper = Command::new("/bin/sleep").arg("0.2").spawn().unwrap();
        let helper = Command::new("/bin/sh")
            .arg("-c")
            .arg(RELAUNCH_SCRIPT)
            .arg("_")
            .arg(sleeper.id().to_string())
            .arg("/Applications/Activity Vault.app")
            .arg("dev.activityvault.desktop")
            .env("AV_OPEN", &fake_open)
            .env("AV_LSAPPINFO", &fake_lsapp)
            .env("AV_LSREGISTER", &fake_lsreg)
            .status()
            .unwrap();
        let _ = sleeper.wait();
        assert!(helper.success());

        let events = std::fs::read_to_string(&log_file).unwrap();
        let lines: Vec<&str> = events.lines().collect();
        assert_eq!(
            lines,
            vec![
                "lsreg:-f:/Applications/Activity Vault.app",
                "open:1:/Applications/Activity Vault.app",
                "lsreg:-f:/Applications/Activity Vault.app",
                "open:2:/Applications/Activity Vault.app",
            ]
        );
        assert!(
            std::fs::read_to_string(&pid_checks)
                .unwrap()
                .trim()
                .parse::<u32>()
                .unwrap()
                >= 2
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}
