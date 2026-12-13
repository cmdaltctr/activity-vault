//! The delete and watch owner history that iCloud sync reads (ADR-026).

use super::*;

fn history(store: &ProfileStore) -> ProfilesFile {
    store::load_file(&store.paths().profiles_file()).unwrap()
}

#[test]
fn a_delete_is_recorded_and_kept_by_later_changes() {
    let (dir, store) = test_store();
    let gone = store.create("Gone", "blue").unwrap();
    store.delete(gone.id, fake_bin(&dir)).unwrap();
    let recorded = history(&store).deleted_profiles;
    assert_eq!(recorded.len(), 1);
    assert_eq!(recorded[0].id, gone.id);
    assert!(recorded[0].deleted_at > 0);
    // Other writers keep the record.
    let kept = store.create("Kept", "green").unwrap();
    store.rename(kept.id, "Renamed", "red").unwrap();
    store.link_watch(kept.id, FENIX_3, "fenix 3 HR").unwrap();
    assert_eq!(history(&store).deleted_profiles, recorded);
}

#[test]
fn watch_links_and_moves_are_recorded_but_model_updates_are_not() {
    let (_dir, store) = test_store();
    let a = store.create("A", "blue").unwrap();
    let b = store.create("B", "green").unwrap();
    store.link_watch(a.id, FENIX_3, "fenix 3").unwrap();
    let linked = history(&store).watch_owners;
    assert_eq!(linked.len(), 1);
    assert_eq!((linked[0].unit_id, linked[0].owner), (FENIX_3, a.id));
    store.link_watch(a.id, FENIX_3, "fenix 3 HR").unwrap();
    store.set_watch_auto_backup(a.id, FENIX_3, true).unwrap();
    assert_eq!(history(&store).watch_owners, linked);
    store.move_watch(FENIX_3, b.id, true).unwrap();
    let moved = history(&store).watch_owners;
    assert_eq!((moved[0].unit_id, moved[0].owner), (FENIX_3, b.id));
    assert!(moved[0].changed_at > linked[0].changed_at);
    // A refused move and a move to the owner change nothing.
    store.link_watch(a.id, FENIX_5S, "fenix 5S").unwrap();
    assert!(store.move_watch(FENIX_3, a.id, false).is_err());
    store.move_watch(FENIX_3, b.id, true).unwrap();
    let units: Vec<u32> = history(&store)
        .watch_owners
        .iter()
        .map(|o| o.unit_id)
        .collect();
    assert_eq!(units, vec![FENIX_3, FENIX_5S]);
    assert_eq!(history(&store).watch_owners[0], moved[0]);
}
