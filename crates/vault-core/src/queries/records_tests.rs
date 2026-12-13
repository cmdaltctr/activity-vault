use rusqlite::params;

use super::*;
use crate::queries::test_support::{Seed, insert, insert_legs, new_db, triathlon_seeds, utc};

fn insert_effort(
    conn: &Connection,
    activity_id: i64,
    sport_group: &str,
    category: &str,
    duration_s: Option<f64>,
    distance_m: Option<f64>,
    value: f64,
) {
    conn.execute(
        "INSERT INTO activity_efforts (activity_id, sport_group, category, duration_s, distance_m, value) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![activity_id, sport_group, category, duration_s, distance_m, value],
    )
    .unwrap();
}

#[test]
fn returns_all_canonical_categories_with_null_for_unachieved() {
    let (_dir, conn) = new_db();
    let res = get_personal_records(
        &conn,
        RecordSportGroup::Running,
        RecordPeriod::AllTime,
        "2026-12-07",
    )
    .unwrap();
    let categories: Vec<&str> = res.records.iter().map(|r| r.category.as_str()).collect();
    assert_eq!(
        categories,
        [
            "1k",
            "1mi",
            "5k",
            "10k",
            "half_marathon",
            "marathon",
            "longest_run"
        ]
    );
    assert!(res.records.iter().all(|r| r.value.is_none()));
    assert_eq!(res.tab_counts, PersonalRecordTabCounts::default());
}

#[test]
fn selects_lowest_time_for_distance_records_and_highest_for_longest_and_climb() {
    let (_dir, conn) = new_db();
    let slow = insert(&conn, &Seed::new("running", utc("2026-10-01 08:00"), 0));
    let fast = insert(&conn, &Seed::new("running", utc("2026-11-15 08:00"), 0));
    insert_effort(
        &conn,
        slow,
        "running",
        "5k",
        Some(1500.0),
        Some(5000.0),
        1500.0,
    );
    insert_effort(
        &conn,
        fast,
        "running",
        "5k",
        Some(1250.0),
        Some(5000.0),
        1250.0,
    );
    insert_effort(
        &conn,
        slow,
        "running",
        "longest_run",
        Some(3600.0),
        Some(12000.0),
        12000.0,
    );
    insert_effort(
        &conn,
        fast,
        "running",
        "longest_run",
        Some(2400.0),
        Some(8000.0),
        8000.0,
    );

    let ride = insert(&conn, &Seed::new("cycling", utc("2026-11-20 09:00"), 0));
    insert_effort(&conn, ride, "cycling", "biggest_climb", None, None, 850.0);

    let res = get_personal_records(
        &conn,
        RecordSportGroup::Running,
        RecordPeriod::AllTime,
        "2026-12-07",
    )
    .unwrap();
    assert_eq!(res.tab_counts.running, 2);
    assert_eq!(res.tab_counts.cycling, 1);

    let five_k = res.records.iter().find(|r| r.category == "5k").unwrap();
    assert_eq!(five_k.value, Some(1250.0));
    assert_eq!(five_k.activity_id, Some(fast));
    assert_eq!(five_k.local_date.as_deref(), Some("2026-11-15"));
    assert!((five_k.pace_speed_mps.unwrap() - 4.0).abs() < 1e-6);

    let longest = res
        .records
        .iter()
        .find(|r| r.category == "longest_run")
        .unwrap();
    assert_eq!(longest.value, Some(12000.0));
    assert_eq!(longest.activity_id, Some(slow));
    assert_eq!(longest.unit, RecordUnit::DistanceKm);
}

#[test]
fn period_filters_use_local_date_and_exclude_older_efforts() {
    let (_dir, conn) = new_db();
    // 2026-01-10 is > 6 months before 2026-12-07, but within 1 year.
    let old_fast = insert(&conn, &Seed::new("running", utc("2026-01-10 08:00"), 0));
    let recent = insert(&conn, &Seed::new("running", utc("2026-11-01 08:00"), 0));
    insert_effort(
        &conn,
        old_fast,
        "running",
        "1k",
        Some(200.0),
        Some(1000.0),
        200.0,
    );
    insert_effort(
        &conn,
        recent,
        "running",
        "1k",
        Some(240.0),
        Some(1000.0),
        240.0,
    );

    let w12 = get_personal_records(
        &conn,
        RecordSportGroup::Running,
        RecordPeriod::Weeks12,
        "2026-12-07",
    )
    .unwrap();
    let y1 = get_personal_records(
        &conn,
        RecordSportGroup::Running,
        RecordPeriod::Year1,
        "2026-12-07",
    )
    .unwrap();
    assert_eq!(w12.records[0].value, Some(240.0));
    assert_eq!(y1.records[0].value, Some(200.0));
}

#[test]
fn step_records_use_monitoring_days_and_fall_back_to_activities_when_empty() {
    let (_dir, conn) = new_db();
    // Fallback from activities when monitoring_days is empty.
    let a1 = insert(&conn, &Seed::new("walking", utc("2026-11-30 10:00"), 0));
    let a2 = insert(&conn, &Seed::new("running", utc("2026-12-01 10:00"), 0));
    let a3 = insert(&conn, &Seed::new("walking", utc("2026-12-02 10:00"), 0));
    conn.execute("UPDATE activities SET steps = 4000 WHERE id = ?1", [a1])
        .unwrap();
    conn.execute("UPDATE activities SET steps = 7000 WHERE id = ?1", [a2])
        .unwrap();
    conn.execute("UPDATE activities SET steps = 5000 WHERE id = ?1", [a3])
        .unwrap();

    let fallback = get_personal_records(
        &conn,
        RecordSportGroup::Steps,
        RecordPeriod::Weeks12,
        "2026-12-07",
    )
    .unwrap();
    assert_eq!(fallback.tab_counts.steps, 4);
    assert_eq!(fallback.records[0].value, Some(7000.0)); // most_steps_day
    assert_eq!(fallback.records[1].value, Some(16000.0)); // most_steps_week (Mon Nov 30..Wed Dec 2)
    assert_eq!(fallback.records[2].value, Some(12000.0)); // most_steps_month (Dec)
    assert_eq!(fallback.records[3].value, Some(3.0)); // longest_streak

    // Once monitoring_days has rows on other dates (plus a same-day activity on Dec 4),
    // dates merge cleanly via MAX per day without hiding activity-only dates or double-counting.
    let a4 = insert(&conn, &Seed::new("running", utc("2026-12-04 09:00"), 0));
    conn.execute("UPDATE activities SET steps = 6000 WHERE id = ?1", [a4])
        .unwrap();
    conn.execute(
        "INSERT INTO monitoring_days (local_date, steps) VALUES ('2026-12-04', 15000), ('2026-12-05', 12000)",
        [],
    )
    .unwrap();
    let mon = get_personal_records(
        &conn,
        RecordSportGroup::Steps,
        RecordPeriod::Weeks12,
        "2026-12-07",
    )
    .unwrap();
    assert_eq!(mon.records[0].value, Some(15000.0)); // Dec 4 MAX(15000, 6000)
    assert_eq!(mon.records[1].value, Some(43000.0)); // Nov 30..Dec 5 merged without double-counting Dec 4
    assert_eq!(mon.records[2].value, Some(39000.0)); // Dec 1, 2, 4, 5 merged
    assert_eq!(mon.records[3].value, Some(3.0)); // Nov 30..Dec 2 streak preserved
}

#[test]
fn invalid_reference_date_is_refused() {
    let (_dir, conn) = new_db();
    let err = get_personal_records(
        &conn,
        RecordSportGroup::Running,
        RecordPeriod::Weeks12,
        "bad-date",
    )
    .unwrap_err();
    assert_eq!(err.kind(), "invalid_input");
}

#[test]
fn personal_record_bindings_emit_no_bigint() {
    let cfg = ts_rs::Config::default();
    for decl in [
        PersonalRecordsResponse::decl(&cfg),
        PersonalRecordRow::decl(&cfg),
        PersonalRecordTabCounts::decl(&cfg),
    ] {
        assert!(!decl.contains("bigint"), "{decl}");
    }
}

#[test]
fn transition_legs_get_no_tab_and_the_run_leg_holds_the_running_record() {
    let (_dir, conn) = new_db();
    let legs = insert_legs(&conn, "triathlon", &triathlon_seeds("2026-06-14"));
    let slower = insert(&conn, &Seed::new("running", utc("2026-06-01 08:00"), 0));
    insert_effort(
        &conn,
        slower,
        "running",
        "5k",
        Some(1_500.0),
        Some(5_000.0),
        1_500.0,
    );
    insert_effort(
        &conn,
        legs[4],
        "running",
        "5k",
        Some(1_320.0),
        Some(5_000.0),
        1_320.0,
    );

    let res = get_personal_records(
        &conn,
        RecordSportGroup::Running,
        RecordPeriod::AllTime,
        "2026-12-07",
    )
    .unwrap();
    let five_k = res.records.iter().find(|r| r.category == "5k").unwrap();
    assert_eq!(five_k.activity_id, Some(legs[4]));
    assert_eq!(five_k.value, Some(1_320.0));
    assert_eq!(res.tab_counts.running, 1);

    let tabs: Vec<&str> = res.extra_tabs.iter().map(|t| t.sport.as_str()).collect();
    assert_eq!(tabs, ["open_water"]);
}

#[test]
fn transition_by_name_returns_no_record_values() {
    let (_dir, conn) = new_db();
    let mut seeds = triathlon_seeds("2026-06-14");
    // Give the transitions every value a record reads, so each query must leave them out.
    for leg in [1, 3] {
        seeds[leg].distance = Some(150.0);
        seeds[leg].ascent = Some(4.0);
    }
    let legs = insert_legs(&conn, "triathlon", &seeds);
    for leg in [legs[1], legs[3]] {
        conn.execute("UPDATE activities SET calories = 25 WHERE id = ?1", [leg])
            .unwrap();
    }

    let res = get_personal_records(
        &conn,
        RecordSportGroup::Sport("transition".into()),
        RecordPeriod::AllTime,
        "2026-12-07",
    )
    .unwrap();
    assert_eq!(res.records.len(), 5);
    for row in &res.records {
        assert_eq!(
            (row.value, row.activity_id, row.local_date.as_deref()),
            (None, None, None),
            "{}",
            row.category
        );
    }
}
