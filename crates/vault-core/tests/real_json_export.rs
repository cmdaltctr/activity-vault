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

fn json_files(dir: &Path, out: &mut Vec<PathBuf>) {
    for entry in fs::read_dir(dir).unwrap().flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with("._") {
            continue;
        }
        if path.is_dir() {
            json_files(&path, out);
        } else if is_allowlisted_json(&name) {
            out.push(path);
        }
    }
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

#[test]
fn real_export_parses_and_keeps_no_account_ids() {
    let Ok(root) = std::env::var(EXPORT_DIR_ENV) else {
        return;
    };
    let mut files = Vec::new();
    json_files(&Path::new(&root).join("DI_CONNECT"), &mut files);
    assert!(!files.is_empty(), "no allowlisted JSON files found");

    let dir = tempfile::tempdir().unwrap();
    let mut conn = open_app(&dir.path().join("activities.db")).unwrap();
    let mut outcomes: BTreeMap<String, (usize, usize, usize, usize)> = BTreeMap::new();
    let mut ids = Vec::new();
    for path in &files {
        let raw = path.file_name().unwrap().to_string_lossy().into_owned();
        let clean = sanitise_json_source_name(&raw).unwrap();
        let family = clean
            .trim_end_matches(".json")
            .split('_')
            .filter(|t| !t.starts_with(|c: char| c.is_ascii_digit()))
            .collect::<Vec<_>>()
            .join("_");
        let bytes = fs::read(path).unwrap();
        if let Ok(value) = serde_json::from_slice(&bytes) {
            account_ids(&value, &mut ids);
        }
        let entry = outcomes.entry(family).or_default();
        entry.0 += 1;
        match classify_and_parse(&bytes) {
            JsonParse::Parsed(parsed) => {
                entry.1 += 1;
                entry.2 += parsed.len();
            }
            JsonParse::NotSupported => entry.3 += 1,
            JsonParse::Malformed => panic!("a real file is not valid JSON"),
        }
        let sha = sha256_hex(&bytes);
        let source = SourceFile {
            sha256: &sha,
            source_name: &clean,
            bytes: &bytes,
        };
        save_json(&mut conn, &dir.path().join("archive"), &source).unwrap();
    }
    for (family, (n, parsed, rows, unsupported)) in &outcomes {
        println!(
            "{family}: files {n}, parsed {parsed}, records {rows}, not supported {unsupported}"
        );
    }
    let mut dump = String::new();
    for table in TABLES {
        let count: i64 = conn
            .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
            .unwrap();
        println!("table {table}: {count} rows");
        let columns: Vec<String> = conn
            .prepare("SELECT name FROM pragma_table_info(?1)")
            .unwrap()
            .query_map([table], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        let filled: Vec<String> = columns
            .iter()
            .map(|c| {
                let n: i64 = conn
                    .query_row(&format!("SELECT COUNT({c}) FROM {table}"), [], |r| r.get(0))
                    .unwrap();
                format!("{c}={n}")
            })
            .collect();
        println!("  filled: {}", filled.join(" "));
        let mut stmt = conn.prepare(&format!("SELECT * FROM {table}")).unwrap();
        let cols = stmt.column_count();
        let mut rows = stmt.query([]).unwrap();
        while let Some(row) = rows.next().unwrap() {
            for i in 0..cols {
                let v: rusqlite::types::Value = row.get(i).unwrap();
                dump.push_str(&format!("{v:?}|"));
            }
        }
    }
    ids.sort();
    ids.dedup();
    println!("account ids checked: {}", ids.len());
    for id in &ids {
        assert!(
            !dump.contains(id.as_str()),
            "an account ID reached the database"
        );
    }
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
            names.iter().all(|n| !n.contains(id.as_str())),
            "an account ID reached a name"
        );
    }
}
