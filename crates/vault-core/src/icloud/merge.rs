//! Merges this Mac's `profiles.json` with the iCloud Drive copy (ADR-012, ADR-026).
//!
//! - A profile on one side only is copied to the other, with agent access `off` and both
//!   agent write flags `false`.
//! - A profile deleted on either Mac is dropped from both lists and never comes back.
//! - Each watch goes to the owner of its newest recorded link or move. A watch with no
//!   record (a file from before ADR-026) stays with its owner on this Mac, else the iCloud
//!   owner, and that choice is recorded at time 0 so the other Mac follows it. Either way
//!   a watch ends in at most one profile.

use std::collections::{BTreeMap, HashMap, HashSet};

use uuid::Uuid;

use crate::domain::AgentAccess;
use crate::profiles::{DeletedProfile, Profile, ProfilesFile, Watch, WatchOwner};

/// The merged iCloud copy and what the merge did to this Mac's list.
pub(super) struct RemoteMerge {
    /// The new iCloud Drive `profiles.json`.
    pub remote: ProfilesFile,
    /// Profiles copied from this Mac to iCloud Drive.
    pub pushed: usize,
    /// Profiles copied from iCloud Drive to this Mac.
    pub pulled: usize,
    /// Profiles that left this Mac's list because another Mac deleted them.
    pub removed: Vec<Uuid>,
}

/// Merges `remote` into `local` in place and returns the new iCloud copy. Both files end up
/// with the same profiles, the same owner for every watch and the same history.
pub(super) fn merge(local: &mut ProfilesFile, remote: &ProfilesFile) -> RemoteMerge {
    let deleted = merge_deleted(&local.deleted_profiles, &remote.deleted_profiles);
    let gone: HashSet<Uuid> = deleted.iter().map(|d| d.id).collect();
    let owners = merge_owners(&local.watch_owners, &remote.watch_owners);

    let removed = local
        .profiles
        .iter()
        .map(|p| p.id)
        .filter(|id| gone.contains(id))
        .collect();
    let local_kept = kept(&local.profiles, &gone);
    let remote_kept = kept(&remote.profiles, &gone);
    let owner_of = resolve_owners(&owners, &local_kept, &remote_kept);
    let owners = settle_unrecorded(owners, &owner_of);

    let to_push = missing_from(&local_kept, &remote_kept);
    let to_pull = missing_from(&remote_kept, &local_kept);
    let (pushed, pulled) = (to_push.len(), to_pull.len());

    let mut local_out = local_kept.clone();
    local_out.extend(to_pull);
    place_watches(
        &mut local_out,
        &owner_of,
        &watch_data(&local_kept, &remote_kept),
    );
    let mut remote_out = remote_kept.clone();
    remote_out.extend(to_push);
    place_watches(
        &mut remote_out,
        &owner_of,
        &watch_data(&remote_kept, &local_kept),
    );

    local.profiles = local_out;
    local.deleted_profiles.clone_from(&deleted);
    local.watch_owners.clone_from(&owners);
    RemoteMerge {
        remote: ProfilesFile {
            profiles: remote_out,
            deleted_profiles: deleted,
            watch_owners: owners,
            ..ProfilesFile::empty()
        },
        pushed,
        pulled,
        removed,
    }
}

/// Every deleted profile from both sides, sorted by ID, each with its first delete time.
fn merge_deleted(a: &[DeletedProfile], b: &[DeletedProfile]) -> Vec<DeletedProfile> {
    let mut by_id: BTreeMap<Uuid, i64> = BTreeMap::new();
    for d in a.iter().chain(b) {
        let at = by_id.entry(d.id).or_insert(d.deleted_at);
        *at = (*at).min(d.deleted_at);
    }
    by_id
        .into_iter()
        .map(|(id, deleted_at)| DeletedProfile { id, deleted_at })
        .collect()
}

/// The newest record of each watch from both sides, sorted by unit ID. Equal times (two
/// Macs changing the same watch in the same millisecond) pick the larger profile ID, so
/// both Macs choose the same owner.
fn merge_owners(a: &[WatchOwner], b: &[WatchOwner]) -> Vec<WatchOwner> {
    let mut by_unit: BTreeMap<u32, &WatchOwner> = BTreeMap::new();
    for record in a.iter().chain(b) {
        let newer = by_unit.get(&record.unit_id).is_none_or(|current| {
            (record.changed_at, record.owner) > (current.changed_at, current.owner)
        });
        if newer {
            by_unit.insert(record.unit_id, record);
        }
    }
    by_unit.into_values().cloned().collect()
}

fn kept(profiles: &[Profile], gone: &HashSet<Uuid>) -> Vec<Profile> {
    profiles
        .iter()
        .filter(|p| !gone.contains(&p.id))
        .cloned()
        .collect()
}

/// Copies of the profiles in `from` that `to` lacks, with every agent permission off.
fn missing_from(from: &[Profile], to: &[Profile]) -> Vec<Profile> {
    let present: HashSet<Uuid> = to.iter().map(|p| p.id).collect();
    from.iter()
        .filter(|p| !present.contains(&p.id))
        .map(|p| Profile {
            agent_access: AgentAccess::Off,
            agent_write_workouts: false,
            agent_write_routes: false,
            ..p.clone()
        })
        .collect()
}

/// The one owner of each watch: the newest record, else the first profile listing it on
/// this Mac, else the first one in iCloud.
fn resolve_owners(
    owners: &[WatchOwner],
    local: &[Profile],
    remote: &[Profile],
) -> HashMap<u32, Uuid> {
    let mut owner_of: HashMap<u32, Uuid> = owners.iter().map(|o| (o.unit_id, o.owner)).collect();
    for profile in local.iter().chain(remote) {
        for watch in &profile.watches {
            owner_of.entry(watch.unit_id).or_insert(profile.id);
        }
    }
    owner_of
}

/// `owners` plus a record at time 0 for each watch that had none, sorted by unit ID. The
/// owner chosen here then stands on the other Mac too, so two Macs that listed such a watch
/// in different profiles agree after one sync each. Any real link or move is newer.
fn settle_unrecorded(
    mut owners: Vec<WatchOwner>,
    owner_of: &HashMap<u32, Uuid>,
) -> Vec<WatchOwner> {
    let recorded: HashSet<u32> = owners.iter().map(|o| o.unit_id).collect();
    owners.extend(
        owner_of
            .iter()
            .filter(|(unit, _)| !recorded.contains(unit))
            .map(|(&unit_id, &owner)| WatchOwner {
                unit_id,
                owner,
                changed_at: 0,
            }),
    );
    owners.sort_unstable_by_key(|o| o.unit_id);
    owners
}

/// Each watch's details (model, automatic backup) from `own` first, else from `other`.
fn watch_data(own: &[Profile], other: &[Profile]) -> HashMap<u32, Watch> {
    let mut data = HashMap::new();
    for watch in own.iter().chain(other).flat_map(|p| &p.watches) {
        data.entry(watch.unit_id).or_insert_with(|| watch.clone());
    }
    data
}

/// Gives each profile exactly the watches it owns: the ones it already lists keep their
/// order, then the ones it gains are added by unit ID.
fn place_watches(
    profiles: &mut [Profile],
    owner_of: &HashMap<u32, Uuid>,
    data: &HashMap<u32, Watch>,
) {
    for profile in profiles {
        let id = profile.id;
        let mut seen = HashSet::new();
        profile
            .watches
            .retain(|w| owner_of.get(&w.unit_id) == Some(&id) && seen.insert(w.unit_id));
        let mut gained: Vec<u32> = owner_of
            .iter()
            .filter(|&(unit, owner)| *owner == id && !seen.contains(unit))
            .map(|(unit, _)| *unit)
            .collect();
        gained.sort_unstable();
        profile
            .watches
            .extend(gained.iter().filter_map(|unit| data.get(unit).cloned()));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn record(owner: Uuid, changed_at: i64) -> WatchOwner {
        WatchOwner {
            unit_id: 42,
            owner,
            changed_at,
        }
    }

    #[test]
    fn the_newest_owner_record_wins_from_either_side() {
        let (old, new) = (record(Uuid::new_v4(), 1), record(Uuid::new_v4(), 2));
        let (old, new) = (std::slice::from_ref(&old), std::slice::from_ref(&new));
        assert_eq!(merge_owners(old, new), new);
        assert_eq!(merge_owners(new, old), new);
    }

    #[test]
    fn equal_times_pick_the_same_owner_in_either_order() {
        let (x, y) = (record(Uuid::new_v4(), 5), record(Uuid::new_v4(), 5));
        let larger = if x.owner > y.owner { &x } else { &y };
        let (x, y) = (std::slice::from_ref(&x), std::slice::from_ref(&y));
        assert_eq!(merge_owners(x, y), std::slice::from_ref(larger));
        assert_eq!(merge_owners(y, x), std::slice::from_ref(larger));
    }

    #[test]
    fn only_watches_with_no_record_get_one_at_time_0() {
        let (kept, settled) = (Uuid::new_v4(), Uuid::new_v4());
        let recorded = record(kept, 9);
        let owner_of = HashMap::from([(42, kept), (7, settled)]);
        let expected = [
            WatchOwner {
                unit_id: 7,
                owner: settled,
                changed_at: 0,
            },
            recorded.clone(),
        ];
        assert_eq!(settle_unrecorded(vec![recorded], &owner_of), expected);
    }

    #[test]
    fn deleted_profiles_merge_by_id_with_the_first_time() {
        let id = Uuid::new_v4();
        let other = Uuid::new_v4();
        let a = [DeletedProfile { id, deleted_at: 9 }];
        let b = [
            DeletedProfile { id, deleted_at: 3 },
            DeletedProfile {
                id: other,
                deleted_at: 4,
            },
        ];
        let merged = merge_deleted(&a, &b);
        assert_eq!(merged.len(), 2);
        assert!(merged.windows(2).all(|w| w[0].id < w[1].id));
        let first = merged.iter().find(|d| d.id == id).unwrap();
        assert_eq!(first.deleted_at, 3);
        assert_eq!(merge_deleted(&b, &a), merged);
    }
}
