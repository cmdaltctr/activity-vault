//! Per-Mac iCloud Drive backup sync preferences (`<data>/icloud-sync.json`, ADR-016).
//!
//! Defaults to `enabled: true` and `auto_sync: true` so iCloud Drive backups start working
//! automatically when iCloud Drive is available, while still letting the user turn off
//! auto-sync or disable iCloud Drive sync completely on this Mac.

use std::fs::{self, File};
use std::io::Write;

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::Result;
use crate::paths::VaultPaths;

/// Per-Mac iCloud Drive sync preferences.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IcloudSyncSettings {
    /// Whether iCloud Drive sync is enabled on this Mac (default `true`).
    pub enabled: bool,
    /// Whether sync runs automatically on launch and after imports or backups (default `true`).
    pub auto_sync: bool,
}

impl Default for IcloudSyncSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            auto_sync: true,
        }
    }
}

/// Reads `<data>/icloud-sync.json`, returning defaults (`enabled: true, auto_sync: true`)
/// when the file does not exist yet.
///
/// # Errors
/// [`crate::Error::Io`] or [`crate::Error::Json`] when an existing file cannot be read.
pub fn load_icloud_settings(paths: &VaultPaths) -> Result<IcloudSyncSettings> {
    let path = paths.icloud_settings_file();
    match fs::read_to_string(&path) {
        Ok(raw) => Ok(serde_json::from_str(&raw)?),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(IcloudSyncSettings::default()),
        Err(err) => Err(err.into()),
    }
}

/// Writes `<data>/icloud-sync.json` atomically (`.tmp`, `sync_all`, rename).
///
/// # Errors
/// [`crate::Error::Io`] or [`crate::Error::Json`] when writing fails.
pub fn save_icloud_settings(
    paths: &VaultPaths,
    settings: IcloudSyncSettings,
) -> Result<IcloudSyncSettings> {
    let dir = paths.data_dir();
    fs::create_dir_all(&dir)?;
    let path = paths.icloud_settings_file();
    let tmp = dir.join(format!(".icloud-sync-{}.tmp", Uuid::new_v4()));
    let bytes = serde_json::to_vec_pretty(&settings)?;
    let write_res = (|| -> Result<()> {
        let mut file = File::create(&tmp)?;
        file.write_all(&bytes)?;
        file.sync_all()?;
        fs::rename(&tmp, &path)?;
        File::open(&dir)?.sync_all()?;
        Ok(())
    })();
    if write_res.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    write_res?;
    Ok(settings)
}
