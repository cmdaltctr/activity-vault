use std::fs;
use std::io::{Cursor, Write};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use tempfile::TempDir;
use zip::ZipWriter;
use zip::write::SimpleFileOptions;

use super::*;
use crate::import::scan::scan_source;
use crate::import::test_support::{outdoor_run, test_profile};

/// Made-up serial (the same synthetic value the other import tests use).
const SERIAL: u32 = 3_000_000_001;

/// A folder with synthetic files named `A.FIT`, `B.FIT` ... holding the given bytes.
struct Source {
    dir: TempDir,
}

impl Source {
    fn new(contents: &[&[u8]]) -> Self {
        let dir = tempfile::tempdir().unwrap();
        for (n, bytes) in contents.iter().enumerate() {
            let name = format!("{}.FIT", char::from(b'A' + u8::try_from(n).unwrap()));
            fs::write(dir.path().join(name), bytes).unwrap();
        }
        Self { dir }
    }

    fn path(&self, name: &str) -> PathBuf {
        self.dir.path().join(name)
    }

    /// The files as candidates, sorted by name, like a scan returns them.
    fn candidates(&self) -> Vec<Candidate> {
        let mut paths: Vec<PathBuf> = fs::read_dir(self.dir.path())
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .collect();
        paths.sort();
        paths
            .into_iter()
            .map(|path| Candidate {
                source_name: path.file_name().unwrap().to_string_lossy().into_owned(),
                size: fs::metadata(&path).unwrap().len(),
                path,
                kind: crate::archive::ArchiveKind::Fit,
            })
            .collect()
    }
}

fn plan_of(source: &Source, conn: &Connection) -> ImportSession {
    let hashed = hash_files(source.candidates(), None, |_| {}).unwrap();
    ImportSession::plan(hashed, conn).unwrap()
}

fn not_waiting(result: Result<impl std::fmt::Debug>) {
    match result {
        Err(Error::InvalidInput(message)) => assert_eq!(
            message,
            "This file is not waiting in the current import. Start the import again."
        ),
        other => panic!("expected the not-waiting error, got {other:?}"),
    }
}

#[test]
fn hashing_reports_progress_for_every_file() {
    let source = Source::new(&[b"one", b"two", b"three"]);
    let mut seen = Vec::new();
    let hashed = hash_files(source.candidates(), None, |p| seen.push((p.done, p.total))).unwrap();
    assert_eq!(seen, [(0, 3), (1, 3), (2, 3), (3, 3)]);
    let shas: Vec<&str> = hashed.files.iter().map(|(_, sha)| sha.as_str()).collect();
    assert_eq!(
        shas,
        [sha256_hex(b"one"), sha256_hex(b"two"), sha256_hex(b"three")]
    );
}

#[test]
fn unreadable_files_are_reported_and_the_rest_are_planned() {
    use std::os::unix::fs::PermissionsExt;
    let profile = test_profile();
    let source = Source::new(&[b"a", b"b", b"c", b"d"]);
    let candidates = source.candidates();
    // B cannot be opened; D is gone by the time it is hashed.
    let b = source.path("B.FIT");
    fs::set_permissions(&b, fs::Permissions::from_mode(0o000)).unwrap();
    fs::remove_file(source.path("D.FIT")).unwrap();
    let mut seen = Vec::new();
    let hashed = hash_files(candidates, None, |p| seen.push((p.done, p.total)));
    fs::set_permissions(&b, fs::Permissions::from_mode(0o644)).unwrap();

    assert_eq!(seen, [(0, 4), (1, 4), (2, 4), (3, 4), (4, 4)]);
    let session = ImportSession::plan(hashed.unwrap(), &profile.conn).unwrap();
    let plan = session.summary();
    assert_eq!(plan.total, 4);
    assert_eq!(plan.unreadable_files, ["B.FIT", "D.FIT"]);
    let names: Vec<&str> = plan.new_files.iter().map(|f| f.name.as_str()).collect();
    assert_eq!(names, ["A.FIT", "C.FIT"]);
    assert_eq!(session.read_file(plan.new_files[1].index).unwrap(), b"c");
}

#[test]
fn hashing_fails_when_the_source_folder_is_gone() {
    let source = Source::new(&[b"one", b"two"]);
    let candidates = source.candidates();
    // For example a watch unplugged after its files were listed.
    fs::remove_dir_all(source.dir.path()).unwrap();
    let result = hash_files(candidates, None, |_| {});
    match result {
        Err(Error::Io(error)) => assert_eq!(error.kind(), std::io::ErrorKind::NotFound),
        other => panic!("expected an Io error, got {other:?}"),
    }
}

#[test]
fn seen_and_repeated_files_are_duplicates_and_never_listed() {
    let profile = test_profile();
    // B was recorded as damaged before; D repeats A within this import.
    let source = Source::new(&[b"a", b"b", b"c", b"a"]);
    let damaged = FileStatus::Damaged;
    record_skipped(&profile.conn, &sha256_hex(b"b"), "B.FIT", 1, damaged).unwrap();

    let session = plan_of(&source, &profile.conn);
    let plan = session.summary();
    assert_eq!(plan.session_id, session.id().hyphenated().to_string());
    assert_eq!(plan.total, 4);
    assert_eq!(plan.duplicate_files, 2);
    assert_eq!(plan.skipped_entries, 0);
    let file = |index: u32, name: &str| ImportFile {
        index,
        name: name.into(),
        size: 1,
        kind: crate::archive::ArchiveKind::Fit,
    };
    assert_eq!(plan.new_files, [file(0, "A.FIT"), file(2, "C.FIT")]);
    not_waiting(session.read_file(1));
    not_waiting(session.read_file(3));
    not_waiting(session.read_file(4));
}

#[test]
fn an_empty_import_lists_nothing() {
    let profile = test_profile();
    let session = plan_of(&Source::new(&[]), &profile.conn);
    let plan = session.summary();
    assert_eq!((plan.total, plan.duplicate_files), (0, 0));
    assert!(plan.new_files.is_empty());
    session.finish().unwrap();
}

#[test]
fn read_file_returns_the_bytes_and_refuses_a_changed_file() {
    let profile = test_profile();
    let source = Source::new(&[b"first", b"second"]);
    let session = plan_of(&source, &profile.conn);
    assert_eq!(session.read_file(0).unwrap(), b"first");

    fs::write(source.path("B.FIT"), b"changed").unwrap();
    match session.read_file(1) {
        Err(Error::InvalidInput(message)) => assert!(message.contains("changed after")),
        other => panic!("expected the changed-file error, got {other:?}"),
    }
}

#[test]
fn save_stores_the_activity_once_and_a_new_plan_sees_it() {
    let mut profile = test_profile();
    let source = Source::new(&[b"run file"]);
    let mut session = plan_of(&source, &profile.conn);
    let run = outdoor_run(SERIAL, 1_000_000_000);

    let outcome = session.save(
        &mut profile.conn,
        &profile.archive_dir,
        0,
        std::slice::from_ref(&run),
    );
    assert_eq!(outcome.unwrap(), SaveOutcome::Imported);
    let archived = crate::archive::read_archived(&profile.archive_dir, &sha256_hex(b"run file"));
    assert_eq!(archived.unwrap(), b"run file");
    not_waiting(session.save(
        &mut profile.conn,
        &profile.archive_dir,
        0,
        std::slice::from_ref(&run),
    ));
    not_waiting(session.read_file(0));
    session.finish().unwrap();

    let again = plan_of(&source, &profile.conn).summary();
    assert_eq!((again.total, again.duplicate_files), (1, 1));
    assert!(again.new_files.is_empty());
}

#[test]
fn save_reports_a_duplicate_activity_from_another_file() {
    let mut profile = test_profile();
    let source = Source::new(&[b"watch copy", b"export copy"]);
    let mut session = plan_of(&source, &profile.conn);
    let run = outdoor_run(SERIAL, 1_000_000_000);
    let archive = profile.archive_dir.clone();
    assert_eq!(
        session
            .save(&mut profile.conn, &archive, 0, std::slice::from_ref(&run))
            .unwrap(),
        SaveOutcome::Imported
    );
    assert_eq!(
        session
            .save(&mut profile.conn, &archive, 1, std::slice::from_ref(&run))
            .unwrap(),
        SaveOutcome::DuplicateActivity
    );
    assert_eq!(
        seen_status(&profile.conn, &sha256_hex(b"export copy")).unwrap(),
        Some(FileStatus::DuplicateActivity)
    );
}

#[test]
fn a_failed_save_leaves_the_file_waiting() {
    let mut profile = test_profile();
    let source = Source::new(&[b"run file"]);
    let mut session = plan_of(&source, &profile.conn);
    let mut run = outdoor_run(SERIAL, 1_000_000_000);
    run.streams.time.pop(); // stream columns of unequal length are refused
    let archive = profile.archive_dir.clone();
    assert!(
        session
            .save(&mut profile.conn, &archive, 0, std::slice::from_ref(&run))
            .is_err()
    );

    let run = outdoor_run(SERIAL, 1_000_000_000);
    assert_eq!(
        session
            .save(&mut profile.conn, &archive, 0, std::slice::from_ref(&run))
            .unwrap(),
        SaveOutcome::Imported
    );
}

#[test]
fn skip_records_damaged_and_not_activity_files_once() {
    let profile = test_profile();
    let source = Source::new(&[b"broken", b"settings"]);
    let mut session = plan_of(&source, &profile.conn);
    session.skip(&profile.conn, 0, FileStatus::Damaged).unwrap();
    session
        .skip(&profile.conn, 1, FileStatus::NotActivity)
        .unwrap();
    let status = |bytes: &[u8]| seen_status(&profile.conn, &sha256_hex(bytes)).unwrap();
    assert_eq!(status(b"broken"), Some(FileStatus::Damaged));
    assert_eq!(status(b"settings"), Some(FileStatus::NotActivity));
    not_waiting(session.skip(&profile.conn, 0, FileStatus::Damaged));
    not_waiting(session.read_file(1));
}

#[test]
fn skip_refuses_the_statuses_the_ui_does_not_decide() {
    let profile = test_profile();
    let source = Source::new(&[b"file"]);
    let mut session = plan_of(&source, &profile.conn);
    for status in [FileStatus::Imported, FileStatus::DuplicateActivity] {
        match session.skip(&profile.conn, 0, status) {
            Err(Error::InvalidInput(message)) => assert_eq!(
                message,
                "A file can only be skipped as damaged or not an activity."
            ),
            other => panic!("expected a refusal for {status:?}, got {other:?}"),
        }
    }
    assert_eq!(
        seen_status(&profile.conn, &sha256_hex(b"file")).unwrap(),
        None
    );
    assert_eq!(session.read_file(0).unwrap(), b"file");
}

fn zip_with(entries: &[(&str, &[u8])]) -> Vec<u8> {
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    for (name, bytes) in entries {
        writer
            .start_file(*name, SimpleFileOptions::default())
            .unwrap();
        writer.write_all(bytes).unwrap();
    }
    writer.finish().unwrap().into_inner()
}

/// The `import-*` folders in a cache folder.
fn import_folders(cache: &Path) -> usize {
    fs::read_dir(cache).map_or(0, |entries| entries.count())
}

#[test]
fn a_zip_import_reads_extracted_files_and_finish_deletes_them() {
    let profile = test_profile();
    let work = tempfile::tempdir().unwrap();
    let zip_path = work.path().join("export.zip");
    fs::write(
        &zip_path,
        zip_with(&[("a/1.fit", b"one"), ("../evil.fit", b"x")]),
    )
    .unwrap();
    let cache = work.path().join("cache");
    let scan = scan_source(&zip_path, &cache).unwrap();
    let candidates = scan.candidates().to_vec();
    let hashed = hash_files(candidates, Some(scan), |_| {}).unwrap();
    let session = ImportSession::plan(hashed, &profile.conn).unwrap();
    assert_eq!(session.summary().skipped_entries, 1);
    assert_eq!(session.read_file(0).unwrap(), b"one");
    assert_eq!(import_folders(&cache), 1);
    session.finish().unwrap();
    assert_eq!(import_folders(&cache), 0);
}

#[test]
fn a_damaged_zip_entry_is_listed_as_unreadable() {
    let profile = test_profile();
    let work = tempfile::tempdir().unwrap();
    // Stored (not compressed), so the test can change one data byte of 2.fit.
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    let stored = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    for (name, data) in [("1.fit", &b"one"[..]), ("2.fit", b"DAMAGED-ENTRY")] {
        writer.start_file(name, stored).unwrap();
        writer.write_all(data).unwrap();
    }
    let mut bytes = writer.finish().unwrap().into_inner();
    let at = bytes
        .windows(13)
        .position(|w| w == b"DAMAGED-ENTRY")
        .unwrap();
    bytes[at] = b'X';
    let zip_path = work.path().join("export.zip");
    fs::write(&zip_path, bytes).unwrap();
    let scan = scan_source(&zip_path, &work.path().join("cache")).unwrap();
    let candidates = scan.candidates().to_vec();
    let hashed = hash_files(candidates, Some(scan), |_| {}).unwrap();
    let plan = ImportSession::plan(hashed, &profile.conn)
        .unwrap()
        .summary();
    assert_eq!(plan.total, 2);
    assert_eq!(plan.unreadable_files, ["2.fit"]);
    assert_eq!(plan.new_files.len(), 1);
}

#[test]
fn dropping_a_session_deletes_the_extraction_folder() {
    let profile = test_profile();
    let work = tempfile::tempdir().unwrap();
    let zip_path = work.path().join("export.zip");
    fs::write(&zip_path, zip_with(&[("1.fit", b"one")])).unwrap();
    let cache = work.path().join("cache");
    let scan = scan_source(&zip_path, &cache).unwrap();
    let candidates = scan.candidates().to_vec();
    let session = ImportSession::plan(
        hash_files(candidates, Some(scan), |_| {}).unwrap(),
        &profile.conn,
    );
    assert_eq!(import_folders(&cache), 1);
    drop(session);
    assert_eq!(import_folders(&cache), 0);
}

#[test]
fn finish_reports_an_extraction_folder_it_could_not_delete() {
    use std::os::unix::fs::PermissionsExt;
    let profile = test_profile();
    let work = tempfile::tempdir().unwrap();
    let zip_path = work.path().join("export.zip");
    fs::write(&zip_path, zip_with(&[("1.fit", b"one")])).unwrap();
    let cache = work.path().join("cache");
    let scan = scan_source(&zip_path, &cache).unwrap();
    let candidates = scan.candidates().to_vec();
    let hashed = hash_files(candidates, Some(scan), |_| {}).unwrap();
    let session = ImportSession::plan(hashed, &profile.conn).unwrap();
    // A read-only cache folder: the extraction folder inside it cannot be removed.
    fs::set_permissions(&cache, fs::Permissions::from_mode(0o555)).unwrap();
    let result = session.finish();
    fs::set_permissions(&cache, fs::Permissions::from_mode(0o755)).unwrap();
    assert!(matches!(result, Err(Error::Io(_))), "{result:?}");
}

/// A fake watch volume: `GARMIN/ACTIVITY/` with three files and one AppleDouble file.
fn fake_watch(root: &Path) -> PathBuf {
    let activity = root.join("GARMIN").join("ACTIVITY");
    fs::create_dir_all(&activity).unwrap();
    fs::write(activity.join("B2.FIT"), b"second run").unwrap();
    fs::write(activity.join("A1.FIT"), b"first run").unwrap();
    fs::write(activity.join("C3.fit"), b"settings").unwrap();
    fs::write(activity.join("._A1.FIT"), b"metadata").unwrap();
    fs::write(root.join("GARMIN").join("GarminDevice.xml"), b"<Device/>").unwrap();
    activity
}

#[test]
fn watch_candidates_lists_fit_files_by_name_with_sizes() {
    let volume = tempfile::tempdir().unwrap();
    let activity = fake_watch(volume.path());
    let candidates = watch_candidates(&activity).unwrap();
    let found: Vec<(&str, u64)> = candidates
        .iter()
        .map(|c| (c.source_name.as_str(), c.size))
        .collect();
    assert_eq!(found, [("A1.FIT", 9), ("B2.FIT", 10), ("C3.fit", 8)]);
    assert_eq!(candidates[0].path, activity.join("A1.FIT"));
}

#[test]
fn watch_candidates_of_an_unplugged_watch_fail() {
    let volume = tempfile::tempdir().unwrap();
    let result = watch_candidates(&volume.path().join("GARMIN").join("ACTIVITY"));
    assert!(matches!(result, Err(Error::Io(_))), "{result:?}");
}

/// Every file and folder under `root`: relative path, size, modified time and content.
fn snapshot(root: &Path) -> Vec<(PathBuf, u64, SystemTime, Vec<u8>)> {
    let mut items = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(path) = stack.pop() {
        let meta = fs::symlink_metadata(&path).unwrap();
        let content = if meta.is_file() {
            fs::read(&path).unwrap()
        } else {
            stack.extend(fs::read_dir(&path).unwrap().map(|e| e.unwrap().path()));
            Vec::new()
        };
        let relative = path.strip_prefix(root).unwrap().to_path_buf();
        items.push((relative, meta.len(), meta.modified().unwrap(), content));
    }
    items.sort();
    items
}

#[test]
fn a_watch_import_leaves_every_file_on_the_watch_unchanged() {
    let mut profile = test_profile();
    let volume = tempfile::tempdir().unwrap();
    let activity = fake_watch(volume.path());
    let before = snapshot(volume.path());

    let candidates = watch_candidates(&activity).unwrap();
    let hashed = hash_files(candidates, None, |_| {}).unwrap();
    let mut session = ImportSession::plan(hashed, &profile.conn).unwrap();
    let archive = profile.archive_dir.clone();
    for (index, time) in [(0, 1_000_000_000), (1, 1_000_000_600)] {
        session.read_file(index).unwrap();
        let run = outdoor_run(SERIAL, time);
        let outcome = session.save(
            &mut profile.conn,
            &archive,
            index,
            std::slice::from_ref(&run),
        );
        assert_eq!(outcome.unwrap(), SaveOutcome::Imported);
    }
    session
        .skip(&profile.conn, 2, FileStatus::NotActivity)
        .unwrap();
    session.finish().unwrap();

    assert_eq!(snapshot(volume.path()), before);
}
