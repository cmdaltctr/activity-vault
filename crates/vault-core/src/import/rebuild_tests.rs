use std::collections::HashMap;
use std::path::{Path, PathBuf};

use rusqlite::Connection;
use rusqlite::types::Value;
use tempfile::TempDir;

use super::*;
use crate::archive::{archive_path, seen_status, sha256_hex, write_archive};
use crate::import::save::{SourceFile, record_skipped, save_activity};
use crate::import::test_support::{indoor_yoga, outdoor_run};
use crate::{Error, db};

const T0: i64 = 1_700_000_000;

/// A temporary home folder with one profile folder in it, but no database yet.
pub(super) struct Vault {
    _home: TempDir,
    pub(super) paths: VaultPaths,
    pub(super) id: Uuid,
}

pub(super) fn vault() -> Vault {
    let home = tempfile::tempdir().unwrap();
    let paths = VaultPaths::new(home.path());
    let id = Uuid::new_v4();
    std::fs::create_dir_all(paths.profile_dir(id)).unwrap();
    Vault {
        _home: home,
        paths,
        id,
    }
}

impl Vault {
    pub(super) fn live(&self) -> PathBuf {
        self.paths.database(self.id)
    }

    pub(super) fn archive_dir(&self) -> PathBuf {
        self.paths.archive_dir(self.id)
    }

    pub(super) fn open_live(&self) -> Connection {
        db::open_app(&self.live()).unwrap()
    }

    /// Imports each file into the live database, as the import runner would. Returns the
    /// live connection, still open, and the legs of each file by hash.
    pub(super) fn import(
        &self,
        files: &[(&[u8], Vec<ParsedActivity>)],
    ) -> (Connection, HashMap<String, Vec<ParsedActivity>>) {
        let mut conn = self.open_live();
        let mut parsed_by_sha = HashMap::new();
        for (bytes, parsed) in files {
            let sha = sha256_hex(bytes);
            let source = SourceFile {
                sha256: &sha,
                source_name: "A1B2C3.FIT",
                bytes,
            };
            save_activity(&mut conn, &self.archive_dir(), &source, parsed).unwrap();
            parsed_by_sha.insert(sha, parsed.clone());
        }
        (conn, parsed_by_sha)
    }
}

fn side(db: &Path, suffix: &str) -> PathBuf {
    let mut text = db.as_os_str().to_owned();
    text.push(suffix);
    PathBuf::from(text)
}

pub(super) fn staging(v: &Vault) -> PathBuf {
    v.paths.profile_dir(v.id).join("activities.rebuild.db")
}

pub(super) fn no_db_files(db: &Path) -> bool {
    ["", "-wal", "-shm", "-journal"]
        .iter()
        .all(|suffix| !side(db, suffix).exists())
}

pub(super) fn count(conn: &Connection, table: &str) -> i64 {
    conn.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
        .unwrap()
}

/// Every row of the query, as values, with the column at `skip` left out (a row ID).
fn rows(conn: &Connection, sql: &str, skip: usize) -> Vec<Vec<Value>> {
    let mut stmt = conn.prepare(sql).unwrap();
    let width = stmt.column_count();
    let mut out: Vec<Vec<Value>> = stmt
        .query_map([], |row| {
            (0..width)
                .filter(|i| *i != skip)
                .map(|i| row.get::<_, Value>(i))
                .collect()
        })
        .unwrap()
        .map(Result::unwrap)
        .collect();
    out.sort_by(|a, b| format!("{a:?}").cmp(&format!("{b:?}")));
    out
}

/// The stored activities, laps and streams, without the row IDs that may differ.
pub(super) fn stored(conn: &Connection) -> [Vec<Vec<Value>>; 3] {
    [
        rows(conn, "SELECT * FROM activities", 0),
        rows(
            conn,
            "SELECT a.file_sha256, l.* FROM laps l JOIN activities a ON a.id = l.activity_id",
            1,
        ),
        rows(
            conn,
            "SELECT a.file_sha256, s.* FROM streams s JOIN activities a ON a.id = s.activity_id",
            1,
        ),
    ]
}

pub(super) fn files(conn: &Connection) -> Vec<(String, String)> {
    let mut stmt = conn
        .prepare("SELECT sha256, status FROM files ORDER BY sha256")
        .unwrap();
    stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

/// Runs the rebuild over every archived file, decoding each from `parsed_by_sha`.
pub(super) fn rebuild_all(
    session: &mut RebuildSession,
    parsed_by_sha: &HashMap<String, Vec<ParsedActivity>>,
) {
    for sha in session.hashes().to_vec() {
        insert_rebuilt(session, &sha, &parsed_by_sha[&sha]).unwrap();
    }
}

pub(super) fn three_activities() -> Vec<(&'static [u8], Vec<ParsedActivity>)> {
    vec![
        (b"run one".as_slice(), vec![outdoor_run(3_900_000_001, T0)]),
        (
            b"yoga one".as_slice(),
            vec![indoor_yoga(3_900_000_001, T0 + 4000)],
        ),
        (b"run two".as_slice(), vec![outdoor_run(3_900_000_002, T0)]),
    ]
}

#[test]
fn a_rebuild_stores_the_same_activities_as_the_import() {
    let v = vault();
    let mut imported = three_activities();
    // A duplicate activity and a non-activity file: recorded, never archived.
    imported.push((
        b"run one copy".as_slice(),
        vec![outdoor_run(3_900_000_001, T0)],
    ));
    let (live, parsed_by_sha) = v.import(&imported);
    record_skipped(
        &live,
        &sha256_hex(b"settings"),
        "S.FIT",
        8,
        FileStatus::NotActivity,
    )
    .unwrap();
    let before = stored(&live);
    drop(live);

    let mut session = begin_rebuild(&v.paths, v.id).unwrap();
    assert_eq!(session.hashes().len(), 3);
    rebuild_all(&mut session, &parsed_by_sha);
    let counts = commit_rebuild(session).unwrap();

    assert_eq!(
        counts,
        RebuildCounts {
            files_read: 3,
            activity_files_stored: 3,
            activities_stored: 3,
            ..RebuildCounts::default()
        }
    );
    let after = v.open_live();
    assert_eq!(stored(&after), before);
    assert_eq!(count(&after, "activities"), 3);
    // Only archived files come back; the skipped hashes are recorded again on the next scan.
    let mut expected: Vec<_> = three_activities()
        .iter()
        .map(|(bytes, _)| (sha256_hex(bytes), "imported".to_owned()))
        .collect();
    expected.sort();
    assert_eq!(files(&after), expected);
}

#[test]
fn the_hash_list_holds_only_archived_files_sorted() {
    let v = vault();
    let (_live, _) = v.import(&three_activities());
    let dir = v.archive_dir();
    let sha = sha256_hex(b"run one");
    // A half-written copy, a file in the wrong folder and a stray file are not archived files.
    std::fs::write(dir.join(&sha[..2]).join(format!("{sha}.fit.tmp")), b"x").unwrap();
    let other = sha256_hex(b"misplaced");
    let wrong = if other.starts_with("00") { "01" } else { "00" };
    std::fs::create_dir_all(dir.join(wrong)).unwrap();
    std::fs::write(dir.join(wrong).join(format!("{other}.fit")), b"misplaced").unwrap();
    std::fs::write(dir.join("notes.txt"), b"x").unwrap();

    let session = begin_rebuild(&v.paths, v.id).unwrap();
    let mut expected: Vec<_> = three_activities()
        .iter()
        .map(|(bytes, _)| sha256_hex(bytes))
        .collect();
    expected.sort();
    assert_eq!(session.hashes(), expected.as_slice());
    abort_rebuild(session).unwrap();
}

#[test]
fn a_profile_with_no_archive_rebuilds_to_an_empty_database() {
    let v = vault();
    let session = begin_rebuild(&v.paths, v.id).unwrap();
    assert!(session.hashes().is_empty());
    assert_eq!(commit_rebuild(session).unwrap(), RebuildCounts::default());
    assert_eq!(count(&v.open_live(), "activities"), 0);
}

#[test]
fn a_missing_profile_is_refused() {
    let v = vault();
    let err = begin_rebuild(&v.paths, Uuid::new_v4()).err().unwrap();
    assert!(matches!(err, Error::NotFound(_)), "{err:?}");
}

#[test]
fn a_duplicate_activity_in_the_archive_is_skipped_and_recorded() {
    let v = vault();
    // Two archived files with the same (device_serial, time_created), for example one
    // whose import failed after its archive copy was written (design D2).
    write_archive(&v.archive_dir(), &sha256_hex(b"first"), b"first").unwrap();
    write_archive(&v.archive_dir(), &sha256_hex(b"second"), b"second").unwrap();
    let mut session = begin_rebuild(&v.paths, v.id).unwrap();
    let [a, b] = [session.hashes()[0].clone(), session.hashes()[1].clone()];

    let first = insert_rebuilt(&mut session, &a, &[outdoor_run(7, T0)]).unwrap();
    let second = insert_rebuilt(&mut session, &b, &[outdoor_run(7, T0)]).unwrap();

    assert_eq!(first, SaveOutcome::Imported);
    assert_eq!(second, SaveOutcome::DuplicateActivity);
    assert_eq!(
        seen_status(&session.conn, &b).unwrap(),
        Some(FileStatus::DuplicateActivity)
    );
    assert_eq!(count(&session.conn, "activities"), 1);
    let counts = commit_rebuild(session).unwrap();
    assert_eq!(
        counts,
        RebuildCounts {
            files_read: 2,
            activity_files_stored: 1,
            activities_stored: 1,
            duplicates_skipped: 1,
            ..RebuildCounts::default()
        }
    );
}

#[test]
fn damaged_and_non_activity_files_are_recorded_and_counted() {
    let v = vault();
    let dir = v.archive_dir();
    for bytes in [b"good".as_slice(), b"broken", b"settings"] {
        write_archive(&dir, &sha256_hex(bytes), bytes).unwrap();
    }
    let mut session = begin_rebuild(&v.paths, v.id).unwrap();
    insert_rebuilt(&mut session, &sha256_hex(b"good"), &[indoor_yoga(1, T0)]).unwrap();
    record_rebuilt_skipped(&mut session, &sha256_hex(b"broken"), FileStatus::Damaged).unwrap();
    record_rebuilt_skipped(
        &mut session,
        &sha256_hex(b"settings"),
        FileStatus::NotActivity,
    )
    .unwrap();
    assert_eq!(
        session.counts(),
        RebuildCounts {
            files_read: 3,
            activity_files_stored: 1,
            activities_stored: 1,
            damaged: 1,
            not_activity: 1,
            ..RebuildCounts::default()
        }
    );
    let size: i64 = session
        .conn
        .query_row(
            "SELECT size FROM files WHERE sha256 = ?1",
            [sha256_hex(b"broken")],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(size, 6);
    commit_rebuild(session).unwrap();
    let live = v.open_live();
    assert_eq!(
        seen_status(&live, &sha256_hex(b"broken")).unwrap(),
        Some(FileStatus::Damaged)
    );
    assert_eq!(
        seen_status(&live, &sha256_hex(b"settings")).unwrap(),
        Some(FileStatus::NotActivity)
    );
}

#[test]
fn only_damaged_or_not_activity_can_be_recorded_as_skipped() {
    let v = vault();
    write_archive(&v.archive_dir(), &sha256_hex(b"a"), b"a").unwrap();
    let mut session = begin_rebuild(&v.paths, v.id).unwrap();
    let sha = sha256_hex(b"a");
    for status in [FileStatus::Imported, FileStatus::DuplicateActivity] {
        let err = record_rebuilt_skipped(&mut session, &sha, status).unwrap_err();
        assert!(matches!(err, Error::InvalidInput(_)), "{err:?}");
    }
    assert_eq!(session.counts(), RebuildCounts::default());
    assert_eq!(count(&session.conn, "files"), 0);
    abort_rebuild(session).unwrap();
}

#[test]
fn a_file_not_in_the_archive_or_added_twice_is_refused() {
    let v = vault();
    write_archive(&v.archive_dir(), &sha256_hex(b"a"), b"a").unwrap();
    let mut session = begin_rebuild(&v.paths, v.id).unwrap();
    let sha = sha256_hex(b"a");
    let stranger = sha256_hex(b"not archived");

    let err = insert_rebuilt(&mut session, &stranger, &[outdoor_run(1, T0)]).unwrap_err();
    assert!(matches!(err, Error::InvalidInput(_)), "{err:?}");
    let err = record_rebuilt_skipped(&mut session, &stranger, FileStatus::Damaged).unwrap_err();
    assert!(matches!(err, Error::InvalidInput(_)), "{err:?}");

    insert_rebuilt(&mut session, &sha, &[outdoor_run(1, T0)]).unwrap();
    let err = insert_rebuilt(&mut session, &sha, &[outdoor_run(1, T0 + 1)]).unwrap_err();
    assert!(matches!(err, Error::InvalidInput(_)), "{err:?}");
    let err = record_rebuilt_skipped(&mut session, &sha, FileStatus::Damaged).unwrap_err();
    assert!(matches!(err, Error::InvalidInput(_)), "{err:?}");

    assert_eq!(session.counts().files_read, 1);
    assert_eq!(count(&session.conn, "activities"), 1);
    abort_rebuild(session).unwrap();
}

#[test]
fn read_file_returns_verified_bytes_of_archived_files_only() {
    let v = vault();
    write_archive(&v.archive_dir(), &sha256_hex(b"a"), b"a").unwrap();
    let session = begin_rebuild(&v.paths, v.id).unwrap();
    assert_eq!(session.read_file(&sha256_hex(b"a")).unwrap(), b"a");
    let err = session.read_file(&sha256_hex(b"b")).unwrap_err();
    assert!(matches!(err, Error::InvalidInput(_)), "{err:?}");
    abort_rebuild(session).unwrap();
}

#[test]
fn abort_keeps_the_old_database_byte_identical_and_usable() {
    let v = vault();
    let (live, parsed_by_sha) = v.import(&three_activities());
    drop(live);
    let old_bytes = std::fs::read(v.live()).unwrap();

    let mut session = begin_rebuild(&v.paths, v.id).unwrap();
    rebuild_all(&mut session, &parsed_by_sha);
    assert!(staging(&v).is_file());
    abort_rebuild(session).unwrap();

    assert!(no_db_files(&staging(&v)));
    assert_eq!(std::fs::read(v.live()).unwrap(), old_bytes);
    assert_eq!(count(&v.open_live(), "activities"), 3);
}

#[test]
fn commit_leaves_no_wal_or_shm_and_removes_old_side_files() {
    let v = vault();
    let (live, parsed_by_sha) = v.import(&three_activities());
    drop(live);
    // Leftovers from the old database: SQLite must never pair them with the new one.
    std::fs::write(side(&v.live(), "-wal"), b"old wal").unwrap();
    std::fs::write(side(&v.live(), "-shm"), b"old shm").unwrap();

    let mut session = begin_rebuild(&v.paths, v.id).unwrap();
    rebuild_all(&mut session, &parsed_by_sha);
    commit_rebuild(session).unwrap();

    assert!(no_db_files(&staging(&v)));
    assert!(!side(&v.live(), "-wal").exists());
    assert!(!side(&v.live(), "-shm").exists());
    // Header bytes 18 and 19 are 1 in rollback-journal mode and 2 in WAL mode. Out of WAL
    // mode, SQLite never reads a `-wal` file next to the new database.
    let header = std::fs::read(v.live()).unwrap();
    assert_eq!(header[18..20], [1, 1]);
    assert_eq!(count(&v.open_live(), "activities"), 3);
}

/// Runs `f` with the folder's permissions set to `mode`, then restores them.
fn with_mode<T>(folder: &Path, mode: u32, f: impl FnOnce() -> T) -> T {
    use std::os::unix::fs::PermissionsExt;
    let old = std::fs::metadata(folder).unwrap().permissions();
    std::fs::set_permissions(folder, std::fs::Permissions::from_mode(mode)).unwrap();
    let out = f();
    std::fs::set_permissions(folder, old).unwrap();
    out
}

#[test]
fn an_unreadable_archive_is_an_error_not_an_empty_rebuild() {
    let v = vault();
    let (live, _) = v.import(&three_activities());
    drop(live);
    let result = with_mode(&v.archive_dir(), 0o000, || begin_rebuild(&v.paths, v.id));
    let err = result.err().unwrap();
    assert!(matches!(err, Error::Io(_)), "{err:?}");
}

#[test]
fn abort_reports_a_file_it_could_not_delete() {
    let v = vault();
    let session = begin_rebuild(&v.paths, v.id).unwrap();
    let folder = v.paths.profile_dir(v.id);
    let result = with_mode(&folder, 0o555, || abort_rebuild(session));
    let err = result.unwrap_err();
    assert!(matches!(err, Error::Io(_)), "{err:?}");
}

#[test]
fn the_new_database_replaces_the_old_one() {
    let v = vault();
    let (live, parsed_by_sha) = v.import(&three_activities());
    // A change made only in the old database does not survive: rows come from the archive.
    live.execute(
        "UPDATE activities SET sport = 'changed' WHERE device_serial = 3900000002",
        [],
    )
    .unwrap();
    drop(live);

    let mut session = begin_rebuild(&v.paths, v.id).unwrap();
    rebuild_all(&mut session, &parsed_by_sha);
    commit_rebuild(session).unwrap();

    let sports: i64 = v
        .open_live()
        .query_row(
            "SELECT count(*) FROM activities WHERE sport = 'changed'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(sports, 0);
}

#[test]
fn a_failed_insert_stores_nothing_and_abort_keeps_the_old_database() {
    let v = vault();
    let (live, parsed_by_sha) = v.import(&three_activities());
    drop(live);
    let old_bytes = std::fs::read(v.live()).unwrap();

    let mut session = begin_rebuild(&v.paths, v.id).unwrap();
    let hashes = session.hashes().to_vec();
    insert_rebuilt(&mut session, &hashes[0], &parsed_by_sha[&hashes[0]]).unwrap();
    let mut bad = parsed_by_sha[&hashes[1]].clone();
    bad[0].sport = String::new(); // breaks CHECK (sport <> '')
    let err = insert_rebuilt(&mut session, &hashes[1], &bad).unwrap_err();
    assert!(matches!(err, Error::Sqlite(_)), "{err:?}");

    // The failed file left no row, so the counts and tables show only the first file.
    assert_eq!(seen_status(&session.conn, &hashes[1]).unwrap(), None);
    assert_eq!(count(&session.conn, "devices"), 1);
    assert_eq!(session.counts().files_read, 1);
    abort_rebuild(session).unwrap();

    assert!(no_db_files(&staging(&v)));
    assert_eq!(std::fs::read(v.live()).unwrap(), old_bytes);
    assert_eq!(count(&v.open_live(), "activities"), 3);
}

#[test]
fn a_failed_commit_keeps_the_old_database_and_leaves_no_partial_one() {
    let v = vault();
    write_archive(&v.archive_dir(), &sha256_hex(b"a"), b"a").unwrap();
    // A live path that cannot be replaced: a folder that is not empty.
    std::fs::create_dir_all(v.live().join("inside")).unwrap();

    let mut session = begin_rebuild(&v.paths, v.id).unwrap();
    insert_rebuilt(&mut session, &sha256_hex(b"a"), &[outdoor_run(1, T0)]).unwrap();
    assert!(commit_rebuild(session).is_err());

    assert!(no_db_files(&staging(&v)));
    assert!(v.live().join("inside").is_dir());
}

#[test]
fn a_stale_rebuild_file_is_replaced() {
    let v = vault();
    write_archive(&v.archive_dir(), &sha256_hex(b"a"), b"a").unwrap();
    // A rebuild that crashed: junk in the staging file and its side files.
    std::fs::write(staging(&v), b"not a database").unwrap();
    std::fs::write(side(&staging(&v), "-wal"), b"junk").unwrap();
    std::fs::write(side(&staging(&v), "-journal"), b"junk").unwrap();

    let mut session = begin_rebuild(&v.paths, v.id).unwrap();
    assert_eq!(count(&session.conn, "files"), 0);
    insert_rebuilt(&mut session, &sha256_hex(b"a"), &[outdoor_run(1, T0)]).unwrap();
    commit_rebuild(session).unwrap();
    assert_eq!(count(&v.open_live(), "activities"), 1);
}

#[test]
fn the_live_database_is_never_written_during_the_rebuild() {
    let v = vault();
    let (live, parsed_by_sha) = v.import(&three_activities());
    // The GUI keeps its connection open while the rebuild runs.
    let snapshot =
        || ["", "-wal"].map(|suffix| std::fs::read(side(&v.live(), suffix)).unwrap_or_default());
    let before = snapshot();

    let mut session = begin_rebuild(&v.paths, v.id).unwrap();
    rebuild_all(&mut session, &parsed_by_sha);
    assert_eq!(snapshot(), before);
    assert_eq!(count(&live, "activities"), 3);

    drop(live);
    commit_rebuild(session).unwrap();
    assert_eq!(count(&v.open_live(), "activities"), 3);
}

#[test]
fn rebuilt_files_rows_use_the_archive_file_name_and_size() {
    let v = vault();
    let (live, parsed_by_sha) = v.import(&three_activities()[..1]);
    drop(live);
    let mut session = begin_rebuild(&v.paths, v.id).unwrap();
    rebuild_all(&mut session, &parsed_by_sha);
    let sha = sha256_hex(b"run one");
    let (name, size): (String, i64) = session
        .conn
        .query_row(
            "SELECT source_name, size FROM files WHERE sha256 = ?1",
            [&sha],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    let archived = archive_path(&v.archive_dir(), &sha).unwrap();
    assert_eq!(name, archived.file_name().unwrap().to_str().unwrap());
    assert_eq!(size, 7);
    abort_rebuild(session).unwrap();
}

#[test]
fn a_tampered_archived_file_is_archive_damaged_and_can_be_skipped() {
    let v = vault();
    let (live, parsed_by_sha) = v.import(&three_activities());
    drop(live);
    let mut session = begin_rebuild(&v.paths, v.id).unwrap();
    let hashes = session.hashes().to_vec();
    let path = archive_path(&v.archive_dir(), &hashes[1]).unwrap();
    std::fs::write(&path, b"changed on disk").unwrap();

    let err = session.read_file(&hashes[1]).unwrap_err();
    assert_eq!(err.kind(), "archive_damaged", "{err:?}");
    let message = err.to_string();
    assert!(message.contains(&hashes[1]), "{message}");
    assert!(
        !message.contains(v.archive_dir().to_str().unwrap()),
        "{message}"
    );
    // The archived original is never touched.
    assert_eq!(std::fs::read(&path).unwrap(), b"changed on disk");

    // The rebuild goes on: the file is recorded as damaged and the rest are stored.
    record_rebuilt_skipped(&mut session, &hashes[1], FileStatus::Damaged).unwrap();
    for sha in [&hashes[0], &hashes[2]] {
        insert_rebuilt(&mut session, sha, &parsed_by_sha[sha]).unwrap();
    }
    let counts = commit_rebuild(session).unwrap();
    assert_eq!(counts.damaged, 1);
    assert_eq!(counts.files_read, 3);
    assert_eq!(count(&v.open_live(), "activities"), 2);
}

#[test]
fn a_plain_read_failure_is_still_io() {
    let v = vault();
    write_archive(&v.archive_dir(), &sha256_hex(b"a"), b"a").unwrap();
    let session = begin_rebuild(&v.paths, v.id).unwrap();
    std::fs::remove_file(archive_path(&v.archive_dir(), &sha256_hex(b"a")).unwrap()).unwrap();
    let err = session.read_file(&sha256_hex(b"a")).unwrap_err();
    assert_eq!(err.kind(), "io", "{err:?}");
    abort_rebuild(session).unwrap();
}

#[test]
fn commit_before_every_file_is_handled_is_refused_and_keeps_the_old_database() {
    let v = vault();
    let (live, parsed_by_sha) = v.import(&three_activities());
    drop(live);
    let old_bytes = std::fs::read(v.live()).unwrap();

    let mut session = begin_rebuild(&v.paths, v.id).unwrap();
    let first = session.hashes()[0].clone();
    insert_rebuilt(&mut session, &first, &parsed_by_sha[&first]).unwrap();
    let err = commit_rebuild(session).unwrap_err();

    assert!(
        matches!(&err, Error::InvalidInput(text) if text.contains("did not read every file")),
        "{err:?}"
    );
    assert!(no_db_files(&staging(&v)));
    assert_eq!(std::fs::read(v.live()).unwrap(), old_bytes);
    assert_eq!(count(&v.open_live(), "activities"), 3);
}
