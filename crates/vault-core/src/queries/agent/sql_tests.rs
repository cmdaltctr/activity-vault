use std::time::{Duration, Instant};

use serde_json::json;
use uuid::Uuid;

use super::super::fixture::Vault;
use super::*;
use crate::domain::AgentAccess;

/// A recursive query that returns `n` rows: 1 to `n`.
fn numbers(n: usize) -> String {
    format!(
        "WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < {n}) \
         SELECT x FROM c"
    )
}

/// A query that never ends on its own.
const ENDLESS: &str =
    "WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c) SELECT max(x) FROM c";

fn shared(level: AgentAccess) -> (Vault, Uuid) {
    let vault = Vault::new();
    let id = vault.profile("A", level);
    vault.seed_ride(id, 10);
    (vault, id)
}

fn invalid_text<T: std::fmt::Debug>(result: Result<T>) -> String {
    match result {
        Err(Error::InvalidInput(text)) => text,
        other => panic!("expected InvalidInput, got {other:?}"),
    }
}

#[test]
fn the_limits_are_two_seconds_and_500_rows() {
    assert_eq!(SQL_TIME_LIMIT, Duration::from_secs(2));
    assert_eq!(SQL_MAX_ROWS, 500);
}

#[test]
fn returns_column_names_and_json_values() {
    let (vault, id) = shared(AgentAccess::Stats);
    let result = vault
        .agent
        .run_sql(
            &id.to_string(),
            "SELECT id, sport, distance, sub_sport, 1e999 AS big, -1e999 AS small \
             FROM activities",
        )
        .unwrap();
    assert_eq!(
        result.columns,
        ["id", "sport", "distance", "sub_sport", "big", "small"]
    );
    assert_eq!(
        result.rows,
        vec![vec![
            json!(1),
            json!("cycling"),
            json!(1000.0),
            json!(null),
            json!("inf"),
            json!("-inf")
        ]]
    );
    assert!(!result.truncated);
}

#[test]
fn a_query_with_5000_rows_returns_the_first_500_and_says_it_was_cut() {
    let (vault, id) = shared(AgentAccess::Stats);
    let result = vault
        .agent
        .run_sql(&id.to_string(), &numbers(5000))
        .unwrap();
    assert_eq!(result.rows.len(), SQL_MAX_ROWS);
    assert_eq!(result.rows[0], [json!(1)]);
    assert_eq!(result.rows[499], [json!(500)]);
    assert!(result.truncated);
}

#[test]
fn exactly_500_rows_are_not_cut_and_501_are() {
    let (vault, id) = shared(AgentAccess::Stats);
    let profile = id.to_string();
    let full = vault.agent.run_sql(&profile, &numbers(500)).unwrap();
    assert_eq!((full.rows.len(), full.truncated), (500, false));
    let over = vault.agent.run_sql(&profile, &numbers(501)).unwrap();
    assert_eq!((over.rows.len(), over.truncated), (500, true));
}

#[test]
fn a_write_fails_with_a_read_only_error_and_changes_nothing() {
    let (vault, id) = shared(AgentAccess::StatsRoutes);
    let text = invalid_text(
        vault
            .agent
            .run_sql(&id.to_string(), "DELETE FROM activities"),
    );
    assert!(text.contains("read-only"), "{text}");
    let count: i64 = vault
        .app_db(id)
        .query_row("SELECT count(*) FROM activities", [], |r| r.get(0))
        .unwrap();
    assert_eq!(count, 1);
}

#[test]
fn attach_pragma_and_the_files_table_are_refused() {
    let (vault, id) = shared(AgentAccess::StatsRoutes);
    let other = vault.home.path().join("other.db");
    let attach = format!("ATTACH DATABASE '{}' AS other", other.display());
    for sql in [
        attach.as_str(),
        "PRAGMA query_only = OFF",
        "SELECT source_name FROM files",
    ] {
        let text = invalid_text(vault.agent.run_sql(&id.to_string(), sql));
        assert!(text.contains("refused"), "{sql}: {text}");
    }
    assert!(!other.exists());
}

#[test]
fn stream_data_in_a_stats_only_profile_is_refused_with_the_spec_message() {
    let (vault, id) = shared(AgentAccess::Stats);
    for sql in [
        "SELECT data FROM streams",
        "SELECT a.id, s.min_lat FROM activities a JOIN streams s ON s.activity_id = a.id",
    ] {
        let error = vault.agent.run_sql(&id.to_string(), sql).unwrap_err();
        assert_eq!(
            error.to_string(),
            "Positions are not shared for this profile."
        );
    }
}

#[test]
fn stats_and_routes_can_read_stream_columns_but_not_the_blob() {
    let (vault, id) = shared(AgentAccess::StatsRoutes);
    let profile = id.to_string();
    let result = vault
        .agent
        .run_sql(&profile, "SELECT sample_count, min_lat FROM streams")
        .unwrap();
    assert_eq!(result.rows[0][0], json!(10));
    assert!(result.rows[0][1].is_number());
    let text = invalid_text(vault.agent.run_sql(&profile, "SELECT data FROM streams"));
    assert!(text.contains("\"data\""), "{text}");
    assert!(text.contains("binary"), "{text}");
}

#[test]
fn exactly_one_statement_is_run() {
    let (vault, id) = shared(AgentAccess::Stats);
    let profile = id.to_string();
    let text = invalid_text(vault.agent.run_sql(&profile, "SELECT 1; SELECT 2"));
    assert!(text.contains("exactly one"), "{text}");
    let text = invalid_text(vault.agent.run_sql(&profile, "SELECT 1; DELETE FROM laps"));
    assert!(text.contains("refused"), "{text}");
    // A trailing semicolon or comment is still one statement.
    assert!(vault.agent.run_sql(&profile, "SELECT 1;").is_ok());
    assert!(vault.agent.run_sql(&profile, "SELECT 1; -- done").is_ok());
}

#[test]
fn empty_sql_is_refused_with_a_plain_message() {
    let (vault, id) = shared(AgentAccess::Stats);
    for sql in ["", "   ", "-- nothing"] {
        let text = invalid_text(vault.agent.run_sql(&id.to_string(), sql));
        assert!(text.contains("empty"), "{sql:?}: {text}");
    }
}

#[test]
fn a_syntax_error_keeps_the_sqlite_message() {
    let (vault, id) = shared(AgentAccess::Stats);
    let error = vault.agent.run_sql(&id.to_string(), "SELEC 1").unwrap_err();
    assert!(matches!(error, Error::Sqlite(_)), "{error:?}");
    assert!(error.to_string().contains("syntax error"), "{error}");
}

#[test]
fn a_slow_query_is_stopped_at_the_given_limit() {
    let (vault, id) = shared(AgentAccess::Stats);
    let started = Instant::now();
    let result = vault
        .agent
        .run_sql_within(&id.to_string(), ENDLESS, Duration::from_millis(50));
    let elapsed = started.elapsed();
    let text = invalid_text(result);
    assert!(text.contains("took too long"), "{text}");
    assert!(text.contains("2 seconds"), "{text}");
    assert!(elapsed < Duration::from_secs(1), "{elapsed:?}");
}

#[test]
fn a_fast_query_is_not_stopped_by_the_limit() {
    let (vault, id) = shared(AgentAccess::Stats);
    let result = vault
        .agent
        .run_sql_within(&id.to_string(), &numbers(100), Duration::from_millis(500))
        .unwrap();
    assert_eq!(result.rows.len(), 100);
}

#[test]
fn the_real_limit_stops_a_slow_query_after_about_two_seconds() {
    let (vault, id) = shared(AgentAccess::Stats);
    let started = Instant::now();
    let text = invalid_text(vault.agent.run_sql(&id.to_string(), ENDLESS));
    let elapsed = started.elapsed();
    assert!(text.contains("took too long"), "{text}");
    assert!(elapsed >= SQL_TIME_LIMIT, "{elapsed:?}");
    assert!(elapsed < SQL_TIME_LIMIT * 2, "{elapsed:?}");
}

#[test]
fn a_value_over_one_megabyte_is_refused_not_built() {
    let (vault, id) = shared(AgentAccess::StatsRoutes);
    for sql in [
        "SELECT printf('%.*c', 999999999, 'x')",
        "SELECT length(randomblob(999999999))",
        "SELECT length(zeroblob(999999999))",
    ] {
        let text = invalid_text(vault.agent.run_sql(&id.to_string(), sql));
        assert!(text.contains("1 MB"), "{sql}: {text}");
    }
    // Just under the cap still works.
    let result = vault
        .agent
        .run_sql(
            &id.to_string(),
            "SELECT length(printf('%.*c', 999999, 'x'))",
        )
        .unwrap();
    assert_eq!(result.rows, vec![vec![json!(999_999)]]);
}

/// Seeds one sleep night from a synthetic JSON file row.
fn seed_sleep(vault: &Vault, id: Uuid) {
    let conn = vault.app_db(id);
    let sha = "b".repeat(64);
    conn.execute(
        "INSERT INTO files (sha256, source_name, size, status, seen_at) \
         VALUES (?1, 'sleepData.json', 10, 'imported', 0)",
        [&sha],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO sleep_nights (calendar_date, deep_sleep_s, retro, source_sha256) \
         VALUES ('2024-03-02', 5400, 0, ?1)",
        [&sha],
    )
    .unwrap();
}

#[test]
fn json_tables_are_readable_at_both_shared_levels_and_hidden_at_off() {
    for level in [AgentAccess::Stats, AgentAccess::StatsRoutes] {
        let vault = Vault::new();
        let id = vault.profile("A", level);
        seed_sleep(&vault, id);
        let result = vault
            .agent
            .run_sql(
                &id.to_string(),
                "SELECT calendar_date, deep_sleep_s FROM sleep_nights",
            )
            .unwrap();
        assert_eq!(result.rows, vec![vec![json!("2024-03-02"), json!(5400)]]);
        let joined = vault.agent.run_sql(
            &id.to_string(),
            "SELECT f.source_name FROM sleep_nights s JOIN files f ON f.sha256 = s.source_sha256",
        );
        assert!(invalid_text(joined).contains("refused"));
    }
    let vault = Vault::new();
    let hidden = vault.profile("B", AgentAccess::Off);
    seed_sleep(&vault, hidden);
    assert!(matches!(
        vault
            .agent
            .run_sql(&hidden.to_string(), "SELECT * FROM sleep_nights"),
        Err(Error::ProfileNotAvailable)
    ));
}
