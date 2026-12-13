//! Profiles in `profiles.json` and watch ownership (design D6, tasks 4.2 and 4.3).
//!
//! [`ProfileStore`] is the only writer of `profiles.json`. Each change loads the file,
//! checks the rules, and saves it atomically. A lock inside the store runs changes one at
//! a time, so two app commands, or a command and an iCloud sync merge, cannot lose each
//! other's change. Deletes and watch owner changes are also recorded in the file, so iCloud
//! sync carries them to the other Mac (ADR-026). The MCP server only reads
//! (with [`ProfileStore::list`] or [`ProfileStore::get`]) on every tool call, so an access
//! level change in the app applies at once (design D11).
//!
//! Each profile owns the folder `profiles/<uuid>/` with its database and archive. Rename,
//! access and watch changes edit `profiles.json` only and never touch any folder.

mod fitness;
mod model;
pub(crate) mod store;
mod time_zone;
mod tracking;
mod watches;

use std::path::Path;
use std::sync::{Mutex, MutexGuard, PoisonError};

use uuid::Uuid;

pub(crate) use model::{DeletedProfile, ProfilesFile, WatchOwner};
pub use model::{FORMAT_VERSION, MAX_NAME_CHARS, PALETTE, Profile, Sex, Watch};
pub use time_zone::mac_time_zone;

use crate::domain::AgentAccess;
use crate::paths::VaultPaths;
use crate::{Error, Result};

/// Reads and changes `profiles.json` and creates and deletes profile folders.
#[derive(Debug)]
pub struct ProfileStore {
    paths: VaultPaths,
    /// Gives the IANA zone of a new profile. [`mac_time_zone`] in the app; fixed in tests.
    local_zone: fn() -> String,
    /// Held for each load-change-save, so changes from two threads never mix.
    lock: Mutex<()>,
}

impl ProfileStore {
    /// A store whose new profiles get the Mac's time zone.
    #[must_use]
    pub fn new(paths: VaultPaths) -> Self {
        Self::with_zone_source(paths, mac_time_zone)
    }

    /// A store whose new profiles get the zone from `local_zone`. Tests use this so they do
    /// not depend on the Mac's settings.
    #[must_use]
    pub fn with_zone_source(paths: VaultPaths, local_zone: fn() -> String) -> Self {
        Self {
            paths,
            local_zone,
            lock: Mutex::new(()),
        }
    }

    /// The folders this store reads and writes.
    pub(crate) fn paths(&self) -> &VaultPaths {
        &self.paths
    }

    /// All profiles, in creation order. An empty list when `profiles.json` does not exist.
    ///
    /// # Errors
    /// [`Error::Json`] when the file is damaged; [`Error::Io`] when it cannot be read.
    pub fn list(&self) -> Result<Vec<Profile>> {
        store::load(&self.paths.profiles_file())
    }

    /// The profile with this ID.
    ///
    /// # Errors
    /// [`Error::NotFound`] when no profile has this ID; else as [`Self::list`].
    pub fn get(&self, id: Uuid) -> Result<Profile> {
        let mut profiles = self.list()?;
        let index = position(&profiles, id)?;
        Ok(profiles.swap_remove(index))
    }

    /// Creates a profile and its folder `profiles/<uuid>/archive/`.
    ///
    /// The name is trimmed. `time_zone` is the local zone, `agent_access` is `off` and
    /// `agent_write_workouts` and `agent_write_routes` are `false`.
    ///
    /// # Errors
    /// [`Error::InvalidInput`] when the name is empty, too long or already used (ignoring
    /// case), or the colour is not in [`PALETTE`]; [`Error::Io`] when a write fails.
    pub fn create(&self, name: &str, colour: &str) -> Result<Profile> {
        let _guard = self.lock();
        let path = self.paths.profiles_file();
        let mut file = store::load_file(&path)?;
        let name = model::clean_name(name)?;
        model::check_colour(colour)?;
        model::check_name_free(&file.profiles, &name, None)?;
        let profile = Profile {
            id: Uuid::new_v4(),
            name,
            colour: colour.to_owned(),
            time_zone: (self.local_zone)(),
            agent_access: AgentAccess::Off,
            agent_write_workouts: false,
            agent_write_routes: false,
            sex: None,
            birth_year: None,
            watches: Vec::new(),
        };
        std::fs::create_dir_all(self.paths.archive_dir(profile.id))?;
        file.profiles.push(profile.clone());
        if let Err(err) = store::save_file(&path, &file) {
            // The folder is new and empty, so removing it loses nothing. If the removal
            // fails too, an empty folder that no profile names is harmless.
            let _ = std::fs::remove_dir_all(self.paths.profile_dir(profile.id));
            return Err(err);
        }
        Ok(profile)
    }

    /// Changes a profile's name and colour. The name rules are the same as for
    /// [`Self::create`]; the profile may keep its own name in another case. Never touches
    /// the profile folder.
    ///
    /// # Errors
    /// [`Error::NotFound`] for an unknown ID; else as [`Self::create`].
    pub fn rename(&self, id: Uuid, name: &str, colour: &str) -> Result<Profile> {
        self.update(|profiles| {
            let index = position(profiles, id)?;
            let name = model::clean_name(name)?;
            model::check_colour(colour)?;
            model::check_name_free(profiles, &name, Some(id))?;
            let profile = &mut profiles[index];
            profile.name = name;
            profile.colour = colour.to_owned();
            Ok(profile.clone())
        })
    }

    /// Sets what an AI agent may read from this profile.
    ///
    /// # Errors
    /// [`Error::NotFound`] for an unknown ID; [`Error::Io`] when the write fails.
    pub fn set_agent_access(&self, id: Uuid, level: AgentAccess) -> Result<Profile> {
        self.update(|profiles| {
            let index = position(profiles, id)?;
            profiles[index].agent_access = level;
            Ok(profiles[index].clone())
        })
    }

    /// Sets whether an AI agent may create, edit, delete or schedule workouts for this profile.
    ///
    /// # Errors
    /// [`Error::NotFound`] for an unknown ID; [`Error::Io`] when the write fails.
    pub fn set_agent_write_workouts(&self, id: Uuid, enabled: bool) -> Result<Profile> {
        self.update(|profiles| {
            let index = position(profiles, id)?;
            profiles[index].agent_write_workouts = enabled;
            Ok(profiles[index].clone())
        })
    }

    /// Sets whether an AI agent may search places, plan routes and save or delete its own
    /// routes for this profile.
    ///
    /// # Errors
    /// [`Error::NotFound`] for an unknown ID; [`Error::Io`] when the write fails.
    pub fn set_agent_write_routes(&self, id: Uuid, enabled: bool) -> Result<Profile> {
        self.update(|profiles| {
            let index = position(profiles, id)?;
            profiles[index].agent_write_routes = enabled;
            Ok(profiles[index].clone())
        })
    }

    /// Sets or clears a profile's sex and birth year (both optional). They only rate VO2 Max
    /// against Garmin's age and sex table. A birth year must be from 1900 to this calendar year.
    ///
    /// # Errors
    /// [`Error::NotFound`] for an unknown ID; [`Error::InvalidInput`] for a birth year outside
    /// that range; [`Error::Io`] when the write fails.
    pub fn set_fitness_details(
        &self,
        id: Uuid,
        sex: Option<Sex>,
        birth_year: Option<u16>,
    ) -> Result<Profile> {
        self.set_fitness_details_in_year(id, sex, birth_year, fitness::current_year())
    }

    /// [`Self::set_fitness_details`] with the calendar year given, so tests do not read the clock.
    fn set_fitness_details_in_year(
        &self,
        id: Uuid,
        sex: Option<Sex>,
        birth_year: Option<u16>,
        current_year: u16,
    ) -> Result<Profile> {
        self.update(|profiles| {
            let index = position(profiles, id)?;
            fitness::check_birth_year(birth_year, current_year)?;
            let profile = &mut profiles[index];
            profile.sex = sex;
            profile.birth_year = birth_year;
            Ok(profile.clone())
        })
    }

    /// Deletes a profile: `mover` moves its folder to the Bin, then the entry leaves
    /// `profiles.json` and the delete is recorded there for iCloud sync. In the app `mover` is [`move_to_bin`]; tests pass a fake so they do
    /// not fill the real Bin.
    ///
    /// The caller must close the profile's open database connection first (the Tauri
    /// layer does this). If the folder is already gone, only the entry is removed.
    ///
    /// # Errors
    /// [`Error::NotFound`] for an unknown ID; any error from `mover`, in which case
    /// `profiles.json` is unchanged; [`Error::Io`] when the write fails.
    pub fn delete(&self, id: Uuid, mover: impl FnOnce(&Path) -> Result<()>) -> Result<()> {
        self.update_file(|file| {
            let index = position(&file.profiles, id)?;
            let folder = self.paths.profile_dir(id);
            if folder.exists() {
                mover(&folder)?;
            }
            file.profiles.remove(index);
            tracking::record_delete(file, id);
            Ok(())
        })
    }

    /// Loads the profiles, applies `change` and saves them, all under the lock.
    /// Nothing is saved when `change` fails.
    pub(crate) fn update<T>(
        &self,
        change: impl FnOnce(&mut Vec<Profile>) -> Result<T>,
    ) -> Result<T> {
        self.update_file(|file| change(&mut file.profiles))
    }

    /// Loads the whole file with its history, applies `change` and saves it when it changed,
    /// all under the lock. Nothing is saved when `change` fails. Every writer, iCloud sync
    /// included, goes through here.
    pub(crate) fn update_file<T>(
        &self,
        change: impl FnOnce(&mut ProfilesFile) -> Result<T>,
    ) -> Result<T> {
        let _guard = self.lock();
        let path = self.paths.profiles_file();
        let before = store::load_file(&path)?;
        let mut file = before.clone();
        let result = change(&mut file)?;
        if file != before {
            store::save_file(&path, &file)?;
        }
        Ok(result)
    }

    fn lock(&self) -> MutexGuard<'_, ()> {
        // The guarded value is `()`, so a panic in another thread leaves nothing broken.
        self.lock.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// Moves a folder to the macOS Bin with the `trash` crate, so the user can restore it.
///
/// # Errors
/// [`Error::Io`] when macOS refuses the move. The message has no path in it.
pub fn move_to_bin(folder: &Path) -> Result<()> {
    trash::delete(folder).map_err(|_| {
        Error::Io(std::io::Error::other(
            "The profile folder could not be moved to the Bin.",
        ))
    })
}

/// The index of the profile with this ID.
fn position(profiles: &[Profile], id: Uuid) -> Result<usize> {
    profiles.iter().position(|p| p.id == id).ok_or_else(|| {
        Error::NotFound("This profile does not exist. It may have been deleted.".into())
    })
}

#[cfg(test)]
mod tests;
