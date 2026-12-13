//! iCloud sync between two Macs: deletes, watch moves, the profile store lock and damaged
//! archive files (ADR-026).

use std::collections::HashSet;
use std::fs;
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

use tempfile::TempDir;

use super::*;
use crate::archive::{read_archived, sha256_hex, write_archive};
use crate::domain::AgentAccess;
use crate::logging::{LogLevel, read_logs};
use crate::profiles::{Profile, ProfileStore, Watch};

/// One Mac: its own data folder, its own iCloud Drive folder and its profile store.
struct Mac {
    _dir: TempDir,
    paths: VaultPaths,
    store: ProfileStore,
}

fn mac() -> Mac {
    let dir = TempDir::new().unwrap();
    let paths = VaultPaths::new(dir.path());
    fs::create_dir_all(paths.icloud_drive_dir()).unwrap();
    let store = ProfileStore::with_zone_source(paths.clone(), || "Europe/London".into());
    Mac {
        _dir: dir,
        paths,
        store,
    }
}

impl Mac {
    fn sync(&self) -> IcloudSyncOutcome {
        let outcome = sync_with_icloud(&self.store, |_| {}).unwrap();
        self.assert_one_owner_per_watch();
        outcome
    }

    /// Syncs and returns the profiles the sync removed from this Mac's list.
    fn sync_removed(&self) -> Vec<Uuid> {
        let mut removed = Vec::new();
        sync_with_icloud(&self.store, |id| removed.push(id)).unwrap();
        removed
    }

    fn ids(&self) -> Vec<Uuid> {
        self.store.list().unwrap().iter().map(|p| p.id).collect()
    }

    /// The profiles that list watch `unit`.
    fn owners_of(&self, unit: u32) -> Vec<Uuid> {
        self.store
            .list()
            .unwrap()
            .iter()
            .filter(|p| p.watches.iter().any(|w| w.unit_id == unit))
            .map(|p| p.id)
            .collect()
    }

    /// A watch belongs to at most one profile, here and in the iCloud copy.
    fn assert_one_owner_per_watch(&self) {
        let remote = store::load(&self.paths.icloud_vault_dir().join("profiles.json")).unwrap();
        for list in [self.store.list().unwrap(), remote] {
            let mut seen = HashSet::new();
            for watch in list.iter().flat_map(|p| &p.watches) {
                assert!(seen.insert(watch.unit_id), "a watch is in two profiles");
            }
        }
    }
}

/// Copies one Mac's iCloud Drive folder over the other's, as iCloud does between syncs.
fn icloud_to(from: &Mac, to: &Mac) {
    let dst = to.paths.icloud_drive_dir();
    fs::remove_dir_all(&dst).unwrap();
    super::copy_dir_all(&from.paths.icloud_drive_dir(), &dst).unwrap();
}

/// Deletes a profile the way the app does, with a mover that takes the folder away.
fn delete(m: &Mac, id: Uuid) {
    m.store
        .delete(id, |folder| Ok(fs::remove_dir_all(folder)?))
        .unwrap();
}

fn remote_archive_dir(m: &Mac, id: Uuid) -> PathBuf {
    m.paths
        .icloud_vault_dir()
        .join("profiles")
        .join(id.hyphenated().to_string())
        .join("archive")
}

#[test]
fn deleted_profile_leaves_the_other_mac_and_never_comes_back() {
    let (a, b) = (mac(), mac());
    let p = a.store.create("Runner", "blue").unwrap();
    let fit = b"fit-of-a-deleted-profile";
    let sha = sha256_hex(fit);
    write_archive(&a.paths.archive_dir(p.id), &sha, fit).unwrap();
    a.sync();
    icloud_to(&a, &b);
    b.sync();
    assert_eq!(b.ids(), vec![p.id]);

    delete(&a, p.id);
    a.sync();
    assert!(a.ids().is_empty(), "A pulled its deleted profile back");
    assert!(
        !a.paths.profile_dir(p.id).exists(),
        "A recreated its folder"
    );

    icloud_to(&a, &b);
    assert_eq!(b.sync_removed(), vec![p.id]);
    assert!(b.ids().is_empty(), "B kept a profile deleted on A");
    // The sync leaves B's folder to the app, which moves it to the Bin.
    assert!(b.paths.archive_dir(p.id).is_dir());
    assert!(b.sync_removed().is_empty(), "a removal is reported once");

    // Neither Mac brings it back on later syncs, in either order.
    icloud_to(&b, &a);
    a.sync();
    icloud_to(&a, &b);
    b.sync();
    assert!(a.ids().is_empty());
    assert!(b.ids().is_empty());
    // The iCloud archive files are never deleted automatically.
    assert_eq!(
        read_archived(&remote_archive_dir(&b, p.id), &sha).unwrap(),
        fit
    );
}

#[test]
fn a_new_profile_from_the_other_mac_is_still_pulled_after_a_delete() {
    let (a, b) = (mac(), mac());
    let old = a.store.create("Old", "blue").unwrap();
    a.sync();
    icloud_to(&a, &b);
    b.sync();

    delete(&a, old.id);
    a.sync();
    let new = b.store.create("New", "green").unwrap();
    b.store
        .set_agent_access(new.id, AgentAccess::Stats)
        .unwrap();
    icloud_to(&a, &b);
    let on_b = b.sync();
    assert_eq!(b.ids(), vec![new.id]);
    assert_eq!(on_b.profiles_pushed, 1);

    icloud_to(&b, &a);
    let on_a = a.sync();
    assert_eq!(a.ids(), vec![new.id]);
    assert_eq!(on_a.profiles_pulled, 1);
    assert_eq!(a.store.get(new.id).unwrap().agent_access, AgentAccess::Off);
}

/// Both Macs have profiles one and two with watch 42 in one. Mac A then moves it to two.
fn moved_watch_setup() -> (Mac, Mac, Uuid, Uuid) {
    let (a, b) = (mac(), mac());
    let one = a.store.create("One", "blue").unwrap();
    let two = a.store.create("Two", "green").unwrap();
    a.store.link_watch(one.id, 42, "fenix 5S").unwrap();
    a.sync();
    icloud_to(&a, &b);
    b.sync();
    assert_eq!(b.owners_of(42), vec![one.id]);
    a.store.move_watch(42, two.id, true).unwrap();
    (a, b, one.id, two.id)
}

#[test]
fn a_moved_watch_ends_in_one_profile_when_the_moving_mac_syncs_first() {
    let (a, b, _one, two) = moved_watch_setup();
    a.sync();
    icloud_to(&a, &b);
    b.sync();
    icloud_to(&b, &a);
    a.sync();
    assert_eq!(a.owners_of(42), vec![two]);
    assert_eq!(b.owners_of(42), vec![two]);
}

#[test]
fn a_moved_watch_ends_in_one_profile_when_the_other_mac_syncs_first() {
    let (a, b, _one, two) = moved_watch_setup();
    // B syncs first and writes its unchanged list to iCloud.
    b.sync();
    icloud_to(&b, &a);
    a.sync();
    assert_eq!(a.owners_of(42), vec![two]);
    icloud_to(&a, &b);
    b.sync();
    assert_eq!(b.owners_of(42), vec![two]);
}

#[test]
fn moves_of_one_watch_on_both_macs_agree_on_one_owner() {
    let (a, b, _one, two) = moved_watch_setup();
    let three = b.store.create("Three", "red").unwrap();
    b.store.move_watch(42, three.id, true).unwrap();
    // B's move is the later one.
    b.sync();
    icloud_to(&b, &a);
    a.sync();
    icloud_to(&a, &b);
    b.sync();
    assert_eq!(a.owners_of(42), vec![three.id]);
    assert_eq!(b.owners_of(42), vec![three.id]);
    assert_ne!(three.id, two);
}

#[test]
fn a_store_change_during_a_sync_is_not_lost() {
    let m = mac();
    let local = m.store.create("Local", "blue").unwrap();
    m.store
        .set_agent_access(local.id, AgentAccess::Stats)
        .unwrap();
    let remote = Profile {
        id: Uuid::new_v4(),
        ..m.store.get(local.id).unwrap()
    };
    store::save(
        &m.paths.icloud_vault_dir().join("profiles.json"),
        std::slice::from_ref(&remote),
    )
    .unwrap();

    let (started_tx, started_rx) = mpsc::channel();
    let (go_tx, go_rx) = mpsc::channel::<()>();
    let gui_store = &m.store;
    thread::scope(|scope| {
        // The GUI turns agent access off and is paused between its load and its save.
        let gui = scope.spawn(move || {
            gui_store
                .update(|profiles| {
                    started_tx.send(()).unwrap();
                    go_rx.recv().unwrap();
                    profiles[0].agent_access = AgentAccess::Off;
                    Ok(())
                })
                .unwrap();
        });
        started_rx.recv().unwrap();
        let sync = scope.spawn(|| sync_with_icloud(&m.store, |_| {}).unwrap());
        thread::sleep(Duration::from_millis(200));
        go_tx.send(()).unwrap();
        gui.join().unwrap();
        sync.join().unwrap();
    });

    assert_eq!(
        m.store.get(local.id).unwrap().agent_access,
        AgentAccess::Off
    );
    assert!(
        m.store.get(remote.id).is_ok(),
        "the pulled profile was lost"
    );
}

#[test]
fn a_damaged_archive_file_does_not_stop_other_files_or_profiles() {
    let (a, b) = (mac(), mac());
    let first = a.store.create("First", "blue").unwrap();
    let second = a.store.create("Second", "green").unwrap();
    let (good_one, good_two) = (b"good in first".as_slice(), b"good in second".as_slice());
    write_archive(
        &a.paths.archive_dir(first.id),
        &sha256_hex(good_one),
        good_one,
    )
    .unwrap();
    write_archive(
        &a.paths.archive_dir(second.id),
        &sha256_hex(good_two),
        good_two,
    )
    .unwrap();
    a.sync();
    let clean = read_logs(
        &a.paths.log_file(),
        Some(LogLevel::Warn),
        Some("icloud"),
        None,
    );
    assert!(
        clean.unwrap().entries.is_empty(),
        "a clean sync logs no warning"
    );
    // A file in the first profile's iCloud archive is damaged after the push, and a file
    // in B's own archive of the second profile is damaged too.
    let bad_sha = sha256_hex(b"expected bytes");
    let bucket = remote_archive_dir(&a, first.id).join(&bad_sha[..2]);
    fs::create_dir_all(&bucket).unwrap();
    fs::write(bucket.join(format!("{bad_sha}.fit")), b"tampered").unwrap();
    icloud_to(&a, &b);
    let local_bad = sha256_hex(b"other expected bytes");
    let local_bucket = b.paths.archive_dir(second.id).join(&local_bad[..2]);
    fs::create_dir_all(&local_bucket).unwrap();
    fs::write(local_bucket.join(format!("{local_bad}.fit")), b"tampered").unwrap();

    let outcome = sync_with_icloud(&b.store, |_| {}).unwrap();
    assert_eq!(outcome.archives_pulled, 2);
    let first_dir = b.paths.archive_dir(first.id);
    assert_eq!(
        read_archived(&first_dir, &sha256_hex(good_one)).unwrap(),
        good_one
    );
    let second_dir = b.paths.archive_dir(second.id);
    assert_eq!(
        read_archived(&second_dir, &sha256_hex(good_two)).unwrap(),
        good_two
    );
    assert!(!first_dir.join(&bad_sha[..2]).exists());
    let warns = read_logs(
        &b.paths.log_file(),
        Some(LogLevel::Warn),
        Some("icloud"),
        None,
    )
    .unwrap()
    .entries;
    assert_eq!(warns.len(), 1);
    assert!(
        warns[0]
            .fields
            .as_deref()
            .unwrap()
            .contains("\"damagedFiles\":2")
    );

    // Later runs keep working and still refuse the damaged file.
    let again = sync_with_icloud(&b.store, |_| {}).unwrap();
    assert_eq!(again.archives_pulled, 0);
    assert!(!first_dir.join(&bad_sha[..2]).exists());
    assert!(
        !remote_archive_dir(&b, second.id)
            .join(&local_bad[..2])
            .exists()
    );
}

#[test]
fn a_move_wins_over_a_record_from_a_mac_whose_clock_is_ahead() {
    let m = mac();
    let one = m.store.create("One", "blue").unwrap();
    let two = m.store.create("Two", "green").unwrap();
    m.store.link_watch(one.id, 42, "fenix 3 HR").unwrap();
    // The link came from a Mac whose clock is far ahead of this one.
    let ahead = i64::MAX / 2;
    m.store
        .update_file(|file| {
            file.watch_owners[0].changed_at = ahead;
            Ok(())
        })
        .unwrap();
    m.sync();
    m.store.move_watch(42, two.id, true).unwrap();
    m.sync();
    assert_eq!(m.owners_of(42), vec![two.id]);
}

#[test]
fn a_watch_with_no_record_keeps_its_owner_on_the_syncing_mac() {
    // Files from before ADR-026 have no owner records. This Mac lists watch 42 twice in
    // `one` (and nowhere else); iCloud lists it in `two`.
    let m = mac();
    let one = m.store.create("One", "blue").unwrap();
    let two = m.store.create("Two", "green").unwrap();
    let watch = Watch {
        unit_id: 42,
        model: "fenix 3 HR".into(),
        auto_backup: true,
    };
    m.sync();
    m.store
        .update(|profiles| {
            profiles[0].watches = vec![watch.clone(), watch.clone()];
            Ok(())
        })
        .unwrap();
    let remote_path = m.paths.icloud_vault_dir().join("profiles.json");
    let mut remote = store::load(&remote_path).unwrap();
    remote[1].watches = vec![watch.clone()];
    store::save(&remote_path, &remote).unwrap();

    m.sync();
    assert_eq!(m.store.get(one.id).unwrap().watches, vec![watch.clone()]);
    let remote = store::load(&remote_path).unwrap();
    assert_eq!(remote[0].id, one.id);
    assert_eq!(remote[0].watches, vec![watch]);
    assert!(remote[1].watches.is_empty());
    assert_ne!(one.id, two.id);
}

#[test]
fn a_stale_icloud_copy_does_not_bring_a_deleted_profile_back() {
    let (a, b) = (mac(), mac());
    let p = a.store.create("Runner", "blue").unwrap();
    a.sync();
    icloud_to(&a, &b);
    b.sync();
    let remote_path = b.paths.icloud_vault_dir().join("profiles.json");
    let stale = fs::read(&remote_path).unwrap();

    delete(&a, p.id);
    a.sync();
    icloud_to(&a, &b);
    b.sync();
    // iCloud later hands B the older copy, which still lists the profile.
    fs::write(&remote_path, stale).unwrap();
    b.sync();
    assert!(b.ids().is_empty(), "B pulled a deleted profile back");
    assert!(store::load(&remote_path).unwrap().is_empty());
}

#[test]
fn a_mac_keeps_the_owner_history_it_pulls() {
    let (a, b, _one, two) = moved_watch_setup();
    // A's clock is far ahead, so its move carries a time B's clock will not reach.
    a.store
        .update_file(|file| {
            file.watch_owners[0].changed_at = i64::MAX / 2;
            Ok(())
        })
        .unwrap();
    a.sync();
    icloud_to(&a, &b);
    b.sync();
    assert_eq!(b.owners_of(42), vec![two]);
    // B moves the watch on; its move must beat the record it pulled.
    let three = b.store.create("Three", "red").unwrap();
    b.store.move_watch(42, three.id, true).unwrap();
    b.sync();
    assert_eq!(b.owners_of(42), vec![three.id]);
}

#[test]
fn macs_that_disagree_about_a_watch_with_no_record_settle_on_one_owner() {
    // Files from before ADR-026: no owner records, and each Mac lists watch 42 in a
    // different profile.
    let (a, b) = (mac(), mac());
    let one = a.store.create("One", "blue").unwrap();
    let two = a.store.create("Two", "green").unwrap();
    a.sync();
    icloud_to(&a, &b);
    b.sync();
    let watch = Watch {
        unit_id: 42,
        model: "fenix 5S".into(),
        auto_backup: false,
    };
    for (m, index) in [(&a, 0), (&b, 1)] {
        m.store
            .update(|profiles| {
                profiles[index].watches = vec![watch.clone()];
                Ok(())
            })
            .unwrap();
    }
    assert_eq!(b.owners_of(42), vec![two.id]);

    // A syncs first, so its owner stands on both Macs from then on.
    a.sync();
    icloud_to(&a, &b);
    b.sync();
    icloud_to(&b, &a);
    a.sync();
    assert_eq!(a.owners_of(42), vec![one.id]);
    assert_eq!(b.owners_of(42), vec![one.id]);

    // A later move still wins over the settled owner.
    b.store.move_watch(42, two.id, true).unwrap();
    b.sync();
    icloud_to(&b, &a);
    a.sync();
    assert_eq!(a.owners_of(42), vec![two.id]);
    assert_eq!(b.owners_of(42), vec![two.id]);
}
