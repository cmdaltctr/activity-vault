use super::super::records::{RecordPeriod, RecordSportGroup, get_personal_records};
use super::super::test_support::{Seed, insert, new_db};
use super::*;

fn insert_sport(
    conn: &Connection,
    sport: &'static str,
    start_utc: i64,
    distance: Option<f64>,
    moving: f64,
    ascent: Option<f64>,
    calories: Option<i64>,
) -> i64 {
    let mut seed = Seed::new(sport, start_utc, 0);
    seed.distance = distance;
    seed.moving = Some(moving);
    seed.elapsed = Some(moving);
    seed.ascent = ascent;
    let id = insert(conn, &seed);
    if let Some(kcal) = calories {
        conn.execute(
            "UPDATE activities SET calories = ?1 WHERE id = ?2",
            params![kcal, id],
        )
        .unwrap();
    }
    id
}

#[test]
fn hiking_and_walking_auto_discover_and_compute_universal_records() {
    let (_dir, conn) = new_db();
    let mon = 1_796_601_600; // 2026-12-07 00:00:00 UTC (Monday)
    let h1 = insert_sport(
        &conn,
        "hiking",
        mon + 3600,
        Some(12_500.0),
        10_800.0,
        Some(640.0),
        Some(920),
    );
    let h2 = insert_sport(
        &conn,
        "hiking",
        mon + 2 * 86_400 + 3600,
        Some(18_000.0),
        14_400.0,
        Some(420.0),
        Some(1_150),
    );
    let _w1 = insert_sport(
        &conn,
        "walking",
        mon + 86_400 + 3600,
        Some(6_000.0),
        3_600.0,
        None,
        Some(310),
    );

    let resp = get_personal_records(
        &conn,
        RecordSportGroup::Sport("hiking".into()),
        RecordPeriod::AllTime,
        "2026-12-10",
    )
    .unwrap();

    assert_eq!(
        resp.extra_tabs,
        vec![
            DynamicSportTab {
                sport: "hiking".into(),
                achieved_count: 5
            },
            DynamicSportTab {
                sport: "walking".into(),
                achieved_count: 4
            },
        ]
    );
    assert_eq!(resp.records.len(), 5);
    assert_eq!(resp.records[0].label, "Longest Hike");
    assert_eq!(resp.records[0].value, Some(18_000.0));
    assert_eq!(resp.records[0].activity_id, Some(h2));
    assert_eq!(resp.records[1].label, "Biggest Climb");
    assert_eq!(resp.records[1].value, Some(640.0));
    assert_eq!(resp.records[1].activity_id, Some(h1));
    assert_eq!(resp.records[2].label, "Longest Session");
    assert_eq!(resp.records[2].value, Some(14_400.0));
    assert_eq!(resp.records[3].label, "Most Calories");
    assert_eq!(resp.records[3].value, Some(1_150.0));
    assert_eq!(resp.records[4].label, "Most Active Week");
    assert_eq!(resp.records[4].value, Some(2.0));
}

#[test]
fn builtin_sports_are_not_duplicated_in_extra_tabs() {
    let (_dir, conn) = new_db();
    let ts = 1_796_601_600;
    insert_sport(
        &conn,
        "running",
        ts,
        Some(5_000.0),
        1_500.0,
        None,
        Some(350),
    );
    insert_sport(
        &conn,
        "cycling",
        ts + 100,
        Some(20_000.0),
        3_600.0,
        None,
        Some(600),
    );
    insert_sport(&conn, "yoga", ts + 200, None, 1_800.0, None, Some(150));

    let resp = get_personal_records(
        &conn,
        RecordSportGroup::Running,
        RecordPeriod::AllTime,
        "2026-12-10",
    )
    .unwrap();
    assert!(resp.extra_tabs.is_empty());
}
