use super::*;
use crate::queries::test_support::{Seed, insert, new_db, utc};

const H: i32 = 3600;

fn ids(rows: &[ActivityRow]) -> Vec<i64> {
    rows.iter().map(|r| r.id).collect()
}

fn filter() -> ActivityFilter {
    ActivityFilter::default()
}

#[test]
fn empty_profile_lists_nothing() {
    let (_dir, conn) = new_db();
    assert!(list_activities(&conn, &filter()).unwrap().is_empty());
    assert!(list_sports(&conn).unwrap().is_empty());
    assert!(list_years(&conn).unwrap().is_empty());
}

#[test]
fn lists_every_activity_newest_first_with_all_row_fields() {
    let (_dir, conn) = new_db();
    let old = insert(&conn, &Seed::new("walking", utc("2019-03-01 08:00"), 0));
    let mut seed = Seed::new("cycling", utc("2020-05-01 08:00"), 2 * H);
    seed.sub_sport = Some("road");
    seed.distance = Some(12_345.0);
    seed.moving = Some(1800.0);
    seed.elapsed = Some(2000.0);
    seed.ascent = Some(55.5);
    seed.avg_hr = Some(141);
    let new = insert(&conn, &seed);
    let mid = insert(&conn, &Seed::new("running", utc("2019-07-01 08:00"), 0));

    let rows = list_activities(&conn, &filter()).unwrap();
    assert_eq!(ids(&rows), vec![new, mid, old]);
    assert_eq!(
        rows[0],
        ActivityRow {
            id: new,
            start_time_utc: utc("2020-05-01 08:00"),
            utc_offset_s: 2 * H,
            sport: "cycling".into(),
            sub_sport: Some("road".into()),
            distance: Some(12_345.0),
            moving_time: Some(1800.0),
            elapsed_time: Some(2000.0),
            avg_heart_rate: Some(141),
            ascent: Some(55.5),
        }
    );
}

#[test]
fn newest_first_uses_the_start_instant_not_the_local_clock() {
    let (_dir, conn) = new_db();
    // 10:00 UTC at UTC-8 is 02:00 local; 09:00 UTC at UTC+8 is 17:00 local.
    let later_instant = insert(
        &conn,
        &Seed::new("walking", utc("2019-03-01 10:00"), -8 * H),
    );
    let earlier_instant = insert(&conn, &Seed::new("walking", utc("2019-03-01 09:00"), 8 * H));
    let rows = list_activities(&conn, &filter()).unwrap();
    assert_eq!(ids(&rows), vec![later_instant, earlier_instant]);
}

#[test]
fn missing_values_stay_missing() {
    let (_dir, conn) = new_db();
    let mut yoga = Seed::new("yoga", utc("2019-03-01 08:00"), 0);
    yoga.distance = None;
    yoga.avg_hr = None;
    yoga.ascent = None;
    insert(&conn, &yoga);
    let row = &list_activities(&conn, &filter()).unwrap()[0];
    assert_eq!(row.distance, None);
    assert_eq!(row.avg_heart_rate, None);
    assert_eq!(row.ascent, None);
    assert_eq!(row.sub_sport, None);
}

#[test]
fn sport_filter_returns_only_that_sport() {
    let (_dir, conn) = new_db();
    let c1 = insert(&conn, &Seed::new("cycling", utc("2019-03-01 08:00"), 0));
    insert(&conn, &Seed::new("walking", utc("2019-03-02 08:00"), 0));
    let c2 = insert(&conn, &Seed::new("cycling", utc("2019-03-03 08:00"), 0));
    let only = ActivityFilter {
        sport: Some("cycling".into()),
        ..filter()
    };
    assert_eq!(ids(&list_activities(&conn, &only).unwrap()), vec![c2, c1]);
    let none = ActivityFilter {
        sport: Some("rowing".into()),
        ..filter()
    };
    assert!(list_activities(&conn, &none).unwrap().is_empty());
}

#[test]
fn year_filter_uses_local_start_time() {
    let (_dir, conn) = new_db();
    // 2018-12-31 16:30 UTC is 2019-01-01 00:30 at UTC+8: local year 2019.
    let new_year = insert(&conn, &Seed::new("walking", utc("2018-12-31 16:30"), 8 * H));
    // 2020-01-01 03:00 UTC is 2019-12-31 22:00 at UTC-5: local year 2019.
    let eve = insert(
        &conn,
        &Seed::new("walking", utc("2020-01-01 03:00"), -5 * H),
    );
    // 2019-12-31 23:00 UTC is 2020-01-01 07:00 at UTC+8: local year 2020.
    let next = insert(&conn, &Seed::new("walking", utc("2019-12-31 23:00"), 8 * H));
    let y2019 = ActivityFilter {
        year: Some(2019),
        ..filter()
    };
    assert_eq!(
        ids(&list_activities(&conn, &y2019).unwrap()),
        vec![eve, new_year]
    );
    let y2020 = ActivityFilter {
        year: Some(2020),
        ..filter()
    };
    assert_eq!(ids(&list_activities(&conn, &y2020).unwrap()), vec![next]);
}

#[test]
fn date_range_includes_both_end_days_in_local_time() {
    let (_dir, conn) = new_db();
    let before = insert(&conn, &Seed::new("walking", utc("2019-02-28 23:59"), 0));
    let first = insert(&conn, &Seed::new("walking", utc("2019-03-01 00:00"), 0));
    // 2019-03-03 23:30 local at UTC+1 (22:30 UTC): still on the last day.
    let last = insert(&conn, &Seed::new("walking", utc("2019-03-03 22:30"), H));
    // 2019-03-03 23:30 UTC is 2019-03-04 00:30 at UTC+1: after the range.
    let after = insert(&conn, &Seed::new("walking", utc("2019-03-03 23:30"), H));
    let range = ActivityFilter {
        from: Some("2019-03-01".into()),
        to: Some("2019-03-03".into()),
        ..filter()
    };
    assert_eq!(
        ids(&list_activities(&conn, &range).unwrap()),
        vec![last, first]
    );

    let from_only = ActivityFilter {
        from: Some("2019-03-01".into()),
        ..filter()
    };
    assert_eq!(
        ids(&list_activities(&conn, &from_only).unwrap()),
        vec![after, last, first]
    );
    let to_only = ActivityFilter {
        to: Some("2019-02-28".into()),
        ..filter()
    };
    assert_eq!(
        ids(&list_activities(&conn, &to_only).unwrap()),
        vec![before]
    );
}

#[test]
fn filters_combine_with_and() {
    let (_dir, conn) = new_db();
    insert(&conn, &Seed::new("cycling", utc("2018-12-30 08:00"), 0));
    let hit = insert(&conn, &Seed::new("cycling", utc("2019-01-02 08:00"), 0));
    insert(&conn, &Seed::new("walking", utc("2019-01-02 09:00"), 0));
    insert(&conn, &Seed::new("cycling", utc("2019-02-15 08:00"), 0));
    let all = ActivityFilter {
        sport: Some("cycling".into()),
        year: Some(2019),
        from: Some("2018-12-01".into()),
        to: Some("2019-01-31".into()),
    };
    assert_eq!(ids(&list_activities(&conn, &all).unwrap()), vec![hit]);
}

#[test]
fn bad_filters_are_refused() {
    let (_dir, conn) = new_db();
    let cases = [
        ActivityFilter {
            year: Some(0),
            ..filter()
        },
        ActivityFilter {
            from: Some("2019-13-01".into()),
            ..filter()
        },
        ActivityFilter {
            from: Some("2019-03-02".into()),
            to: Some("2019-03-01".into()),
            ..filter()
        },
    ];
    for case in cases {
        let err = list_activities(&conn, &case).unwrap_err();
        assert_eq!(err.kind(), "invalid_input", "{case:?}");
    }
}

#[test]
fn sports_and_years_list_only_values_that_exist() {
    let (_dir, conn) = new_db();
    insert(&conn, &Seed::new("walking", utc("2019-03-01 08:00"), 0));
    insert(&conn, &Seed::new("cycling", utc("2017-03-01 08:00"), 0));
    insert(&conn, &Seed::new("walking", utc("2017-04-01 08:00"), 0));
    // Local year 2021 although UTC is still 2020.
    insert(&conn, &Seed::new("yoga", utc("2020-12-31 20:00"), 8 * H));
    assert_eq!(list_sports(&conn).unwrap(), ["cycling", "walking", "yoga"]);
    assert_eq!(list_years(&conn).unwrap(), [2021, 2019, 2017]);
}

#[test]
fn filter_json_is_camel_case_with_optional_fields() {
    let parsed: ActivityFilter = serde_json::from_str(r#"{"sport":"cycling"}"#).unwrap();
    assert_eq!(parsed.sport.as_deref(), Some("cycling"));
    assert_eq!(parsed.year, None);
    let empty: ActivityFilter = serde_json::from_str("{}").unwrap();
    assert_eq!(empty, ActivityFilter::default());
    let cfg = ts_rs::Config::default();
    let decl = ActivityRow::decl(&cfg);
    assert!(decl.contains("startTimeUtc: number"), "{decl}");
    assert!(decl.contains("id: number"), "{decl}");
    assert!(!decl.contains("bigint"), "{decl}");
}
