use std::fs;
use std::io::{Cursor, Write};
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};

use tempfile::TempDir;
use zip::ZipWriter;
use zip::write::SimpleFileOptions;

use super::*;
use crate::Error;

fn fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../fixtures/fit")
        .join(name)
}

/// A temporary folder with a `cache` sub-folder path (not created) for extraction.
struct Sandbox {
    dir: TempDir,
}

impl Sandbox {
    fn new() -> Self {
        Self {
            dir: tempfile::tempdir().unwrap(),
        }
    }
    fn root(&self) -> &Path {
        self.dir.path()
    }
    fn cache(&self) -> PathBuf {
        self.root().join("cache")
    }
    /// A new folder to scan.
    fn folder(&self, name: &str) -> PathBuf {
        let path = self.root().join(name);
        fs::create_dir_all(&path).unwrap();
        path
    }
    /// The `import-*` folders in the cache folder.
    fn import_dirs(&self) -> Vec<PathBuf> {
        let Ok(entries) = fs::read_dir(self.cache()) else {
            return Vec::new();
        };
        entries
            .map(|e| e.unwrap().path())
            .filter(|p| {
                p.file_name()
                    .unwrap()
                    .to_string_lossy()
                    .starts_with("import-")
            })
            .collect()
    }
}

fn write(path: &Path, bytes: &[u8]) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, bytes).unwrap();
}

/// A zip with stored (not compressed) entries, built in memory.
fn zip_bytes(entries: &[(&str, &[u8])]) -> Vec<u8> {
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    for (name, data) in entries {
        writer.start_file(*name, options).unwrap();
        writer.write_all(data).unwrap();
    }
    writer.finish().unwrap().into_inner()
}

fn names(scan: &Scan) -> Vec<&str> {
    scan.candidates()
        .iter()
        .map(|c| c.source_name.as_str())
        .collect()
}

fn invalid_input_message(result: Result<Scan>) -> String {
    match result {
        Err(Error::InvalidInput(message)) => message,
        other => panic!("expected InvalidInput, got {other:?}"),
    }
}

const SMALL: Limits = Limits {
    depth: MAX_ZIP_DEPTH,
    entries: 3,
    bytes: 10,
};

#[test]
fn limits_match_the_spec() {
    assert_eq!(MAX_ZIP_DEPTH, 3);
    assert_eq!(MAX_ZIP_ENTRIES, 50_000);
    assert_eq!(MAX_EXTRACT_BYTES, 4_294_967_296);
    assert_eq!(LIMITS.depth, MAX_ZIP_DEPTH);
    assert_eq!(LIMITS.entries, MAX_ZIP_ENTRIES);
    assert_eq!(LIMITS.bytes, MAX_EXTRACT_BYTES);
}

#[test]
fn folder_finds_fit_files_in_any_case_and_sub_folders() {
    let sandbox = Sandbox::new();
    let folder = sandbox.folder("export");
    write(&folder.join("a.fit"), b"aaaa");
    write(&folder.join("B.FIT"), b"bb");
    write(&folder.join("sub/c.Fit"), b"c");
    write(&folder.join("sub/deeper/d.fIt"), b"");
    write(&folder.join("notes.txt"), b"not a fit file");
    write(&folder.join("fit"), b"no extension");

    let scan = scan_source(&folder, &sandbox.cache()).unwrap();

    assert_eq!(names(&scan), ["B.FIT", "a.fit", "c.Fit", "d.fIt"]);
    let a = &scan.candidates()[1];
    assert_eq!(a.size, 4);
    assert_eq!(fs::read(&a.path).unwrap(), b"aaaa");
    assert_eq!(scan.skipped_entries(), 0);
    // A folder with no zips needs no extraction folder.
    assert!(!sandbox.cache().exists());
    scan.finish().unwrap();
}

#[test]
fn folder_ignores_apple_double_files() {
    let sandbox = Sandbox::new();
    let folder = sandbox.folder("chosen");
    write(&folder.join("ride.fit"), b"ride");
    write(&folder.join("._ride.fit"), b"apple double");
    write(&folder.join("__MACOSX/walk.fit"), b"apple double");
    write(&folder.join("sub/._walk.FIT"), b"apple double");
    let scan = scan_source(&folder, &sandbox.cache()).unwrap();
    assert_eq!(names(&scan), ["ride.fit"]);
}

#[test]
fn folder_ignores_apple_double_copies_of_allowlisted_json() {
    let sandbox = Sandbox::new();
    let folder = sandbox.folder("chosen");
    let wellness = folder.join("DI_CONNECT/DI-Connect-Wellness");
    write(
        &wellness.join("2024-03-01_2024-03-31_1000001_sleepData.json"),
        b"[]",
    );
    write(
        &wellness.join("._2024-03-01_2024-03-31_1000001_sleepData.json"),
        b"\0\x05\x16\x07",
    );
    let scan = scan_source(&folder, &sandbox.cache()).unwrap();
    assert_eq!(names(&scan), ["2024-03-01_2024-03-31_sleepData.json"]);
}

#[test]
fn zip_ignores_apple_double_entries_without_counting_them() {
    let sandbox = Sandbox::new();
    let source = sandbox.root().join("finder.zip");
    write(
        &source,
        &zip_bytes(&[
            ("ride.fit", b"ride"),
            ("__MACOSX/._ride.fit", b"apple double"),
            ("sub/._walk.fit", b"apple double"),
        ]),
    );
    let scan = scan_source(&source, &sandbox.cache()).unwrap();
    assert_eq!(names(&scan), ["ride.fit"]);
    assert_eq!(scan.skipped_entries(), 0);
    assert!(find_named(sandbox.root(), "._ride.fit").is_empty());
    assert!(find_named(sandbox.root(), "._walk.fit").is_empty());
}

#[test]
fn folder_without_fit_files_finds_nothing() {
    let sandbox = Sandbox::new();
    let folder = sandbox.folder("empty");
    write(&folder.join("readme.txt"), b"x");
    let scan = scan_source(&folder, &sandbox.cache()).unwrap();
    assert!(scan.candidates().is_empty());
}

#[test]
fn folder_skips_symlinks_that_leave_it() {
    let sandbox = Sandbox::new();
    let outside = sandbox.folder("outside");
    write(&outside.join("out.fit"), b"outside");
    let folder = sandbox.folder("chosen");
    write(&folder.join("in.fit"), b"inside");
    symlink(outside.join("out.fit"), folder.join("file-link.fit")).unwrap();
    symlink(&outside, folder.join("dir-link")).unwrap();
    symlink(folder.join("in.fit"), folder.join("inner-link.fit")).unwrap();

    let scan = scan_source(&folder, &sandbox.cache()).unwrap();

    // The inner link points inside the chosen folder, so it is kept (as its target).
    assert_eq!(names(&scan), ["in.fit", "in.fit"]);
    for candidate in scan.candidates() {
        assert_eq!(fs::read(&candidate.path).unwrap(), b"inside");
    }
}

#[test]
fn nested_export_zip_finds_every_fit_file() {
    let sandbox = Sandbox::new();
    let scan = scan_source(&fixture("zip-ok-nested.zip"), &sandbox.cache()).unwrap();

    let mut found = names(&scan);
    found.sort_unstable();
    assert_eq!(found, ["Walk.FIT", "Yoga.FIT", "ride.fit", "swim.fit"]);
    let imports = sandbox.import_dirs();
    assert_eq!(imports.len(), 1);
    let import = fs::canonicalize(&imports[0]).unwrap();
    for candidate in scan.candidates() {
        assert!(candidate.path.starts_with(&import));
        assert_eq!(fs::metadata(&candidate.path).unwrap().len(), candidate.size);
    }
    // Only FIT files and zips are written: README.txt is not.
    assert!(find_named(sandbox.root(), "README.txt").is_empty());
    scan.finish().unwrap();
    assert!(sandbox.import_dirs().is_empty());
}

#[test]
fn zip_inside_a_folder_is_extracted_too() {
    let sandbox = Sandbox::new();
    let folder = sandbox.folder("chosen");
    write(&folder.join("x.fit"), b"x");
    fs::copy(fixture("zip-ok-nested.zip"), folder.join("Export.ZIP")).unwrap();

    let scan = scan_source(&folder, &sandbox.cache()).unwrap();

    assert_eq!(scan.candidates().len(), 5);
    assert!(names(&scan).contains(&"x.fit"));
}

#[test]
fn same_name_in_two_zips_keeps_both_files() {
    let sandbox = Sandbox::new();
    let folder = sandbox.folder("chosen");
    write(&folder.join("one.zip"), &zip_bytes(&[("a.fit", b"one")]));
    write(&folder.join("two.zip"), &zip_bytes(&[("a.fit", b"two")]));

    let scan = scan_source(&folder, &sandbox.cache()).unwrap();

    let contents: Vec<Vec<u8>> = scan
        .candidates()
        .iter()
        .map(|c| fs::read(&c.path).unwrap())
        .collect();
    assert_eq!(contents, [b"one".to_vec(), b"two".to_vec()]);
}

fn contents(scan: &Scan) -> Vec<Vec<u8>> {
    scan.candidates()
        .iter()
        .map(|c| fs::read(&c.path).unwrap())
        .collect()
}

/// Changes the first byte of `marker` in `bytes`, so a stored entry fails its CRC-32.
fn damage(bytes: &mut [u8], marker: &[u8]) {
    let at = bytes
        .windows(marker.len())
        .position(|w| w == marker)
        .unwrap();
    bytes[at] = b'X';
}

#[test]
fn entries_whose_names_differ_only_in_letter_case_keep_every_file() {
    // macOS volumes ignore letter case, so these four paths are two on disk.
    let sandbox = Sandbox::new();
    let source = sandbox.root().join("export.zip");
    let entries: [(&str, &[u8]); 4] = [
        ("Walk.fit", b"one"),
        ("walk.FIT", b"two"),
        ("Run/a.fit", b"three"),
        ("run/A.fit", b"four"),
    ];
    write(&source, &zip_bytes(&entries));

    let scan = scan_source(&source, &sandbox.cache()).unwrap();
    assert_eq!(names(&scan), ["Walk.fit", "walk.FIT", "a.fit", "A.fit"]);
    assert_eq!(
        contents(&scan),
        [
            b"one".to_vec(),
            b"two".to_vec(),
            b"three".to_vec(),
            b"four".to_vec()
        ]
    );
}

#[test]
fn a_damaged_entry_with_the_same_name_keeps_the_good_file() {
    let sandbox = Sandbox::new();
    let mut bytes = zip_bytes(&[("walk.fit", b"good entry"), ("WALK.fit", b"DAMAGED-ENTRY")]);
    damage(&mut bytes, b"DAMAGED-ENTRY");
    let source = sandbox.root().join("export.zip");
    write(&source, &bytes);

    let scan = scan_source(&source, &sandbox.cache()).unwrap();
    assert_eq!(names(&scan), ["walk.fit"]);
    assert_eq!(contents(&scan), [b"good entry".to_vec()]);
    assert_eq!(scan.damaged_entries(), ["WALK.fit"]);
}

#[test]
fn a_file_and_a_folder_with_the_same_name_are_both_read() {
    let sandbox = Sandbox::new();
    let source = sandbox.root().join("export.zip");
    write(
        &source,
        &zip_bytes(&[("a.fit", b"file"), ("a.fit/b.fit", b"inside")]),
    );

    let scan = scan_source(&source, &sandbox.cache()).unwrap();
    assert_eq!(names(&scan), ["a.fit", "b.fit"]);
    assert_eq!(contents(&scan), [b"file".to_vec(), b"inside".to_vec()]);
}

/// Sets a 2-byte field of entry `name` in its local header (at `local_at`) and its central
/// header (at `central_at`).
fn set_field(bytes: &mut [u8], name: &[u8], (local_at, central_at): (usize, usize), value: u16) {
    for (signature, name_at, at) in [
        (b"PK\x03\x04", 30, local_at),
        (b"PK\x01\x02", 46, central_at),
    ] {
        let header = (0..bytes.len() - name_at)
            .find(|&i| bytes[i..].starts_with(signature) && bytes[i + name_at..].starts_with(name))
            .unwrap();
        bytes[header + at..header + at + 2].copy_from_slice(&value.to_le_bytes());
    }
}

/// The general-purpose flags; bit 0 means encrypted.
const FLAGS: (usize, usize) = (6, 8);
const ENCRYPTED: u16 = 1;

#[test]
fn an_encrypted_entry_that_is_not_a_fit_file_is_ignored() {
    let sandbox = Sandbox::new();
    let mut bytes = zip_bytes(&[
        ("a.fit", b"one"),
        ("notes.txt", b"text"),
        ("c.fit", b"three"),
    ]);
    set_field(&mut bytes, b"notes.txt", FLAGS, ENCRYPTED);
    let source = sandbox.root().join("export.zip");
    write(&source, &bytes);

    let scan = scan_source(&source, &sandbox.cache()).unwrap();
    assert_eq!(names(&scan), ["a.fit", "c.fit"]);
    assert!(scan.damaged_entries().is_empty());
}

#[test]
fn an_encrypted_fit_entry_is_reported_and_the_others_are_extracted() {
    let sandbox = Sandbox::new();
    let mut bytes = zip_bytes(&[("a.fit", b"one"), ("b.fit", b"two"), ("c.fit", b"three")]);
    set_field(&mut bytes, b"b.fit", FLAGS, ENCRYPTED);
    let source = sandbox.root().join("export.zip");
    write(&source, &bytes);

    let scan = scan_source(&source, &sandbox.cache()).unwrap();
    assert_eq!(names(&scan), ["a.fit", "c.fit"]);
    assert_eq!(scan.damaged_entries(), ["b.fit"]);
}

#[test]
fn a_fit_entry_with_a_broken_local_header_is_reported_and_the_others_are_extracted() {
    let sandbox = Sandbox::new();
    let mut bytes = zip_bytes(&[("a.fit", b"one"), ("b.fit", b"two"), ("c.fit", b"three")]);
    let name_at = bytes.windows(5).position(|w| w == b"b.fit").unwrap();
    // The first name found is in b.fit's local header, which starts 30 bytes earlier.
    bytes[name_at - 30] = b'X';
    let source = sandbox.root().join("export.zip");
    write(&source, &bytes);

    let scan = scan_source(&source, &sandbox.cache()).unwrap();
    assert_eq!(names(&scan), ["a.fit", "c.fit"]);
    assert_eq!(scan.damaged_entries(), ["b.fit"]);
}

fn find_named(root: &Path, name: &str) -> Vec<PathBuf> {
    let mut found = Vec::new();
    for entry in fs::read_dir(root).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            found.extend(find_named(&path, name));
        } else if path.file_name().is_some_and(|n| n == name) {
            found.push(path);
        }
    }
    found
}

#[test]
fn traversal_entries_are_skipped_and_nothing_is_written_outside() {
    let sandbox = Sandbox::new();
    let scan = scan_source(&fixture("zip-traversal.zip"), &sandbox.cache()).unwrap();

    assert_eq!(names(&scan), ["walk.fit"]);
    // `../evil.fit` and `/abs/evil.fit`.
    assert_eq!(scan.skipped_entries(), 2);
    assert!(find_named(sandbox.root(), "evil.fit").is_empty());
    assert!(!Path::new("/abs/evil.fit").exists());
}

#[test]
fn backslash_rooted_entries_are_skipped() {
    let sandbox = Sandbox::new();
    let source = sandbox.root().join("rooted.zip");
    write(
        &source,
        &zip_bytes(&[("\\abs\\evil.fit", b"evil"), ("ok.fit", b"ok")]),
    );
    let scan = scan_source(&source, &sandbox.cache()).unwrap();
    assert_eq!(names(&scan), ["ok.fit"]);
    assert_eq!(scan.skipped_entries(), 1);
}

#[test]
fn symlink_entries_are_skipped() {
    let sandbox = Sandbox::new();
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    let options = SimpleFileOptions::default();
    writer
        .add_symlink("link.fit", "/etc/hosts", options)
        .unwrap();
    writer.start_file("real.fit", options).unwrap();
    writer.write_all(b"real").unwrap();
    let source = sandbox.root().join("links.zip");
    write(&source, &writer.finish().unwrap().into_inner());

    let scan = scan_source(&source, &sandbox.cache()).unwrap();

    assert_eq!(names(&scan), ["real.fit"]);
    assert_eq!(scan.skipped_entries(), 1);
    assert!(find_named(sandbox.root(), "link.fit").is_empty());
}

#[test]
fn three_zip_levels_are_accepted() {
    let sandbox = Sandbox::new();
    let scan = scan_source(&fixture("zip-depth3.zip"), &sandbox.cache()).unwrap();
    assert_eq!(names(&scan), ["walk.fit"]);
}

#[test]
fn four_zip_levels_stop_the_import_and_clean_up() {
    let sandbox = Sandbox::new();
    let result = scan_source(&fixture("zip-depth4.zip"), &sandbox.cache());
    assert!(invalid_input_message(result).contains("This zip is nested too deeply"));
    assert!(sandbox.import_dirs().is_empty());
}

#[test]
fn a_zip_in_a_chosen_folder_is_level_one() {
    let sandbox = Sandbox::new();
    let ok = sandbox.folder("ok");
    fs::copy(fixture("zip-depth3.zip"), ok.join("d3.zip")).unwrap();
    let scan = scan_source(&ok, &sandbox.cache()).unwrap();
    assert_eq!(names(&scan), ["walk.fit"]);

    let deep = sandbox.folder("deep");
    fs::copy(fixture("zip-depth4.zip"), deep.join("d4.zip")).unwrap();
    let result = scan_source(&deep, &sandbox.cache());
    assert!(invalid_input_message(result).contains("nested too deeply"));
}

#[test]
fn entry_limit_allows_exactly_the_limit() {
    let sandbox = Sandbox::new();
    let source = sandbox.root().join("three.zip");
    write(
        &source,
        &zip_bytes(&[("a.txt", b""), ("b.txt", b""), ("c.fit", b"")]),
    );
    let scan = scan_with_limits(&source, &sandbox.cache(), SMALL).unwrap();
    assert_eq!(names(&scan), ["c.fit"]);
}

#[test]
fn entry_limit_counts_every_zip_in_the_import() {
    let sandbox = Sandbox::new();
    let folder = sandbox.folder("chosen");
    write(
        &folder.join("one.zip"),
        &zip_bytes(&[("a.fit", b""), ("b.fit", b"")]),
    );
    write(
        &folder.join("two.zip"),
        &zip_bytes(&[("c.fit", b""), ("d.fit", b"")]),
    );
    let result = scan_with_limits(&folder, &sandbox.cache(), SMALL);
    assert!(invalid_input_message(result).contains("more than 50,000 entries"));
    assert!(sandbox.import_dirs().is_empty());
}

#[test]
fn real_entry_limit_refuses_50_001_entries() {
    let sandbox = Sandbox::new();
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    for index in 0..=MAX_ZIP_ENTRIES {
        writer.start_file(format!("{index}.txt"), options).unwrap();
    }
    let source = sandbox.root().join("many.zip");
    write(&source, &writer.finish().unwrap().into_inner());

    let result = scan_source(&source, &sandbox.cache());

    assert!(invalid_input_message(result).contains("more than 50,000 entries"));
    assert!(sandbox.import_dirs().is_empty());
}

#[test]
fn size_limit_allows_exactly_the_limit_across_files() {
    let sandbox = Sandbox::new();
    let source = sandbox.root().join("ten.zip");
    write(
        &source,
        &zip_bytes(&[("a.fit", b"1234"), ("b.fit", b"567890")]),
    );
    let scan = scan_with_limits(&source, &sandbox.cache(), SMALL).unwrap();
    assert_eq!(scan.candidates().len(), 2);
}

#[test]
fn size_limit_counts_bytes_across_zips_and_cleans_up() {
    let sandbox = Sandbox::new();
    let folder = sandbox.folder("chosen");
    write(&folder.join("one.zip"), &zip_bytes(&[("a.fit", b"123456")]));
    write(&folder.join("two.zip"), &zip_bytes(&[("b.fit", b"12345")]));
    let result = scan_with_limits(&folder, &sandbox.cache(), SMALL);
    assert!(invalid_input_message(result).contains("more than 4 GB"));
    assert!(sandbox.import_dirs().is_empty());
}

#[test]
fn size_limit_stops_a_single_large_entry() {
    let sandbox = Sandbox::new();
    let source = sandbox.root().join("big.zip");
    write(&source, &zip_bytes(&[("big.fit", &[7_u8; 11])]));
    let result = scan_with_limits(&source, &sandbox.cache(), SMALL);
    assert!(invalid_input_message(result).contains("more than 4 GB"));
    assert!(sandbox.import_dirs().is_empty());
}

#[test]
fn dropping_a_scan_deletes_the_extraction_folder() {
    let sandbox = Sandbox::new();
    let scan = scan_source(&fixture("zip-depth3.zip"), &sandbox.cache()).unwrap();
    assert_eq!(sandbox.import_dirs().len(), 1);
    drop(scan);
    assert!(sandbox.import_dirs().is_empty());
}

#[test]
fn a_damaged_zip_stops_the_import_and_cleans_up() {
    let sandbox = Sandbox::new();
    let folder = sandbox.folder("chosen");
    write(&folder.join("good.zip"), &zip_bytes(&[("a.fit", b"a")]));
    write(&folder.join("z-bad.zip"), b"this is not a zip");
    let result = scan_source(&folder, &sandbox.cache());
    assert!(invalid_input_message(result).contains("could not be opened"));
    assert!(sandbox.import_dirs().is_empty());
}

#[test]
fn an_entry_with_a_bad_checksum_is_reported_and_the_others_are_extracted() {
    let sandbox = Sandbox::new();
    let mut bytes = zip_bytes(&[
        ("a.fit", b"first entry"),
        ("b.fit", b"DAMAGED-ENTRY"),
        ("c.fit", b"third entry"),
    ]);
    // Change one stored data byte of b.fit, so its CRC-32 no longer matches.
    let at = bytes
        .windows(13)
        .position(|w| w == b"DAMAGED-ENTRY")
        .unwrap();
    bytes[at] = b'X';
    let source = sandbox.root().join("export.zip");
    write(&source, &bytes);

    let scan = scan_source(&source, &sandbox.cache()).unwrap();
    assert_eq!(names(&scan), ["a.fit", "c.fit"]);
    assert_eq!(scan.damaged_entries(), ["b.fit"]);
    assert_eq!(scan.skipped_entries(), 0);
    // The partial copy of b.fit was deleted.
    assert!(find_named(&sandbox.cache(), "b.fit").is_empty());
}

#[test]
fn an_entry_with_a_broken_deflate_stream_is_reported_and_the_others_are_extracted() {
    let sandbox = Sandbox::new();
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    let deflated =
        SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    for name in ["a.fit", "b.fit"] {
        writer.start_file(name, deflated).unwrap();
        writer.write_all(&[7; 64]).unwrap();
    }
    let mut bytes = writer.finish().unwrap().into_inner();
    // The first data byte of b.fit: its local header is 30 bytes, then the name and extra field.
    let name_at = bytes.windows(5).position(|w| w == b"b.fit").unwrap();
    let header = name_at - 30;
    let extra = usize::from(u16::from_le_bytes([bytes[header + 28], bytes[header + 29]]));
    // Final block of the reserved type 3: the decoder refuses the stream at once.
    bytes[name_at + 5 + extra] = 0b111;
    let source = sandbox.root().join("export.zip");
    write(&source, &bytes);

    let scan = scan_source(&source, &sandbox.cache()).unwrap();
    assert_eq!(names(&scan), ["a.fit"]);
    assert_eq!(scan.damaged_entries(), ["b.fit"]);
}

/// A writer that refuses every write, like a full disk.
struct FullDisk;

impl Write for FullDisk {
    fn write(&mut self, _: &[u8]) -> std::io::Result<usize> {
        Err(std::io::ErrorKind::StorageFull.into())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

#[test]
fn copying_an_entry_counts_bytes_and_tells_read_errors_from_write_errors() {
    let mut out = Vec::new();
    let data = vec![3; 100_000];
    let copied = copy_entry(&mut data.as_slice(), &mut out).unwrap();
    assert_eq!((copied, out.len()), (Some(100_000), 100_000));
    // A read error means a damaged entry; a write error stops the scan.
    let mut damaged = std::io::Read::chain(&b"abc"[..], BrokenReader);
    assert_eq!(copy_entry(&mut damaged, &mut Vec::new()).unwrap(), None);
    let error = copy_entry(&mut &b"abc"[..], &mut FullDisk).unwrap_err();
    assert_eq!(error.kind(), std::io::ErrorKind::StorageFull);
}

/// A reader whose data is damaged.
struct BrokenReader;

impl std::io::Read for BrokenReader {
    fn read(&mut self, _: &mut [u8]) -> std::io::Result<usize> {
        Err(std::io::ErrorKind::InvalidData.into())
    }
}

#[test]
fn a_chosen_file_must_be_a_zip() {
    let sandbox = Sandbox::new();
    let result = scan_source(&fixture("walk-gps-hr.fit"), &sandbox.cache());
    assert!(invalid_input_message(result).contains("Choose a folder or a .zip file"));
}

#[test]
fn leftover_import_folders_are_deleted_and_nothing_else() {
    let sandbox = Sandbox::new();
    let cache = sandbox.cache();
    write(&cache.join("import-old/1/a.fit"), b"a");
    fs::create_dir_all(cache.join("import-older")).unwrap();
    write(&cache.join("import-file"), b"a file, not a folder");
    write(&cache.join("other/keep.txt"), b"keep");
    write(&cache.join("keep-import-x/b.txt"), b"keep");

    assert_eq!(clean_leftover_imports(&cache).unwrap(), 2);

    assert!(sandbox.import_dirs().iter().all(|p| p.is_file()));
    assert!(cache.join("import-file").is_file());
    assert!(cache.join("other/keep.txt").is_file());
    assert!(cache.join("keep-import-x/b.txt").is_file());
}

#[test]
fn cleaning_a_missing_cache_folder_is_fine() {
    let sandbox = Sandbox::new();
    assert_eq!(clean_leftover_imports(&sandbox.cache()).unwrap(), 0);
}

#[test]
fn cleaning_reports_a_cache_path_that_cannot_be_listed() {
    let sandbox = Sandbox::new();
    write(&sandbox.cache(), b"a file where the cache folder should be");
    let result = clean_leftover_imports(&sandbox.cache());
    assert!(matches!(result, Err(Error::Io(_))), "{result:?}");
}

#[test]
fn finish_reports_a_folder_it_could_not_delete() {
    use std::os::unix::fs::PermissionsExt;
    let sandbox = Sandbox::new();
    let scan = scan_source(&fixture("zip-depth3.zip"), &sandbox.cache()).unwrap();
    let cache = sandbox.cache();
    // A read-only cache folder: the import folder in it cannot be deleted.
    fs::set_permissions(&cache, fs::Permissions::from_mode(0o555)).unwrap();
    let result = scan.finish();
    fs::set_permissions(&cache, fs::Permissions::from_mode(0o755)).unwrap();
    assert!(matches!(result, Err(Error::Io(_))), "{result:?}");
}
