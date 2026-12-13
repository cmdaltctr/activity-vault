//! Where Activity Vault keeps its files (design D1, D3).
//!
//! The GUI and `--mcp` mode both use [`VaultPaths`], so they always open the same files.
//! `--mcp` mode has no Tauri `AppHandle`, so the folders come from the bundle ID, not
//! from Tauri's `app_data_dir()`.
//!
//! ```text
//! ~/Library/Application Support/<BUNDLE_ID>/
//!   profiles.json
//!   profiles/<uuid>/activities.db
//!   profiles/<uuid>/archive/
//! ~/Library/Caches/<BUNDLE_ID>/
//! ```

use std::ffi::OsString;
use std::path::{Path, PathBuf};

use uuid::Uuid;

use crate::{Error, Result};

/// The app's bundle ID. The data folder depends on it, so it must never change.
/// A test checks that it equals `identifier` in `src-tauri/tauri.conf.json`.
pub const BUNDLE_ID: &str = "dev.activityvault.desktop";

/// The folders and files of Activity Vault under one home folder.
///
/// Tests pass a temporary home folder to [`VaultPaths::new`]; the app uses
/// [`VaultPaths::from_env`]. Profile folders are named by [`Uuid`], so a profile ID can
/// never point outside the `profiles` folder.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VaultPaths {
    home: PathBuf,
}

impl VaultPaths {
    /// Paths under the given home folder.
    pub fn new(home: impl Into<PathBuf>) -> Self {
        Self { home: home.into() }
    }

    /// Paths under the folder in the `HOME` environment variable.
    ///
    /// # Errors
    /// [`Error::HomeNotSet`] when `HOME` is missing, empty or not absolute.
    pub fn from_env() -> Result<Self> {
        Self::from_home_var(std::env::var_os("HOME"))
    }

    /// Paths under the given `HOME` value. Split from [`Self::from_env`] so tests need not
    /// change the process environment.
    ///
    /// # Errors
    /// [`Error::HomeNotSet`] when the value is missing, empty or not absolute.
    pub fn from_home_var(home: Option<OsString>) -> Result<Self> {
        let home = PathBuf::from(home.ok_or(Error::HomeNotSet)?);
        if !home.is_absolute() {
            return Err(Error::HomeNotSet);
        }
        Ok(Self::new(home))
    }

    /// `~/Library/Application Support/<BUNDLE_ID>/`
    #[must_use]
    pub fn data_dir(&self) -> PathBuf {
        self.home
            .join("Library")
            .join("Application Support")
            .join(BUNDLE_ID)
    }

    /// `~/Library/Caches/<BUNDLE_ID>/`: temporary import folders (zip extraction) live here.
    #[must_use]
    pub fn cache_dir(&self) -> PathBuf {
        self.home.join("Library").join("Caches").join(BUNDLE_ID)
    }

    /// `<data>/profiles.json`: the list of profiles (design D6).
    #[must_use]
    pub fn profiles_file(&self) -> PathBuf {
        self.data_dir().join("profiles.json")
    }

    /// `<data>/activity-vault.log`: privacy-safe JSONL diagnostic log (ADR-015).
    #[must_use]
    pub fn log_file(&self) -> PathBuf {
        self.data_dir().join("activity-vault.log")
    }

    /// `<data>/icloud-sync.json`: per-Mac iCloud Drive sync preferences (ADR-016).
    #[must_use]
    pub fn icloud_settings_file(&self) -> PathBuf {
        self.data_dir().join("icloud-sync.json")
    }

    /// `<data>/profiles/`: holds one folder per profile.
    #[must_use]
    pub fn profiles_dir(&self) -> PathBuf {
        self.data_dir().join("profiles")
    }

    /// `<data>/profiles/<uuid>/`: everything that belongs to one profile.
    #[must_use]
    pub fn profile_dir(&self, id: Uuid) -> PathBuf {
        self.profiles_dir().join(id.hyphenated().to_string())
    }

    /// `<data>/profiles/<uuid>/activities.db`: the profile database.
    #[must_use]
    pub fn database(&self, id: Uuid) -> PathBuf {
        self.profile_dir(id).join("activities.db")
    }

    /// `<data>/profiles/<uuid>/archive/`: the original files, named by SHA-256.
    #[must_use]
    pub fn archive_dir(&self, id: Uuid) -> PathBuf {
        self.profile_dir(id).join("archive")
    }

    /// `<data>/profiles/<uuid>/training-calendar.json`: saved workouts and scheduled dates.
    #[must_use]
    pub fn training_calendar_file(&self, id: Uuid) -> PathBuf {
        self.profile_dir(id).join("training-calendar.json")
    }

    /// `<data>/profiles/<uuid>/routes.json`: saved routes, kept outside SQLite so a
    /// database rebuild never loses them.
    #[must_use]
    pub fn routes_file(&self, id: Uuid) -> PathBuf {
        self.profile_dir(id).join("routes.json")
    }

    /// `<data>/profiles/<uuid>/hidden-imported-workouts.json`: keys of imported Garmin
    /// Connect workouts the owner deleted (ADR-021).
    #[must_use]
    pub fn hidden_workouts_file(&self, id: Uuid) -> PathBuf {
        self.profile_dir(id).join("hidden-imported-workouts.json")
    }

    /// `<data>/profiles/<uuid>/watch-backups/`: full watch snapshots per unit ID.
    #[must_use]
    pub fn watch_backups_dir(&self, id: Uuid) -> PathBuf {
        self.profile_dir(id).join("watch-backups")
    }

    /// `<data>/profiles/<uuid>/watch-backups/<unit_id>/`: snapshots for one watch.
    #[must_use]
    pub fn watch_unit_backups_dir(&self, id: Uuid, unit_id: u32) -> PathBuf {
        self.watch_backups_dir(id).join(unit_id.to_string())
    }

    /// `<data>/maps/`: shared offline map packs and cached style assets (ADR-013).
    #[must_use]
    pub fn maps_dir(&self) -> PathBuf {
        self.data_dir().join("maps")
    }

    /// `<data>/maps/packs/`: saved `.mbtiles` pack files and `.tmp` staging files.
    #[must_use]
    pub fn maps_packs_dir(&self) -> PathBuf {
        self.maps_dir().join("packs")
    }

    /// `<data>/maps/assets/`: cached OpenFreeMap styles, sprites and font glyphs.
    #[must_use]
    pub fn maps_assets_dir(&self) -> PathBuf {
        self.maps_dir().join("assets")
    }

    /// `<data>/maps/packs.json`: metadata index of downloaded offline map packs.
    #[must_use]
    pub fn maps_index_file(&self) -> PathBuf {
        self.maps_dir().join("packs.json")
    }

    /// `<data>/net/`: shared cross-process throttle files for outbound services
    /// (place search, routing), used by the GUI and every `--mcp` process.
    #[must_use]
    pub fn net_dir(&self) -> PathBuf {
        self.data_dir().join("net")
    }

    /// `~/Library/Mobile Documents/com~apple~CloudDocs`: user's iCloud Drive root on macOS.
    #[must_use]
    pub fn icloud_drive_dir(&self) -> PathBuf {
        self.home
            .join("Library")
            .join("Mobile Documents")
            .join("com~apple~CloudDocs")
    }

    /// `~/Library/Mobile Documents/com~apple~CloudDocs/Activity Vault`: opt-in sync folder.
    #[must_use]
    pub fn icloud_vault_dir(&self) -> PathBuf {
        self.icloud_drive_dir().join("Activity Vault")
    }

    /// The home folder these paths are under.
    #[must_use]
    pub fn home(&self) -> &Path {
        &self.home
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "0f8fad5b-d9cb-469f-a165-70867728950e";

    fn paths() -> VaultPaths {
        VaultPaths::new("/vault-test-home")
    }

    #[test]
    fn data_and_cache_folders_come_from_the_bundle_id() {
        assert_eq!(
            paths().data_dir(),
            Path::new("/vault-test-home/Library/Application Support/dev.activityvault.desktop")
        );
        assert_eq!(
            paths().cache_dir(),
            Path::new("/vault-test-home/Library/Caches/dev.activityvault.desktop")
        );
    }

    #[test]
    fn profile_files_sit_in_a_uuid_folder() {
        let id = Uuid::parse_str(ID).unwrap();
        let data = "/vault-test-home/Library/Application Support/dev.activityvault.desktop";
        assert_eq!(
            paths().profiles_file(),
            PathBuf::from(format!("{data}/profiles.json"))
        );
        assert_eq!(
            paths().log_file(),
            PathBuf::from(format!("{data}/activity-vault.log"))
        );
        assert_eq!(
            paths().icloud_settings_file(),
            PathBuf::from(format!("{data}/icloud-sync.json"))
        );
        assert_eq!(
            paths().profiles_dir(),
            PathBuf::from(format!("{data}/profiles"))
        );
        assert_eq!(
            paths().profile_dir(id),
            PathBuf::from(format!("{data}/profiles/{ID}"))
        );
        assert_eq!(
            paths().database(id),
            PathBuf::from(format!("{data}/profiles/{ID}/activities.db"))
        );
        assert_eq!(
            paths().archive_dir(id),
            PathBuf::from(format!("{data}/profiles/{ID}/archive"))
        );
        assert_eq!(
            paths().training_calendar_file(id),
            PathBuf::from(format!("{data}/profiles/{ID}/training-calendar.json"))
        );
        assert_eq!(
            paths().routes_file(id),
            PathBuf::from(format!("{data}/profiles/{ID}/routes.json"))
        );
        assert_eq!(paths().net_dir(), PathBuf::from(format!("{data}/net")));
        assert_eq!(
            paths().hidden_workouts_file(id),
            PathBuf::from(format!(
                "{data}/profiles/{ID}/hidden-imported-workouts.json"
            ))
        );
        assert_eq!(
            paths().icloud_drive_dir(),
            PathBuf::from("/vault-test-home/Library/Mobile Documents/com~apple~CloudDocs")
        );
        assert_eq!(
            paths().icloud_vault_dir(),
            PathBuf::from(
                "/vault-test-home/Library/Mobile Documents/com~apple~CloudDocs/Activity Vault"
            )
        );
    }

    #[test]
    fn maps_folders_sit_in_shared_data_dir_outside_profiles() {
        let data = "/vault-test-home/Library/Application Support/dev.activityvault.desktop";
        let maps = paths().maps_dir();
        assert_eq!(maps, PathBuf::from(format!("{data}/maps")));
        assert_eq!(
            paths().maps_packs_dir(),
            PathBuf::from(format!("{data}/maps/packs"))
        );
        assert_eq!(
            paths().maps_assets_dir(),
            PathBuf::from(format!("{data}/maps/assets"))
        );
        assert_eq!(
            paths().maps_index_file(),
            PathBuf::from(format!("{data}/maps/packs.json"))
        );
        assert!(!maps.starts_with(paths().profiles_dir()));
        assert!(maps.starts_with(paths().data_dir()));
    }

    #[test]
    fn home_var_must_be_set_and_absolute() {
        let ok = VaultPaths::from_home_var(Some("/another-home".into())).unwrap();
        assert_eq!(ok.home(), Path::new("/another-home"));
        for bad in [None, Some(OsString::new()), Some("relative/home".into())] {
            assert!(matches!(
                VaultPaths::from_home_var(bad),
                Err(Error::HomeNotSet)
            ));
        }
    }

    #[test]
    fn bundle_id_matches_tauri_conf() {
        let conf_path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../src-tauri/tauri.conf.json"
        );
        let conf: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(conf_path).unwrap()).unwrap();
        assert_eq!(conf["identifier"].as_str(), Some(BUNDLE_ID));
    }
}
