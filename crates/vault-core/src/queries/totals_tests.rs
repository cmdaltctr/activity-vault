use super::*;
use crate::queries::test_support::{Seed, insert, insert_legs, new_db, triathlon_seeds, utc};

const H: i32 = 3600;

fn month(year: i32, month: u8) -> TotalsPeriod {
    TotalsPeriod::Month { year, month }
}

fn find<'a>(rows: &'a [SportTotals], sport: &str) -> &'a SportTotals {
    rows.iter().find(|r| r.sport == sport).unwrap()
}

#[test]
fn half_past_midnight_on_1_february_at_utc_plus_8_counts_in_february() {
    let (_dir, conn) = new_db();
    // 00:30 local on 1 February in UTC+8 is 16:30 UTC on 31 January.
    insert(&conn, &Seed::new("walking", utc("2019-01-31 16:30"), 8 * H));
    assert!(totals(&conn, &month(2019, 1)).unwrap().is_empty());
    let feb = totals(&conn, &month(2019, 2)).unwrap();
    assert_eq!(feb.len(), 1);
    assert_eq!(feb[0].count, 1);
}

#[test]
fn month_edges_follow_local_time_both_ways() {
    let (_dir, conn) = new_db();
    // 23:59 local on 28 February at UTC-5 is 04:59 UTC on 1 March: February.
    insert(
        &conn,
        &Seed::new("walking", utc("2019-03-01 04:59"), -5 * H),
    );
    // 00:00 local on 1 March at UTC+0: March.
    insert(&conn, &Seed::new("walking", utc("2019-03-01 00:00"), 0));
    assert_eq!(totals(&conn, &month(2019, 2)).unwrap()[0].count, 1);
    assert_eq!(totals(&conn, &month(2019, 3)).unwrap()[0].count, 1);
}

#[test]
fn sums_count_distance_moving_time_and_ascent_per_sport() {
    let (_dir, conn) = new_db();
    let mut a = Seed::new("cycling", utc("2019-02-03 08:00"), 0);
    a.distance = Some(20_000.0);
    a.moving = Some(3600.0);
    a.ascent = Some(150.0);
    let mut b = Seed::new("cycling", utc("2019-02-10 08:00"), 0);
    b.distance = Some(5_500.5);
    b.moving = Some(900.0);
    b.ascent = None;
    insert(&conn, &a);
    insert(&conn, &b);
    insert(&conn, &Seed::new("walking", utc("2019-02-11 08:00"), 0));
    // Outside the month: must not be added.
    insert(&conn, &Seed::new("cycling", utc("2019-03-01 08:00"), 0));

    let rows = totals(&conn, &month(2019, 2)).unwrap();
    let sports: Vec<&str> = rows.iter().map(|r| r.sport.as_str()).collect();
    assert_eq!(sports, ["cycling", "walking"]);
    assert_eq!(
        rows[0],
        SportTotals {
            sport: "cycling".into(),
            count: 2,
            distance: Some(25_500.5),
            moving_time: Some(4500.0),
            ascent: Some(150.0),
        }
    );
    assert_eq!(find(&rows, "walking").count, 1);
}

#[test]
fn sport_without_distance_has_time_and_count_but_no_distance_or_ascent() {
    let (_dir, conn) = new_db();
    for day in 1..=10 {
        let mut yoga = Seed::new("yoga", utc(&format!("2019-02-{day:02} 07:00")), 0);
        yoga.distance = None;
        yoga.ascent = None;
        yoga.moving = Some(1800.0);
        insert(&conn, &yoga);
    }
    let rows = totals(&conn, &month(2019, 2)).unwrap();
    let yoga = find(&rows, "yoga");
    assert_eq!(yoga.count, 10);
    assert_eq!(yoga.distance, None);
    assert_eq!(yoga.ascent, None);
    assert_eq!(yoga.moving_time, Some(18_000.0));
}

#[test]
fn year_and_range_totals_use_local_dates() {
    let (_dir, conn) = new_db();
    // Local 2019-01-01 00:30 at UTC+8.
    insert(&conn, &Seed::new("walking", utc("2018-12-31 16:30"), 8 * H));
    insert(&conn, &Seed::new("walking", utc("2019-06-15 08:00"), 0));
    // Local 2020-01-01 07:00 at UTC+8: not in 2019.
    insert(&conn, &Seed::new("walking", utc("2019-12-31 23:00"), 8 * H));

    let year = totals(&conn, &TotalsPeriod::Year { year: 2019 }).unwrap();
    assert_eq!(year[0].count, 2);
    assert_eq!(year[0].distance, Some(2000.0));

    let range = TotalsPeriod::Range {
        from: "2019-01-01".into(),
        to: "2019-01-01".into(),
    };
    assert_eq!(totals(&conn, &range).unwrap()[0].count, 1);
    let range = TotalsPeriod::Range {
        from: "2019-06-15".into(),
        to: "2020-01-01".into(),
    };
    assert_eq!(totals(&conn, &range).unwrap()[0].count, 2);
}

#[test]
fn empty_period_has_no_rows() {
    let (_dir, conn) = new_db();
    insert(&conn, &Seed::new("walking", utc("2019-02-11 08:00"), 0));
    assert!(totals(&conn, &month(2019, 4)).unwrap().is_empty());
}

#[test]
fn bad_periods_are_refused() {
    let (_dir, conn) = new_db();
    let cases = [
        month(2019, 13),
        month(2019, 0),
        TotalsPeriod::Year { year: 0 },
        TotalsPeriod::Range {
            from: "2019-02-02".into(),
            to: "2019-02-01".into(),
        },
        TotalsPeriod::Range {
            from: "yesterday".into(),
            to: "2019-02-01".into(),
        },
    ];
    for case in cases {
        assert_eq!(
            totals(&conn, &case).unwrap_err().kind(),
            "invalid_input",
            "{case:?}"
        );
    }
    assert_eq!(
        monthly_distance(&conn, 0).unwrap_err().kind(),
        "invalid_input"
    );
}

#[test]
fn monthly_distance_has_twelve_local_months_per_sport_with_distance() {
    let (_dir, conn) = new_db();
    let mut ride = Seed::new("cycling", utc("2019-01-31 16:30"), 8 * H); // local 1 Feb
    ride.distance = Some(10_000.0);
    insert(&conn, &ride);
    ride.start_utc = utc("2019-02-20 08:00");
    ride.distance = Some(2_500.0);
    insert(&conn, &ride);
    ride.start_utc = utc("2019-12-31 10:00");
    ride.distance = Some(700.0);
    insert(&conn, &ride);
    let mut walk = Seed::new("walking", utc("2019-01-05 08:00"), 0);
    walk.distance = Some(3_000.0);
    insert(&conn, &walk);
    let mut yoga = Seed::new("yoga", utc("2019-01-06 08:00"), 0);
    yoga.distance = None;
    insert(&conn, &yoga);
    // Other years are left out.
    insert(&conn, &Seed::new("walking", utc("2018-12-31 08:00"), 0));
    insert(&conn, &Seed::new("walking", utc("2020-01-01 08:00"), 0));

    let chart = monthly_distance(&conn, 2019).unwrap();
    let mut cycling = vec![0.0; 12];
    cycling[1] = 12_500.0;
    cycling[11] = 700.0;
    let mut walking = vec![0.0; 12];
    walking[0] = 3_000.0;
    assert_eq!(
        chart,
        vec![
            SportMonthlyDistance {
                sport: "cycling".into(),
                distance: cycling,
            },
            SportMonthlyDistance {
                sport: "walking".into(),
                distance: walking,
            },
        ]
    );
    assert!(monthly_distance(&conn, 2017).unwrap().is_empty());
}

#[test]
fn period_json_is_tagged_by_kind() {
    let parsed: TotalsPeriod =
        serde_json::from_str(r#"{"kind":"month","year":2026,"month":11}"#).unwrap();
    assert_eq!(parsed, month(2026, 11));
    let parsed: TotalsPeriod = serde_json::from_str(r#"{"kind":"year","year":2019}"#).unwrap();
    assert_eq!(parsed, TotalsPeriod::Year { year: 2019 });
    let parsed: TotalsPeriod =
        serde_json::from_str(r#"{"kind":"range","from":"2019-01-01","to":"2019-01-31"}"#).unwrap();
    assert_eq!(
        parsed,
        TotalsPeriod::Range {
            from: "2019-01-01".into(),
            to: "2019-01-31".into()
        }
    );
    let decl = SportTotals::decl(&ts_rs::Config::default());
    assert!(decl.contains("movingTime: number | null"), "{decl}");
}

/// A triathlon on 14 June 2026 whose transitions have a distance, as some watches record.
fn seed_triathlon(conn: &rusqlite::Connection) -> Vec<i64> {
    let mut legs = triathlon_seeds("2026-06-14");
    legs[1].distance = Some(150.0);
    legs[3].distance = Some(120.0);
    insert_legs(conn, "triathlon", &legs)
}

#[test]
fn triathlon_legs_count_in_their_own_sport_and_transitions_not_at_all() {
    let (_dir, conn) = new_db();
    seed_triathlon(&conn);
    let rows = totals(&conn, &month(2026, 6)).unwrap();
    let summary: Vec<(&str, u32, Option<f64>, Option<f64>)> = rows
        .iter()
        .map(|r| (r.sport.as_str(), r.count, r.distance, r.moving_time))
        .collect();
    assert_eq!(
        summary,
        [
            ("cycling", 1, Some(40_000.0), Some(4_200.0)),
            ("open_water", 1, Some(1_500.0), Some(1_800.0)),
            ("running", 1, Some(10_000.0), Some(2_700.0)),
        ]
    );
    for period in [
        TotalsPeriod::Year { year: 2026 },
        TotalsPeriod::Range {
            from: "2026-06-14".into(),
            to: "2026-06-14".into(),
        },
    ] {
        let sports: Vec<String> = totals(&conn, &period)
            .unwrap()
            .into_iter()
            .map(|r| r.sport)
            .collect();
        assert_eq!(sports, ["cycling", "open_water", "running"], "{period:?}");
    }
}

#[test]
fn the_monthly_chart_holds_no_transition() {
    let (_dir, conn) = new_db();
    seed_triathlon(&conn);
    let chart = monthly_distance(&conn, 2026).unwrap();
    let june: Vec<(&str, f64)> = chart
        .iter()
        .map(|s| (s.sport.as_str(), s.distance[5]))
        .collect();
    assert_eq!(
        june,
        [
            ("cycling", 40_000.0),
            ("open_water", 1_500.0),
            ("running", 10_000.0)
        ]
    );
}
