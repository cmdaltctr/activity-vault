//! Tests of [`ProfileStore`]: create, rename, access, delete, watches and isolation.

use std::fs;
use std::path::PathBuf;
use std::sync::Arc;

use tempfile::TempDir;

use super::*;

const ZONE: &str = "Asia/Kuala_Lumpur";
const FENIX_3: u32 = 3_000_000_001;
const FENIX_5S: u32 = 3_000_000_002;

fn test_store() -> (TempDir, ProfileStore) {
    let dir = tempfile::tempdir().unwrap();
    let store = ProfileStore::with_zone_source(VaultPaths::new(dir.path()), || ZONE.to_owned());
    (dir, store)
}

fn paths(dir: &TempDir) -> VaultPaths {
    VaultPaths::new(dir.path())
}

fn is_invalid<T: std::fmt::Debug>(result: Result<T>, text: &str) -> bool {
    matches!(result, Err(Error::InvalidInput(m)) if m.contains(text))
}

/// True when `result` is the typed "watch owned by another profile" error naming `owner`.
fn is_owned_by<T>(result: Result<T>, owner: Uuid) -> bool {
    matches!(&result, Err(e @ Error::WatchOwned { owner: o }) if *o == owner && e.kind() == "watch_owned")
}

fn is_not_found<T: std::fmt::Debug>(result: Result<T>) -> bool {
    matches!(result, Err(Error::NotFound(_)))
}

/// Names of the entries in the `profiles` folder (empty when it does not exist).
fn profile_folders(dir: &TempDir) -> Vec<String> {
    let Ok(entries) = fs::read_dir(paths(dir).profiles_dir()) else {
        return Vec::new();
    };
    let mut names: Vec<String> = entries
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
}

/// A fake Bin: moves the folder into `<tmp>/bin/<name>` instead of the real Bin.
fn fake_bin(dir: &TempDir) -> impl FnOnce(&Path) -> Result<()> {
    let bin = dir.path().join("bin");
    move |folder: &Path| {
        fs::create_dir_all(&bin)?;
        fs::rename(folder, bin.join(folder.file_name().unwrap()))?;
        Ok(())
    }
}

// ---- create ----

#[test]
fn create_trims_the_name_and_sets_the_defaults() {
    let (_dir, store) = test_store();
    let sam = store.create(" Sam ", "blue").unwrap();
    assert_eq!(sam.name, "Sam");
    assert_eq!(sam.colour, "blue");
    assert_eq!(sam.time_zone, ZONE);
    assert_eq!(sam.agent_access, AgentAccess::Off);
    assert!(sam.watches.is_empty());
    assert_eq!(store.list().unwrap(), vec![sam]);
}

#[test]
fn create_makes_a_uuid_folder_with_an_archive() {
    let (dir, store) = test_store();
    let alex = store.create("Alex", "blue").unwrap();
    let sam = store.create("Sam", "red").unwrap();
    assert_ne!(alex.id, sam.id);
    assert!(paths(&dir).archive_dir(alex.id).is_dir());
    assert!(paths(&dir).archive_dir(sam.id).is_dir());
    let mut expected = vec![alex.id.to_string(), sam.id.to_string()];
    expected.sort();
    assert_eq!(profile_folders(&dir), expected);
}

#[test]
fn new_store_uses_the_mac_time_zone() {
    let dir = tempfile::tempdir().unwrap();
    let store = ProfileStore::new(paths(&dir));
    assert_eq!(
        store.create("Alex", "blue").unwrap().time_zone,
        mac_time_zone()
    );
}

#[test]
fn create_refuses_a_used_name_ignoring_case() {
    let (dir, store) = test_store();
    store.create("Alex", "blue").unwrap();
    assert!(is_invalid(store.create("alex", "red"), "already used"));
    assert!(is_invalid(store.create(" ALEX ", "red"), "already used"));
    assert_eq!(store.list().unwrap().len(), 1);
    assert_eq!(profile_folders(&dir).len(), 1);
}

#[test]
fn create_refuses_a_bad_name_or_colour_and_makes_no_folder() {
    let (dir, store) = test_store();
    assert!(is_invalid(store.create("", "blue"), "Enter a name"));
    assert!(is_invalid(store.create("   ", "blue"), "Enter a name"));
    assert!(is_invalid(
        store.create(&"x".repeat(41), "blue"),
        "40 characters"
    ));
    assert!(is_invalid(store.create("Alex", "magenta"), "palette"));
    assert_eq!(store.list().unwrap(), Vec::new());
    assert_eq!(profile_folders(&dir), Vec::<String>::new());
}

#[test]
fn create_accepts_forty_characters() {
    let (_dir, store) = test_store();
    let name = "é".repeat(40);
    assert_eq!(store.create(&name, "blue").unwrap().name, name);
}

#[test]
fn damaged_profiles_json_is_never_replaced() {
    let (dir, store) = test_store();
    let file = paths(&dir).profiles_file();
    fs::create_dir_all(file.parent().unwrap()).unwrap();
    fs::write(&file, "{not json").unwrap();
    assert!(matches!(store.list(), Err(Error::Json(_))));
    assert!(matches!(store.create("Alex", "blue"), Err(Error::Json(_))));
    assert_eq!(fs::read_to_string(&file).unwrap(), "{not json");
    assert_eq!(profile_folders(&dir), Vec::<String>::new());
}

#[test]
fn failed_save_removes_the_new_folder() {
    let (dir, store) = test_store();
    let alex = store.create("Alex", "blue").unwrap();
    // A folder where the temporary file must go makes the save fail.
    fs::create_dir(paths(&dir).data_dir().join("profiles.json.tmp")).unwrap();
    assert!(matches!(store.create("Sam", "red"), Err(Error::Io(_))));
    assert_eq!(profile_folders(&dir), vec![alex.id.to_string()]);
    assert_eq!(store.list().unwrap(), vec![alex]);
}

#[test]
fn creates_from_many_threads_are_all_kept() {
    let (dir, store) = test_store();
    let store = Arc::new(store);
    let handles: Vec<_> = (0..8)
        .map(|i| {
            let store = Arc::clone(&store);
            std::thread::spawn(move || store.create(&format!("P{i}"), "blue").unwrap())
        })
        .collect();
    for handle in handles {
        handle.join().unwrap();
    }
    assert_eq!(store.list().unwrap().len(), 8);
    assert_eq!(profile_folders(&dir).len(), 8);
}

// ---- get, rename, access ----

#[test]
fn get_finds_a_profile_by_id() {
    let (_dir, store) = test_store();
    let alex = store.create("Alex", "blue").unwrap();
    store.create("Sam", "red").unwrap();
    assert_eq!(store.get(alex.id).unwrap(), alex);
    assert!(is_not_found(store.get(Uuid::new_v4())));
}

#[test]
fn rename_changes_name_and_colour_only() {
    let (dir, store) = test_store();
    let alex = store.create("Alex", "blue").unwrap();
    let alex = store.set_agent_access(alex.id, AgentAccess::Stats).unwrap();
    let alex = store.link_watch(alex.id, FENIX_3, "fenix 3 HR").unwrap();
    let marker = paths(&dir).archive_dir(alex.id).join("marker.fit");
    fs::write(&marker, "original").unwrap();

    let me = store.rename(alex.id, " Me ", "green").unwrap();
    assert_eq!(me.name, "Me");
    assert_eq!(me.colour, "green");
    assert_eq!(
        Profile {
            name: alex.name.clone(),
            colour: alex.colour.clone(),
            ..me.clone()
        },
        alex
    );
    assert_eq!(store.get(alex.id).unwrap(), me);
    assert_eq!(fs::read_to_string(&marker).unwrap(), "original");
}

#[test]
fn rename_to_its_own_name_in_another_case_is_allowed() {
    let (_dir, store) = test_store();
    let alex = store.create("Alex", "blue").unwrap();
    assert_eq!(store.rename(alex.id, "ALEX", "blue").unwrap().name, "ALEX");
}

#[test]
fn rename_to_a_used_name_is_refused() {
    let (_dir, store) = test_store();
    let me = store.create("Me", "blue").unwrap();
    store.create("Sam", "red").unwrap();
    assert!(is_invalid(
        store.rename(me.id, "sam", "blue"),
        "already used"
    ));
    assert_eq!(store.get(me.id).unwrap(), me);
}

#[test]
fn rename_checks_the_name_colour_and_id() {
    let (_dir, store) = test_store();
    let me = store.create("Me", "blue").unwrap();
    assert!(is_invalid(store.rename(me.id, " ", "blue"), "Enter a name"));
    assert!(is_invalid(store.rename(me.id, "You", "magenta"), "palette"));
    assert!(is_not_found(store.rename(Uuid::new_v4(), "You", "blue")));
    assert_eq!(store.get(me.id).unwrap(), me);
}

#[test]
fn set_agent_access_is_saved() {
    let (_dir, store) = test_store();
    let alex = store.create("Alex", "blue").unwrap();
    let changed = store
        .set_agent_access(alex.id, AgentAccess::StatsRoutes)
        .unwrap();
    assert_eq!(changed.agent_access, AgentAccess::StatsRoutes);
    assert_eq!(store.get(alex.id).unwrap(), changed);
    assert!(is_not_found(
        store.set_agent_access(Uuid::new_v4(), AgentAccess::Stats)
    ));
}

// ---- delete ----

#[test]
fn delete_moves_the_folder_then_removes_the_entry() {
    let (dir, store) = test_store();
    let test = store.create("Test", "blue").unwrap();
    let folder = paths(&dir).profile_dir(test.id);
    store.delete(test.id, fake_bin(&dir)).unwrap();
    assert!(!folder.exists());
    assert!(
        dir.path()
            .join("bin")
            .join(test.id.to_string())
            .join("archive")
            .is_dir()
    );
    assert_eq!(store.list().unwrap(), Vec::new());
}

#[test]
fn delete_passes_the_profile_folder_to_the_mover() {
    let (dir, store) = test_store();
    let test = store.create("Test", "blue").unwrap();
    let mut seen: Option<PathBuf> = None;
    store
        .delete(test.id, |folder| {
            seen = Some(folder.to_path_buf());
            fs::remove_dir_all(folder)?;
            Ok(())
        })
        .unwrap();
    assert_eq!(seen, Some(paths(&dir).profile_dir(test.id)));
}

#[test]
fn failed_move_keeps_the_entry_and_the_folder() {
    let (dir, store) = test_store();
    let test = store.create("Test", "blue").unwrap();
    let result = store.delete(test.id, |_| {
        Err(Error::Io(std::io::Error::other("refused")))
    });
    assert!(matches!(result, Err(Error::Io(_))));
    assert_eq!(store.list().unwrap(), vec![test.clone()]);
    assert!(paths(&dir).archive_dir(test.id).is_dir());
}

#[test]
fn delete_of_a_missing_folder_removes_only_the_entry() {
    let (dir, store) = test_store();
    let test = store.create("Test", "blue").unwrap();
    fs::remove_dir_all(paths(&dir).profile_dir(test.id)).unwrap();
    store
        .delete(test.id, |_| panic!("no folder, so nothing to move"))
        .unwrap();
    assert_eq!(store.list().unwrap(), Vec::new());
}

#[test]
fn delete_of_an_unknown_id_moves_nothing() {
    let (_dir, store) = test_store();
    store.create("Test", "blue").unwrap();
    let result = store.delete(Uuid::new_v4(), |_| panic!("must not move anything"));
    assert!(is_not_found(result));
    assert_eq!(store.list().unwrap().len(), 1);
}

#[test]
fn move_to_bin_reports_a_failure_without_the_path() {
    // A missing folder fails before anything reaches the real Bin.
    let dir = tempfile::tempdir().unwrap();
    let missing = dir.path().join("no-such-profile");
    let err = move_to_bin(&missing).unwrap_err();
    assert!(matches!(err, Error::Io(_)));
    assert!(err.to_string().contains("could not be moved to the Bin"));
    assert!(!err.to_string().contains("no-such-profile"));
}

// ---- isolation (AGENTS.md section 8) ----

#[test]
fn changes_to_profile_a_never_touch_profile_b() {
    let (dir, store) = test_store();
    let a = store.create("A", "blue").unwrap();
    let b = store.create("B", "red").unwrap();
    let b = store.link_watch(b.id, FENIX_5S, "fenix 5S").unwrap();
    let marker = paths(&dir).archive_dir(b.id).join("marker.fit");
    fs::write(&marker, "b data").unwrap();
    let b_folder_before = fs::read_dir(paths(&dir).profile_dir(b.id)).unwrap().count();

    store.rename(a.id, "A2", "green").unwrap();
    store
        .set_agent_access(a.id, AgentAccess::StatsRoutes)
        .unwrap();
    store.link_watch(a.id, FENIX_3, "fenix 3 HR").unwrap();
    assert_eq!(store.get(b.id).unwrap(), b);
    store.delete(a.id, fake_bin(&dir)).unwrap();

    assert_eq!(store.list().unwrap(), vec![b.clone()]);
    assert_eq!(fs::read_to_string(&marker).unwrap(), "b data");
    let b_folder_after = fs::read_dir(paths(&dir).profile_dir(b.id)).unwrap().count();
    assert_eq!(b_folder_after, b_folder_before);
    assert_eq!(profile_folders(&dir), vec![b.id.to_string()]);
}

// ---- watches (task 4.3) ----

#[test]
fn link_watch_records_unit_id_and_model() {
    let (_dir, store) = test_store();
    let a = store.create("A", "blue").unwrap();
    let a = store.link_watch(a.id, FENIX_3, "fenix 3 HR").unwrap();
    assert_eq!(
        a.watches,
        vec![Watch {
            unit_id: FENIX_3,
            model: "fenix 3 HR".into(),
            auto_backup: false,
        }]
    );
    assert_eq!(store.get(a.id).unwrap(), a);
    assert_eq!(store.owner_of(FENIX_3).unwrap(), Some(a.id));
    assert_eq!(store.owner_of(FENIX_5S).unwrap(), None);
}

#[test]
fn linking_the_same_watch_again_updates_the_model_only() {
    let (_dir, store) = test_store();
    let a = store.create("A", "blue").unwrap();
    store.link_watch(a.id, FENIX_5S, "fenix 5S").unwrap();
    store.link_watch(a.id, FENIX_3, "old name").unwrap();
    let a = store.link_watch(a.id, FENIX_3, "fenix 3 HR").unwrap();
    let models: Vec<_> = a
        .watches
        .iter()
        .map(|w| (w.unit_id, w.model.as_str()))
        .collect();
    assert_eq!(
        models,
        vec![(FENIX_5S, "fenix 5S"), (FENIX_3, "fenix 3 HR")]
    );
}

#[test]
fn link_watch_refuses_an_unknown_profile() {
    let (_dir, store) = test_store();
    assert!(is_not_found(store.link_watch(
        Uuid::new_v4(),
        FENIX_3,
        "fenix 3 HR"
    )));
    assert_eq!(store.owner_of(FENIX_3).unwrap(), None);
}

#[test]
fn link_watch_refuses_a_watch_owned_by_another_profile() {
    let (_dir, store) = test_store();
    let a = store.create("A", "blue").unwrap();
    let b = store.create("B", "red").unwrap();
    store.link_watch(a.id, FENIX_3, "fenix 3 HR").unwrap();
    assert!(is_owned_by(
        store.link_watch(b.id, FENIX_3, "fenix 3 HR"),
        a.id
    ));
    assert_eq!(store.owner_of(FENIX_3).unwrap(), Some(a.id));
    assert!(store.get(b.id).unwrap().watches.is_empty());
}

#[test]
fn move_watch_without_confirm_is_refused() {
    let (_dir, store) = test_store();
    let a = store.create("A", "blue").unwrap();
    let b = store.create("B", "red").unwrap();
    let a = store.link_watch(a.id, FENIX_3, "fenix 3 HR").unwrap();
    assert!(is_owned_by(store.move_watch(FENIX_3, b.id, false), a.id));
    assert_eq!(store.get(a.id).unwrap(), a);
    assert_eq!(store.get(b.id).unwrap(), b);
}

#[test]
fn move_watch_with_confirm_moves_it_to_one_profile() {
    let (_dir, store) = test_store();
    let a = store.create("A", "blue").unwrap();
    let b = store.create("B", "red").unwrap();
    store.link_watch(a.id, FENIX_5S, "fenix 5S").unwrap();
    store.link_watch(a.id, FENIX_3, "fenix 3 HR").unwrap();

    let b = store.move_watch(FENIX_3, b.id, true).unwrap();
    assert_eq!(
        b.watches,
        vec![Watch {
            unit_id: FENIX_3,
            model: "fenix 3 HR".into(),
            auto_backup: false,
        }]
    );
    assert_eq!(store.get(b.id).unwrap(), b);
    assert_eq!(store.owner_of(FENIX_3).unwrap(), Some(b.id));
    let a_watches: Vec<u32> = store
        .get(a.id)
        .unwrap()
        .watches
        .iter()
        .map(|w| w.unit_id)
        .collect();
    assert_eq!(a_watches, vec![FENIX_5S]);
}

#[test]
fn move_watch_to_its_owner_changes_nothing() {
    let (_dir, store) = test_store();
    let a = store.create("A", "blue").unwrap();
    let a = store.link_watch(a.id, FENIX_3, "fenix 3 HR").unwrap();
    assert_eq!(store.move_watch(FENIX_3, a.id, false).unwrap(), a);
    assert_eq!(store.list().unwrap(), vec![a]);
}

#[test]
fn move_watch_needs_an_owned_watch_and_a_known_profile() {
    let (_dir, store) = test_store();
    let a = store.create("A", "blue").unwrap();
    store.link_watch(a.id, FENIX_3, "fenix 3 HR").unwrap();
    assert!(is_not_found(store.move_watch(FENIX_5S, a.id, true)));
    assert!(is_not_found(store.move_watch(
        FENIX_3,
        Uuid::new_v4(),
        true
    )));
    assert_eq!(store.owner_of(FENIX_3).unwrap(), Some(a.id));
}

#[test]
fn auto_backup_defaults_to_false_and_toggles_per_watch() {
    let (_dir, store) = test_store();
    let a = store.create("A", "blue").unwrap();
    let a = store.link_watch(a.id, FENIX_3, "fenix 3 HR").unwrap();
    assert!(!a.watches[0].auto_backup);

    let a = store.set_watch_auto_backup(a.id, FENIX_3, true).unwrap();
    assert!(a.watches[0].auto_backup);
    assert!(store.get(a.id).unwrap().watches[0].auto_backup);

    assert!(is_not_found(
        store.set_watch_auto_backup(a.id, FENIX_5S, true)
    ));
    assert!(is_not_found(store.set_watch_auto_backup(
        Uuid::new_v4(),
        FENIX_3,
        true
    )));
}

#[path = "fitness_details_tests.rs"]
mod fitness_details_tests;
