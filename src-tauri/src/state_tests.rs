use std::cell::Cell;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};

use vault_core::queries::{ActivityFilter, list_activities};

use super::*;

/// A temporary home folder, removed when the test ends (also when it fails).
struct TempHome(PathBuf);

impl TempHome {
    fn new() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "activity-vault-state-test-{}-{n}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    fn state(&self) -> AppState {
        let paths = VaultPaths::new(&self.0);
        let store = ProfileStore::with_zone_source(paths.clone(), || "UTC".into());
        AppState::with_store(paths, store)
    }

    fn paths(&self) -> VaultPaths {
        VaultPaths::new(&self.0)
    }

    /// A fake Bin: moves the folder into `<home>/bin/` so the real Bin stays empty.
    fn fake_bin(&self, folder: &Path) -> vault_core::Result<()> {
        let bin = self.0.join("bin");
        fs::create_dir_all(&bin)?;
        let name = folder.file_name().unwrap_or_default();
        fs::rename(folder, bin.join(name))?;
        Ok(())
    }
}

impl Drop for TempHome {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// The database file the open connection uses.
fn open_db_path(state: &AppState) -> Result<PathBuf, CommandError> {
    state.with_open(|conn| Ok(PathBuf::from(conn.path().unwrap_or_default())))
}

fn is_no_open_profile(result: Result<impl std::fmt::Debug, CommandError>) -> bool {
    matches!(result, Err(e) if e.kind() == "invalid_input" && e.message() == "Open a profile first.")
}

#[test]
fn a_query_without_an_open_profile_asks_to_open_one() {
    let home = TempHome::new();
    let state = home.state();
    assert!(is_no_open_profile(state.with_open(|_| Ok(()))));
}

#[test]
fn open_profile_returns_it_and_queries_run_on_its_database() {
    let home = TempHome::new();
    let state = home.state();
    let alex = state.store.create("Alex", "blue").unwrap();
    let opened = state.open_profile(alex.id).unwrap();
    assert_eq!(opened, alex);
    let rows = state
        .with_open(|conn| list_activities(conn, &ActivityFilter::default()))
        .unwrap();
    assert!(rows.is_empty());
    assert!(home.paths().database(alex.id).is_file());
    assert!(
        open_db_path(&state)
            .unwrap()
            .ends_with(format!("{}/activities.db", alex.id))
    );
}

#[test]
fn opening_another_profile_switches_the_connection() {
    let home = TempHome::new();
    let state = home.state();
    let alex = state.store.create("Alex", "blue").unwrap();
    let sam = state.store.create("Sam", "green").unwrap();
    state.open_profile(alex.id).unwrap();
    state.open_profile(sam.id).unwrap();
    assert!(
        open_db_path(&state)
            .unwrap()
            .ends_with(format!("{}/activities.db", sam.id))
    );
}

#[test]
fn a_failed_open_leaves_no_profile_open() {
    let home = TempHome::new();
    let state = home.state();
    let alex = state.store.create("Alex", "blue").unwrap();
    state.open_profile(alex.id).unwrap();
    let missing = state.open_profile(Uuid::new_v4());
    assert!(matches!(missing, Err(ref e) if e.kind() == "not_found"));
    assert!(is_no_open_profile(state.with_open(|_| Ok(()))));
}

#[test]
fn a_database_from_another_version_returns_schema_mismatch() {
    let home = TempHome::new();
    let state = home.state();
    let alex = state.store.create("Alex", "blue").unwrap();
    let conn = Connection::open(home.paths().database(alex.id)).unwrap();
    conn.execute_batch("CREATE TABLE old (x); PRAGMA user_version = 99;")
        .unwrap();
    drop(conn);
    let result = state.open_profile(alex.id);
    assert!(matches!(result, Err(ref e) if e.kind() == "schema_mismatch"));
    assert!(is_no_open_profile(state.with_open(|_| Ok(()))));
}

#[test]
fn close_profile_ends_queries_and_is_harmless_when_none_is_open() {
    let home = TempHome::new();
    let state = home.state();
    state.close_profile().unwrap();
    let alex = state.store.create("Alex", "blue").unwrap();
    state.open_profile(alex.id).unwrap();
    state.close_profile().unwrap();
    assert!(is_no_open_profile(state.with_open(|_| Ok(()))));
}

#[test]
fn deleting_the_open_profile_closes_its_database_before_the_move() {
    let home = TempHome::new();
    let state = home.state();
    let alex = state.store.create("Alex", "blue").unwrap();
    state.open_profile(alex.id).unwrap();
    // A read in WAL mode makes SQLite create the -wal file; it removes it again when the
    // last connection closes.
    state
        .with_open(|conn| list_activities(conn, &ActivityFilter::default()))
        .unwrap();
    let wal = home.paths().profile_dir(alex.id).join("activities.db-wal");
    assert!(wal.is_file(), "an open WAL database has a -wal file");
    let closed_at_move = Cell::new(false);
    state
        .delete_profile(alex.id, |folder| {
            closed_at_move.set(!folder.join("activities.db-wal").exists());
            home.fake_bin(folder)
        })
        .unwrap();
    assert!(
        closed_at_move.get(),
        "the connection was still open at the move"
    );
    assert!(state.store.list().unwrap().is_empty());
    assert!(home.0.join("bin").join(alex.id.to_string()).is_dir());
    assert!(is_no_open_profile(state.with_open(|_| Ok(()))));
}

#[test]
fn deleting_another_profile_keeps_the_open_one() {
    let home = TempHome::new();
    let state = home.state();
    let alex = state.store.create("Alex", "blue").unwrap();
    let sam = state.store.create("Sam", "green").unwrap();
    state.open_profile(alex.id).unwrap();
    state
        .delete_profile(sam.id, |folder| home.fake_bin(folder))
        .unwrap();
    assert!(
        open_db_path(&state)
            .unwrap()
            .ends_with(format!("{}/activities.db", alex.id))
    );
    assert_eq!(state.store.list().unwrap(), vec![alex]);
}

#[test]
fn a_poisoned_lock_is_an_internal_error_not_a_panic() {
    let home = TempHome::new();
    let state = home.state();
    let alex = state.store.create("Alex", "blue").unwrap();
    std::thread::scope(|scope| {
        let poisoner = scope.spawn(|| {
            let _guard = state.sessions.lock().unwrap();
            panic!("poison the lock");
        });
        assert!(poisoner.join().is_err());
    });
    let internal = |r: Result<(), CommandError>| matches!(r, Err(e) if e.kind() == "internal");
    assert!(internal(state.with_open(|_| Ok(()))));
    assert!(internal(state.open_profile(alex.id).map(|_| ())));
    assert!(internal(state.close_profile()));
    assert!(internal(
        state.delete_profile(alex.id, |f| home.fake_bin(f))
    ));
}

/// A profile with one archived file and a database. Returns its ID.
fn profile_with_archived_file(home: &TempHome, state: &AppState) -> Uuid {
    let id = state.store.create("Alex", "blue").unwrap().id;
    drop(open_app(&home.paths().database(id)).unwrap());
    let bytes = b"synthetic archived file";
    let sha = vault_core::archive::sha256_hex(bytes);
    vault_core::archive::write_archive(&home.paths().archive_dir(id), &sha, bytes).unwrap();
    id
}

const NOT_EVERY_FILE: &str = "The rebuild did not read every file";

#[test]
fn a_failed_commit_reopens_the_old_database_when_the_profile_was_open() {
    let home = TempHome::new();
    let state = home.state();
    let id = profile_with_archived_file(&home, &state);
    state.open_profile(id).unwrap();
    let start = state.begin_rebuild(id).unwrap();
    assert!(is_no_open_profile(state.with_open(|_| Ok(()))));

    // The file was never handled, so the swap is refused and the old database stays.
    let error = state.commit_rebuild(&start.session_id).unwrap_err();
    assert_eq!(error.kind(), "invalid_input");
    assert!(error.message().starts_with(NOT_EVERY_FILE), "{error:?}");
    let open = fs::canonicalize(open_db_path(&state).unwrap()).unwrap();
    assert_eq!(open, fs::canonicalize(home.paths().database(id)).unwrap());
}

#[test]
fn a_failed_commit_that_cannot_reopen_says_the_profile_is_closed() {
    let home = TempHome::new();
    let state = home.state();
    let id = profile_with_archived_file(&home, &state);
    state.open_profile(id).unwrap();
    let start = state.begin_rebuild(id).unwrap();
    // The old database can no longer be opened (synthetic junk, not a real fault).
    let live = home.paths().database(id);
    fs::write(&live, b"not a database").unwrap();
    for suffix in ["-wal", "-shm"] {
        let _ = fs::remove_file(format!("{}{suffix}", live.display()));
    }

    let error = state.commit_rebuild(&start.session_id).unwrap_err();
    assert_eq!(error.kind(), "profile_closed");
    assert!(error.message().starts_with(NOT_EVERY_FILE), "{error:?}");
    assert!(error.message().contains("profile list"), "{error:?}");
    assert!(is_no_open_profile(state.with_open(|_| Ok(()))));
}

#[test]
fn a_failed_commit_of_a_closed_profile_leaves_it_closed() {
    let home = TempHome::new();
    let state = home.state();
    let id = profile_with_archived_file(&home, &state);
    let start = state.begin_rebuild(id).unwrap();
    let error = state.commit_rebuild(&start.session_id).unwrap_err();
    assert_eq!(error.kind(), "invalid_input");
    assert!(is_no_open_profile(state.with_open(|_| Ok(()))));
}
