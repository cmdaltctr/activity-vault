//! Local-only check on the owner's real watch backups (task 5.9, design D10, AGENTS.md
//! sections 7 and 8).
//!
//! Run the Vitest test `src/shared/lib/fit/real-data.test.ts` first, with the same
//! `ACTIVITY_VAULT_REAL_DATA_DIR`. It decodes the backups and writes the normalised
//! activities to a JSON file in the OS temp folder. This test reads that file, saves each
//! watch's activities twice into a new temporary profile (all new, then none new), checks
//! the totals against `docs/research.md`, and deletes the file.
//!
//! The test is skipped when the variable is not set or the JSON file is missing. Messages
//! hold counts and sums only: never a path, file name, serial or position.

use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Path, PathBuf};

use rusqlite::Connection;
use serde::Deserialize;
use vault_core::archive::sha256_hex;
use vault_core::db::open_app;
use vault_core::domain::ParsedActivity;
use vault_core::import::save::{SaveOutcome, SourceFile, save_activity};
use vault_core::queries::{TotalsPeriod, totals};

const DATA_DIR_ENV: &str = "ACTIVITY_VAULT_REAL_DATA_DIR";

/// What one watch's backup must give, from `docs/research.md`.
struct Expected {
    /// Backup folder prefix (`backups/<watch>-<id>/`).
    watch: &'static str,
    activities: usize,
    /// Sport key, activity count and distance in km (`None`: no activity has a distance),
    /// sorted by sport key like the totals query.
    sports: &'static [(&'static str, u32, Option<f64>)],
}

const EXPECTED: [Expected; 2] = [
    Expected {
        watch: "fenix3hr",
        activities: 72,
        sports: &[
            ("cycling", 33, Some(442.2)),
            ("hiking", 2, Some(24.5)),
            ("running", 7, Some(10.7)),
            ("walking", 30, Some(135.1)),
        ],
    },
    Expected {
        watch: "fenix5s",
        activities: 197,
        sports: &[
            ("cardio_training", 8, None),
            ("cycling", 60, Some(327.9)),
            ("hiking", 6, Some(57.3)),
            ("lap_swimming", 12, Some(8.1)),
            ("strength_training", 1, None),
            ("walking", 5, Some(28.8)),
            ("yoga", 105, None),
        ],
    },
];

/// `docs/research.md` rounds each distance to 0.1 km.
const KM_TOLERANCE: f64 = 0.05 + 1e-9;

/// The JSON file the Vitest test writes. Field names match its `Entry`.
#[derive(Deserialize)]
struct Shared {
    files: Vec<Entry>,
}

#[derive(Deserialize)]
struct Entry {
    watch: String,
    sha256: String,
    /// The file's activities, one per session (a multisport file has several).
    activities: Vec<ParsedActivity>,
}

/// One original file from the backup: its name (stored as `files.source_name`) and bytes.
struct Source {
    name: String,
    bytes: Vec<u8>,
}

/// Deletes the shared JSON file when the test ends, also when it fails: it holds positions.
struct RemoveOnDrop(PathBuf);

impl Drop for RemoveOnDrop {
    fn drop(&mut self) {
        // Nothing useful to do if it is already gone.
        let _ = fs::remove_file(&self.0);
    }
}

/// The same name the Vitest test builds: the OS temp folder (`TMPDIR`) and a tag derived
/// from the data folder, so two data folders never share one file.
fn shared_json_path(data_dir: &str) -> PathBuf {
    let hash = sha256_hex(data_dir.as_bytes());
    let tag = hash.get(..16).unwrap_or(&hash);
    std::env::temp_dir().join(format!("activity-vault-real-data-{tag}.json"))
}

fn sorted_entries(folder: &Path) -> Vec<PathBuf> {
    let read = fs::read_dir(folder).unwrap_or_else(|_| panic!("a backup folder could not be read"));
    let mut paths: Vec<PathBuf> = read
        .map(|entry| entry.map(|e| e.path()))
        .collect::<Result<_, _>>()
        .unwrap_or_else(|_| panic!("a backup folder could not be listed"));
    paths.sort();
    paths
}

fn file_name(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default()
}

fn find_name(folder: &Path, name: &str) -> Option<PathBuf> {
    sorted_entries(folder)
        .into_iter()
        .find(|path| file_name(path).eq_ignore_ascii_case(name))
}

/// `GARMIN/ACTIVITY` (any letter case) for a full-folder backup, else the date folder.
fn activity_folder(date_folder: &Path) -> PathBuf {
    match find_name(date_folder, "GARMIN") {
        None => date_folder.to_path_buf(),
        Some(garmin) => find_name(&garmin, "ACTIVITY")
            .unwrap_or_else(|| panic!("a full-folder backup has no ACTIVITY folder")),
    }
}

/// The `.fit` files of each watch's newest dated backup (`backups/<watch>-<id>/<date>/`),
/// by watch and then by SHA-256. The same rule as the Vitest test.
fn backup_sources(data_dir: &Path) -> BTreeMap<String, HashMap<String, Source>> {
    let mut by_watch = BTreeMap::new();
    let watch_folders = sorted_entries(&data_dir.join("backups"));
    for watch_folder in watch_folders.into_iter().filter(|path| path.is_dir()) {
        let Some(newest) = sorted_entries(&watch_folder)
            .into_iter()
            .rfind(|path| path.is_dir())
        else {
            continue;
        };
        let folder_name = file_name(&watch_folder);
        let watch = folder_name.split('-').next().unwrap_or_default().to_owned();
        let sources: &mut HashMap<String, Source> = by_watch.entry(watch).or_default();
        for file in sorted_entries(&activity_folder(&newest)) {
            if !file
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("fit"))
            {
                continue;
            }
            let bytes =
                fs::read(&file).unwrap_or_else(|_| panic!("a backup file could not be read"));
            let name = file_name(&file);
            sources.insert(sha256_hex(&bytes), Source { name, bytes });
        }
    }
    by_watch
}

fn save_all(
    conn: &mut Connection,
    archive_dir: &Path,
    entries: &[&Entry],
    sources: &HashMap<String, Source>,
) -> Vec<SaveOutcome> {
    entries
        .iter()
        .map(|entry| {
            let watch = &entry.watch;
            let source = sources
                .get(&entry.sha256)
                .unwrap_or_else(|| panic!("{watch}: a decoded file is not in the backup"));
            let file = SourceFile {
                sha256: &entry.sha256,
                source_name: &source.name,
                bytes: &source.bytes,
            };
            save_activity(conn, archive_dir, &file, &entry.activities)
                .unwrap_or_else(|err| panic!("{watch}: saving failed: {err}"))
        })
        .collect()
}

fn count(outcomes: &[SaveOutcome], kind: SaveOutcome) -> usize {
    outcomes.iter().filter(|outcome| **outcome == kind).count()
}

fn check_totals(expected: &Expected, conn: &Connection) {
    let watch = expected.watch;
    let all_time = TotalsPeriod::Range {
        from: "1989-12-31".into(),
        to: "2099-12-31".into(),
    };
    let rows = totals(conn, &all_time).unwrap_or_else(|err| panic!("{watch}: totals: {err}"));
    let got: Vec<(&str, u32)> = rows.iter().map(|r| (r.sport.as_str(), r.count)).collect();
    let want: Vec<(&str, u32)> = expected.sports.iter().map(|s| (s.0, s.1)).collect();
    assert_eq!(got, want, "{watch}: activities per sport");
    for (row, &(sport, _, want_km)) in rows.iter().zip(expected.sports) {
        let got_km = row.distance.map(|metres| metres / 1000.0);
        match (got_km, want_km) {
            (Some(got), Some(want)) => assert!(
                (got - want).abs() <= KM_TOLERANCE,
                "{watch} {sport}: {got:.3} km, expected {want} km"
            ),
            (None, None) => {}
            (got, want) => panic!(
                "{watch} {sport}: has a distance {}, expected one {}",
                got.is_some(),
                want.is_some()
            ),
        }
    }
}

fn check_watch(expected: &Expected, entries: &[&Entry], sources: &HashMap<String, Source>) {
    let watch = expected.watch;
    assert_eq!(
        entries.len(),
        expected.activities,
        "{watch}: activities in the JSON file"
    );
    assert_eq!(
        sources.len(),
        expected.activities,
        "{watch}: activity files in the backup"
    );

    let dir = tempfile::tempdir().unwrap_or_else(|err| panic!("temp folder: {err}"));
    let mut conn = open_app(&dir.path().join("activities.db"))
        .unwrap_or_else(|err| panic!("{watch}: opening the profile: {err}"));
    let archive_dir = dir.path().join("archive");

    let first = save_all(&mut conn, &archive_dir, entries, sources);
    assert_eq!(
        count(&first, SaveOutcome::Imported),
        expected.activities,
        "{watch}: first save, new"
    );
    let second = save_all(&mut conn, &archive_dir, entries, sources);
    assert_eq!(
        count(&second, SaveOutcome::Imported),
        0,
        "{watch}: second save, new"
    );
    assert_eq!(
        count(&second, SaveOutcome::DuplicateFile),
        expected.activities,
        "{watch}: second save, duplicate files"
    );
    check_totals(expected, &conn);
    eprintln!(
        "{watch}: {} new, then 0 new; totals match",
        expected.activities
    );
}

#[test]
fn real_backups_save_once_then_add_nothing() {
    let Ok(data_dir) = std::env::var(DATA_DIR_ENV) else {
        eprintln!("skipped: {DATA_DIR_ENV} is not set");
        return;
    };
    let json_path = shared_json_path(&data_dir);
    let Ok(text) = fs::read_to_string(&json_path) else {
        eprintln!(
            "skipped: no decoded data. Run `npx vitest run src/shared/lib/fit/real-data.test.ts` \
             first, with the same {DATA_DIR_ENV}"
        );
        return;
    };
    let _cleanup = RemoveOnDrop(json_path);
    let shared: Shared = serde_json::from_str(&text)
        .unwrap_or_else(|_| panic!("the decoded data file could not be parsed"));
    drop(text);

    let sources = backup_sources(Path::new(&data_dir));
    let watches: Vec<&str> = sources.keys().map(String::as_str).collect();
    assert_eq!(watches, EXPECTED.map(|e| e.watch), "watch backups found");
    for expected in &EXPECTED {
        let entries: Vec<&Entry> = shared
            .files
            .iter()
            .filter(|e| e.watch == expected.watch)
            .collect();
        check_watch(expected, &entries, &sources[expected.watch]);
    }
}
