//! Privacy-safe JSONL diagnostic log (ADR-015).
//!
//! Stores structured operational events (`info`, `warn`, `error`) in
//! `<data>/activity-vault.log` so both the Settings Log viewer and MCP agents can diagnose
//! failures. Entries must never contain GPS positions, file paths, profile names or watch
//! serial numbers.

use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use rustix::fs::{FlockOperation, flock};
use rustix::io::Errno;
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::{Error, Result};

/// Upper bound before the log trims to the newest [`TRIM_TO_LINES`] lines.
const MAX_LOG_BYTES: u64 = 512 * 1024;
const TRIM_TO_LINES: usize = 400;
/// Default number of entries returned when a caller omits `limit`.
pub const DEFAULT_LOG_LIMIT: usize = 200;
/// Maximum entries returned in one read.
pub const MAX_LOG_LIMIT: usize = 500;

/// Severity level of one diagnostic log entry.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum LogLevel {
    Info,
    Warn,
    Error,
}

/// One structured diagnostic log record. Holds no GPS positions, paths, names or serials.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct LogEntry {
    /// Unix timestamp in seconds (UTC).
    #[ts(type = "number")]
    pub timestamp_utc: i64,
    /// Severity level (`info`, `warn`, `error`).
    pub level: LogLevel,
    /// Subsystem label (for example `app`, `import`, `rebuild`, `watch`, `updates`, `mcp`).
    pub target: String,
    /// Short plain-English event summary.
    pub message: String,
    /// Optional compact JSON metadata (counts, error kinds, durations — never PII).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fields: Option<String>,
}

/// Response returned to the Settings Logs viewer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AppLogsResponse {
    /// Full local path to the log file (for "Copy log path" in Settings; never sent over MCP).
    pub log_path: String,
    /// Matching log entries in chronological order (oldest first, up to `limit` newest).
    pub entries: Vec<LogEntry>,
}

/// Response returned to MCP agents (`get_app_logs`): omits local filesystem paths.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentLogsResponse {
    /// Matching log entries in chronological order (oldest first, up to `limit` newest).
    pub entries: Vec<LogEntry>,
}

/// Appends one structured entry to `log_path`. Best-effort: never panics or interrupts work.
pub fn append_log(
    log_path: &Path,
    level: LogLevel,
    target: &str,
    message: &str,
    fields: Option<serde_json::Value>,
) {
    let entry = LogEntry {
        timestamp_utc: now_unix_secs(),
        level,
        target: target.to_owned(),
        message: message.to_owned(),
        fields: fields.and_then(|v| serde_json::to_string(&v).ok()),
    };
    let _ = append_entry(log_path, &entry);
}

fn append_entry(log_path: &Path, entry: &LogEntry) -> Result<()> {
    with_log_lock(log_path, || {
        trim_if_large(log_path)?;
        let line = serde_json::to_string(entry)?;
        let mut file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(log_path)?;
        writeln!(file, "{line}")?;
        Ok(())
    })
}

fn with_log_lock<T>(log_path: &Path, f: impl FnOnce() -> Result<T>) -> Result<T> {
    if let Some(parent) = log_path.parent() {
        fs::create_dir_all(parent)?;
    }
    let lock_path = log_path.with_file_name("activity-vault.log.lock");
    let lock_file = OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(&lock_path)?;
    loop {
        match flock(&lock_file, FlockOperation::LockExclusive) {
            Ok(()) => break,
            Err(Errno::INTR) => continue,
            Err(err) => return Err(Error::Io(std::io::Error::from(err))),
        }
    }
    let out = f();
    drop(lock_file);
    out
}

/// Reads recent log entries matching optional `level` and `target` filters.
///
/// # Errors
/// [`crate::Error::Io`] when an existing log file cannot be read.
pub fn read_logs(
    log_path: &Path,
    level: Option<LogLevel>,
    target: Option<&str>,
    limit: Option<usize>,
) -> Result<AppLogsResponse> {
    let cap = limit.unwrap_or(DEFAULT_LOG_LIMIT).clamp(1, MAX_LOG_LIMIT);
    let entries = read_filtered_entries(log_path, level, target, cap)?;
    Ok(AppLogsResponse {
        log_path: log_path.to_string_lossy().into_owned(),
        entries,
    })
}

/// Reads recent log entries for MCP without exposing the local filesystem path.
///
/// # Errors
/// As [`read_logs`].
pub fn read_agent_logs(
    log_path: &Path,
    level: Option<LogLevel>,
    target: Option<&str>,
    limit: Option<usize>,
) -> Result<AgentLogsResponse> {
    let cap = limit.unwrap_or(DEFAULT_LOG_LIMIT).clamp(1, MAX_LOG_LIMIT);
    let entries = read_filtered_entries(log_path, level, target, cap)?;
    Ok(AgentLogsResponse { entries })
}

/// Clears all entries in `log_path`.
///
/// # Errors
/// [`crate::Error::Io`] when an existing log file cannot be truncated.
pub fn clear_logs(log_path: &Path) -> Result<()> {
    if !log_path.exists() {
        return Ok(());
    }
    with_log_lock(log_path, || {
        if log_path.exists() {
            write_atomic_log(log_path, b"")?;
        }
        Ok(())
    })
}

fn read_filtered_entries(
    log_path: &Path,
    level: Option<LogLevel>,
    target: Option<&str>,
    cap: usize,
) -> Result<Vec<LogEntry>> {
    if !log_path.exists() {
        return Ok(Vec::new());
    }
    let text = fs::read_to_string(log_path)?;
    let mut matched: Vec<LogEntry> = text
        .lines()
        .filter_map(|line| serde_json::from_str::<LogEntry>(line).ok())
        .filter(|entry| level.is_none_or(|wanted| entry.level == wanted))
        .filter(|entry| {
            target
                .map(str::trim)
                .filter(|t| !t.is_empty())
                .is_none_or(|wanted| entry.target.eq_ignore_ascii_case(wanted))
        })
        .collect();
    if matched.len() > cap {
        matched.drain(0..(matched.len() - cap));
    }
    Ok(matched)
}

fn trim_if_large(log_path: &Path) -> Result<()> {
    let Ok(meta) = fs::metadata(log_path) else {
        return Ok(());
    };
    if meta.len() < MAX_LOG_BYTES {
        return Ok(());
    }
    let text = fs::read_to_string(log_path)?;
    let lines: Vec<&str> = text.lines().collect();
    let start = lines.len().saturating_sub(TRIM_TO_LINES);
    let mut kept = lines[start..].join("\n");
    if !kept.is_empty() {
        kept.push('\n');
    }
    write_atomic_log(log_path, kept.as_bytes())?;
    Ok(())
}

fn write_atomic_log(log_path: &Path, bytes: &[u8]) -> Result<()> {
    let tmp = log_path.with_file_name(format!(
        "activity-vault.{}.{}.log.tmp",
        std::process::id(),
        Uuid::new_v4().hyphenated(),
    ));
    let write_and_rename = || -> std::io::Result<()> {
        let mut out = File::create(&tmp)?;
        out.write_all(bytes)?;
        out.sync_all()?;
        drop(out);
        fs::rename(&tmp, log_path)?;
        Ok(())
    };
    if let Err(err) = write_and_rename() {
        let _ = fs::remove_file(&tmp);
        return Err(err.into());
    }
    Ok(())
}

fn now_unix_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_secs()).unwrap_or(i64::MAX))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn append_read_filter_and_clear_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("activity-vault.log");

        assert!(
            read_logs(&path, None, None, None)
                .unwrap()
                .entries
                .is_empty()
        );

        append_log(&path, LogLevel::Info, "app", "Started", None);
        append_log(
            &path,
            LogLevel::Warn,
            "import",
            "Damaged file skipped",
            Some(json!({ "count": 1 })),
        );
        append_log(
            &path,
            LogLevel::Error,
            "watch",
            "Volume access denied",
            Some(json!({ "kind": "volume_access_denied" })),
        );

        let all = read_logs(&path, None, None, None).unwrap();
        assert_eq!(all.entries.len(), 3);
        assert_eq!(all.entries[0].message, "Started");
        assert_eq!(all.entries[1].fields.as_deref(), Some("{\"count\":1}"));

        let warns = read_logs(&path, Some(LogLevel::Warn), None, None).unwrap();
        assert_eq!(warns.entries.len(), 1);
        assert_eq!(warns.entries[0].target, "import");

        let watch = read_agent_logs(&path, None, Some("watch"), Some(10)).unwrap();
        assert_eq!(watch.entries.len(), 1);
        assert_eq!(watch.entries[0].level, LogLevel::Error);

        let capped = read_logs(&path, None, None, Some(2)).unwrap();
        assert_eq!(capped.entries.len(), 2);
        assert_eq!(capped.entries[0].target, "import");
        assert_eq!(capped.entries[1].target, "watch");

        clear_logs(&path).unwrap();
        assert!(
            read_logs(&path, None, None, None)
                .unwrap()
                .entries
                .is_empty()
        );
    }

    #[test]
    fn skips_malformed_lines_cleanly() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("activity-vault.log");
        fs::write(&path, "not-json\n").unwrap();
        append_log(&path, LogLevel::Info, "app", "Healthy entry", None);

        let result = read_logs(&path, None, None, None).unwrap();
        assert_eq!(result.entries.len(), 1);
        assert_eq!(result.entries[0].message, "Healthy entry");
    }

    #[test]
    fn concurrent_appends_preserve_all_entries_and_leave_no_tmp_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("activity-vault.log");
        let handles: Vec<_> = (0..8)
            .map(|worker| {
                let path = path.clone();
                std::thread::spawn(move || {
                    for i in 0..10 {
                        append_log(
                            &path,
                            LogLevel::Info,
                            "mcp",
                            "Saved workout template",
                            Some(json!({ "worker": worker, "n": i })),
                        );
                    }
                })
            })
            .collect();
        for handle in handles {
            handle.join().unwrap();
        }
        let result = read_logs(&path, None, Some("mcp"), Some(200)).unwrap();
        assert_eq!(result.entries.len(), 80);
        let leftovers: Vec<_> = fs::read_dir(dir.path())
            .unwrap()
            .filter_map(std::result::Result::ok)
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert!(leftovers.is_empty(), "leftover tmp files: {leftovers:?}");
    }
}
