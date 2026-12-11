//! Local-only check of the owner's real Garmin Connect export (ADR-017, AGENTS.md sections
//! 7 and 8). Set `ACTIVITY_VAULT_REAL_EXPORT_DIR` to the export folder (the one holding
//! `DI_CONNECT/`); the test is skipped when it is not set.
//!
//! Every allowlisted JSON file is parsed and saved into a temporary profile. The test
//! prints one line per family with counts only, never a path, file name, date or value,
//! and checks that no account ID from the files reaches the database.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use vault_core::archive::sha256_hex;
use vault_core::db::open_app;
use vault_core::import::garmin_json::{JsonParse, classify_and_parse};
use vault_core::import::json_names::{is_allowlisted_json, sanitise_json_source_name};
use vault_core::import::save::SourceFile;
use vault_core::import::save_json::save_json;

const EXPORT_DIR_ENV: &str = "ACTIVITY_VAULT_REAL_EXPORT_DIR";
const TABLES: [&str; 10] = [
    "sleep_nights",
    "abnormal_hr_events",
    "vo2_max_records",
    "max_met_metrics",
    "training_history",
    "hydration_logs",
    "gear",
    "imported_workouts",
    "imported_training_plans",
    "weekly_training_reports",
];

fn json_files(dir: &Path, out: &mut Vec<PathBuf>) -> std::io::Result<()> {
    for entry in fs::read_dir(dir)?.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with("._") {
            continue;
        }
        if path.is_dir() {
            json_files(&path, out)?;
        } else if is_allowlisted_json(&name) {
            out.push(path);
        }
    }
    Ok(())
}

/// Every `userProfilePK` / `ownerId` / `userProfilePk` number in the file, as text.
fn account_ids(value: &serde_json::Value, out: &mut Vec<String>) {
    match value {
        serde_json::Value::Object(map) => {
            for (key, v) in map {
                let lower = key.to_ascii_lowercase();
                if (lower == "userprofilepk" || lower == "ownerid") && v.is_number() {
                    out.push(v.to_string());
                }
                account_ids(v, out);
            }
        }
        serde_json::Value::Array(items) => items.iter().for_each(|v| account_ids(v, out)),
        _ => {}
    }
}

type TestResult<T> = Result<T, Box<dyn std::error::Error>>;

/// Per family: files, parsed files, records and not-supported files.
type Outcomes = BTreeMap<String, (usize, usize, usize, usize)>;

/// The family part of a cleaned name: every `_` token that does not start with a digit.
fn family_of(clean: &str) -> String {
    clean
        .trim_end_matches(".json")
        .split('_')
        .filter(|t| !t.starts_with(|c: char| c.is_ascii_digit()))
        .collect::<Vec<_>>()
        .join("_")
}

/// Parses and saves every file as import does. Returns the outcomes and every account ID seen.
fn import_all(
    conn: &mut rusqlite::Connection,
    archive: &Path,
    files: &[PathBuf],
) -> TestResult<(Outcomes, Vec<String>)> {
    let mut outcomes = Outcomes::new();
    let mut ids = Vec::new();
    for path in files {
        let raw = path
            .file_name()
            .ok_or("no file name")?
            .to_string_lossy()
            .into_owned();
        let clean = sanitise_json_source_name(&raw).ok_or("name not allowlisted")?;
        let bytes = fs::read(path)?;
        if let Ok(value) = serde_json::from_slice(&bytes) {
            account_ids(&value, &mut ids);
        }
        let entry = outcomes.entry(family_of(&clean)).or_default();
        entry.0 += 1;
        match classify_and_parse(&bytes) {
            JsonParse::Parsed(parsed) => {
                entry.1 += 1;
                entry.2 += parsed.len();
            }
            JsonParse::NotSupported => entry.3 += 1,
            JsonParse::Malformed => return Err("a real file is not valid JSON".into()),
        }
        let sha = sha256_hex(&bytes);
        let source = SourceFile {
            sha256: &sha,
            source_name: &clean,
            bytes: &bytes,
        };
        save_json(conn, archive, &source)?;
    }
    ids.sort();
    ids.dedup();
    Ok((outcomes, ids))
}

/// Reports row and per-column fill counts on stderr (never a value) and returns every stored
/// value as one string, for the account ID check.
fn report_tables(conn: &rusqlite::Connection) -> TestResult<String> {
    let mut dump = String::new();
    for table in TABLES {
        let count: i64 =
            conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))?;
        eprintln!("table {table}: {count} rows");
        let columns: Vec<String> = conn
            .prepare("SELECT name FROM pragma_table_info(?1)")?
            .query_map([table], |r| r.get(0))?
            .collect::<Result<_, _>>()?;
        let mut filled = Vec::new();
        for c in &columns {
            let n: i64 =
                conn.query_row(&format!("SELECT COUNT({c}) FROM {table}"), [], |r| r.get(0))?;
            filled.push(format!("{c}={n}"));
        }
        eprintln!("  filled: {}", filled.join(" "));
        let mut stmt = conn.prepare(&format!("SELECT * FROM {table}"))?;
        let cols = stmt.column_count();
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            for i in 0..cols {
                let v: rusqlite::types::Value = row.get(i)?;
                dump.push_str(&format!("{v:?}|"));
            }
        }
    }
    Ok(dump)
}

#[test]
fn real_export_parses_and_keeps_no_account_ids() {
    let Ok(root) = std::env::var(EXPORT_DIR_ENV) else {
        eprintln!("skipped: {EXPORT_DIR_ENV} is not set");
        return;
    };
    let mut files = Vec::new();
    json_files(&Path::new(&root).join("DI_CONNECT"), &mut files).unwrap();
    assert!(!files.is_empty(), "no allowlisted JSON files found");

    let dir = tempfile::tempdir().unwrap();
    let mut conn = open_app(&dir.path().join("activities.db")).unwrap();
    let (outcomes, ids) = import_all(&mut conn, &dir.path().join("archive"), &files).unwrap();
    for (family, (n, parsed, rows, unsupported)) in &outcomes {
        eprintln!(
            "{family}: files {n}, parsed {parsed}, records {rows}, not supported {unsupported}"
        );
    }
    let dump = report_tables(&conn).unwrap();
    eprintln!("account ids checked: {}", ids.len());
    let names: Vec<String> = conn
        .prepare("SELECT source_name FROM files")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert!(
        names.iter().all(|n| !n.contains('@')),
        "an email reached files.source_name"
    );
    for id in &ids {
        assert!(
            !dump.contains(id.as_str()),
            "an account ID reached the database"
        );
        assert!(
            names.iter().all(|n| !n.contains(id.as_str())),
            "an account ID reached a name"
        );
    }
}
