//! Watch ownership (task 4.3): a watch belongs to at most one profile.
//!
//! The link lives in `profiles.json`, so the app can suggest a profile for a plugged-in
//! watch without opening a database (design D6).

use uuid::Uuid;

use super::model::{Profile, Watch};
use super::{ProfileStore, position, tracking};
use crate::{Error, Result};

impl ProfileStore {
    /// The profile that owns the watch with this unit ID, if any.
    ///
    /// # Errors
    /// As [`ProfileStore::list`].
    pub fn owner_of(&self, unit_id: u32) -> Result<Option<Uuid>> {
        let profiles = self.list()?;
        Ok(locate(&profiles, unit_id).map(|(owner, _)| profiles[owner].id))
    }

    /// Links a watch to a profile, or updates its model name when it is already linked
    /// there. A new link is recorded for iCloud sync.
    ///
    /// # Errors
    /// [`Error::NotFound`] for an unknown profile; [`Error::WatchOwned`] when another
    /// profile owns the watch (use [`ProfileStore::move_watch`]); [`Error::Io`] when the
    /// write fails.
    pub fn link_watch(&self, profile: Uuid, unit_id: u32, model: &str) -> Result<Profile> {
        self.update_file(|file| {
            let profiles = &mut file.profiles;
            let index = position(profiles, profile)?;
            match locate(profiles, unit_id) {
                Some((owner, _)) if owner != index => return Err(owned_by(&profiles[owner])),
                Some((_, watch)) => profiles[index].watches[watch].model = model.to_owned(),
                None => {
                    profiles[index].watches.push(Watch {
                        unit_id,
                        model: model.to_owned(),
                        auto_backup: false,
                    });
                    tracking::record_owner(file, unit_id, profile);
                }
            }
            Ok(file.profiles[index].clone())
        })
    }

    /// Moves a watch from its current owner to profile `to`. Refuses unless `confirm` is
    /// true, because the user must agree first (spec "Watch already owned by another
    /// profile"). Moving a watch to the profile that owns it changes nothing. A move is
    /// recorded for iCloud sync.
    ///
    /// # Errors
    /// [`Error::NotFound`] for an unknown profile or a watch no profile owns;
    /// [`Error::WatchOwned`] without `confirm`; [`Error::Io`] when the write fails.
    pub fn move_watch(&self, unit_id: u32, to: Uuid, confirm: bool) -> Result<Profile> {
        self.update_file(|file| {
            let profiles = &mut file.profiles;
            let to_index = position(profiles, to)?;
            let (owner, watch) = locate(profiles, unit_id).ok_or_else(|| {
                Error::NotFound(
                    "No profile owns this watch yet, so there is nothing to move.".into(),
                )
            })?;
            if owner == to_index {
                return Ok(profiles[to_index].clone());
            }
            if !confirm {
                return Err(owned_by(&profiles[owner]));
            }
            let watch = profiles[owner].watches.remove(watch);
            profiles[to_index].watches.push(watch);
            tracking::record_owner(file, unit_id, to);
            Ok(file.profiles[to_index].clone())
        })
    }

    /// Sets `"Back up when plugged in"` for an owned watch.
    ///
    /// # Errors
    /// [`Error::NotFound`] when the profile or watch is unknown; [`Error::Io`] when save fails.
    pub fn set_watch_auto_backup(
        &self,
        profile: Uuid,
        unit_id: u32,
        enabled: bool,
    ) -> Result<Profile> {
        self.update(|profiles| {
            let index = position(profiles, profile)?;
            let watch = profiles[index]
                .watches
                .iter_mut()
                .find(|w| w.unit_id == unit_id)
                .ok_or_else(|| {
                    Error::NotFound("This profile does not own that watch yet.".into())
                })?;
            watch.auto_backup = enabled;
            Ok(profiles[index].clone())
        })
    }
}

/// Where the watch is: the index of its owner profile and its index in that profile's
/// watches. `None` when no profile owns it.
fn locate(profiles: &[Profile], unit_id: u32) -> Option<(usize, usize)> {
    profiles.iter().enumerate().find_map(|(owner, profile)| {
        let watch = profile.watches.iter().position(|w| w.unit_id == unit_id)?;
        Some((owner, watch))
    })
}

/// The error for a watch that `owner` owns.
fn owned_by(owner: &Profile) -> Error {
    Error::WatchOwned { owner: owner.id }
}
