//! Multisport legs through the agent tools at "Stats only" (spec `agent-access`, task 6.2).

use super::fixture::Vault;
use super::*;
use crate::domain::MultisportKind;
use crate::queries::test_support::{
    insert_laps, insert_legs, insert_streams, streams, triathlon_seeds,
};

/// JSON keys that would carry a position or route bounds.
const POSITION_KEYS: [&str; 8] = [
    "lat",
    "lon",
    "latitude",
    "longitude",
    "bounds",
    "minLat",
    "maxLat",
    "minLon",
];

fn assert_no_position_keys(value: &serde_json::Value, what: &str) {
    match value {
        serde_json::Value::Object(map) => {
            for (key, inner) in map {
                assert!(!POSITION_KEYS.contains(&key.as_str()), "{what}: {key}");
                assert_no_position_keys(inner, what);
            }
        }
        serde_json::Value::Array(items) => {
            items.iter().for_each(|i| assert_no_position_keys(i, what));
        }
        _ => {}
    }
}

#[test]
fn stats_only_triathlon_legs_are_marked_and_the_summary_lists_legs_without_positions() {
    let vault = Vault::new();
    let id = vault.profile("A", AgentAccess::Stats);
    let legs = {
        let conn = vault.app_db(id);
        let legs = insert_legs(&conn, "triathlon", &triathlon_seeds("2026-06-14"));
        for &leg in &legs {
            insert_streams(&conn, leg, &streams(20, true));
        }
        insert_laps(&conn, legs[2], 3);
        legs
    };
    let profile = id.to_string();

    let day = ActivityFilter {
        from: Some("2026-06-14".into()),
        to: Some("2026-06-14".into()),
        ..ActivityFilter::default()
    };
    let rows = vault.agent.list_activities(&profile, &day).unwrap();
    assert_eq!(rows.len(), 5);
    for row in &rows {
        let link = row.multisport.unwrap();
        assert_eq!(
            (link.kind, link.first_leg_id, link.leg_count),
            (MultisportKind::Triathlon, legs[0], 5)
        );
    }
    assert_no_position_keys(&serde_json::to_value(&rows).unwrap(), "list");

    let ride = vault.agent.get_activity(&profile, legs[2]).unwrap();
    assert_eq!(ride.sport, "cycling");
    assert_eq!(ride.distance, Some(40_000.0));
    assert_eq!(ride.laps.len(), 3);
    assert_eq!(ride.multisport, Some(MultisportKind::Triathlon));
    let listed: Vec<(i64, u32, &str)> = ride
        .legs
        .iter()
        .map(|l| (l.id, l.session_index, l.sport.as_str()))
        .collect();
    assert_eq!(
        listed,
        [
            (legs[0], 0, "open_water"),
            (legs[1], 1, "transition"),
            (legs[2], 2, "cycling"),
            (legs[3], 3, "transition"),
            (legs[4], 4, "running"),
        ]
    );
    assert_no_position_keys(&serde_json::to_value(&ride).unwrap(), "summary");

    let june = TotalsPeriod::Month {
        year: 2026,
        month: 6,
    };
    let sports: Vec<String> = vault
        .agent
        .totals(&profile, &june)
        .unwrap()
        .into_iter()
        .map(|t| t.sport)
        .collect();
    assert_eq!(sports, ["cycling", "open_water", "running"]);
}

#[test]
fn stats_only_training_calendar_returns_every_leg_marked_without_positions() {
    let vault = Vault::new();
    let id = vault.profile("A", AgentAccess::Stats);
    let legs = {
        let conn = vault.app_db(id);
        let legs = insert_legs(&conn, "triathlon", &triathlon_seeds("2026-06-14"));
        for &leg in &legs {
            insert_streams(&conn, leg, &streams(20, true));
        }
        legs
    };

    let view = vault
        .agent
        .training_calendar(
            &id.to_string(),
            Some("2026-06-14"),
            Some("2026-06-14"),
            true,
        )
        .unwrap();
    let rows = view.activities.unwrap();
    let got: Vec<(i64, &str)> = rows.iter().map(|r| (r.id, r.sport.as_str())).collect();
    assert_eq!(
        got,
        [
            (legs[0], "open_water"),
            (legs[1], "transition"),
            (legs[2], "cycling"),
            (legs[3], "transition"),
            (legs[4], "running"),
        ]
    );
    for (index, row) in (0..).zip(&rows) {
        let link = row.multisport.unwrap();
        assert_eq!(
            (
                link.kind,
                link.first_leg_id,
                link.leg_count,
                link.session_index
            ),
            (MultisportKind::Triathlon, legs[0], 5, index)
        );
    }
    assert_no_position_keys(&serde_json::to_value(&rows).unwrap(), "calendar");
}

#[test]
fn training_calendar_keeps_only_legs_whose_own_date_is_in_the_range() {
    let vault = Vault::new();
    let id = vault.profile("A", AgentAccess::Stats);
    let legs = {
        let conn = vault.app_db(id);
        let mut seeds = triathlon_seeds("2026-06-14");
        // The bike, second transition and run start after midnight, on Monday 15 June.
        for leg in &mut seeds[2..] {
            leg.start_utc += 17 * 3600;
        }
        insert_legs(&conn, "triathlon", &seeds)
    };
    let profile = id.to_string();
    let week = |from, to| {
        let view = vault
            .agent
            .training_calendar(&profile, Some(from), Some(to), true)
            .unwrap();
        view.activities
            .unwrap()
            .iter()
            .map(|r| r.id)
            .collect::<Vec<i64>>()
    };
    assert_eq!(week("2026-06-08", "2026-06-14"), legs[..2]);
    assert_eq!(week("2026-06-15", "2026-06-21"), legs[2..]);
}
