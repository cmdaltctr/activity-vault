//! Unit tests for local-date calendar queries (task 2.2, design D6).

use rusqlite::{Connection, params};
use ts_rs::TS;

use super::*;
use crate::domain::MultisportKind;
use crate::queries::test_support::{
    Seed, insert, insert_legs, insert_streams, new_db, streams, triathlon_seeds, utc,
};

const H: i32 = 3600;

fn set_calories(conn: &Connection, id: i64, calories: Option<u32>) {
    conn.execute(
        "UPDATE activities SET calories = ?1 WHERE id = ?2",
        params![calories, id],
    )
    .unwrap();
}

#[test]
fn list_calendar_activities_filters_inclusively_orders_chronologically_and_maps_fields() {
    let (_dir, conn) = new_db();

    // Outside before: 2026-01-31 23:30 local (UTC+0).
    let before = Seed::new("walking", utc("2026-01-31 23:30"), 0);
    insert(&conn, &before);

    // Inside on 2026-02-01 via UTC+8 (2026-01-31 16:30 UTC -> 2026-02-01 00:30 local).
    let mut s1 = Seed::new("running", utc("2026-01-31 16:30"), 8 * H);
    s1.sub_sport = Some("trail");
    s1.distance = Some(8_500.0);
    s1.moving = Some(2_700.5);
    s1.elapsed = Some(2_800.0);
    let id1 = insert(&conn, &s1);
    set_calories(&conn, id1, Some(620));
    insert_streams(&conn, id1, &streams(5, true));

    // Two activities on 2026-02-15 with identical start_time_utc to verify id ASC tie-break.
    let mut s2 = Seed::new("yoga", utc("2026-02-15 08:00"), 0);
    s2.distance = None;
    s2.moving = Some(1_800.0);
    s2.elapsed = Some(1_800.0);
    let id2 = insert(&conn, &s2);
    set_calories(&conn, id2, None);

    let mut s3 = Seed::new("cycling", utc("2026-02-15 08:00"), 0);
    s3.distance = Some(25_000.0);
    let id3 = insert(&conn, &s3);
    set_calories(&conn, id3, Some(740));

    // Inside on 2026-02-28 via UTC-5 (2026-03-01 04:00 UTC -> 2026-02-28 23:00 local).
    let s4 = Seed::new("hiking", utc("2026-03-01 04:00"), -5 * H);
    let id4 = insert(&conn, &s4);
    set_calories(&conn, id4, Some(410));

    // Outside after: 2026-03-01 00:00 local.
    let after = Seed::new("running", utc("2026-03-01 00:00"), 0);
    insert(&conn, &after);

    let rows = list_calendar_activities(&conn, "2026-02-01", "2026-02-28").unwrap();
    let ids: Vec<i64> = rows.iter().map(|r| r.id).collect();
    assert_eq!(ids, vec![id1, id2, id3, id4]);

    assert_eq!(
        rows[0],
        CalendarActivityRow {
            id: id1,
            local_date: "2026-02-01".into(),
            start_time_utc: utc("2026-01-31 16:30"),
            utc_offset_s: 8 * H,
            sport: "running".into(),
            sub_sport: Some("trail".into()),
            distance: Some(8_500.0),
            moving_time: Some(2_700.5),
            elapsed_time: Some(2_800.0),
            calories: Some(620),
            multisport: None,
        }
    );
    assert_eq!(rows[1].local_date, "2026-02-15");
    assert_eq!(rows[1].distance, None);
    assert_eq!(rows[1].calories, None);
    assert_eq!(rows[2].local_date, "2026-02-15");
    assert_eq!(rows[3].local_date, "2026-02-28");

    // Privacy check: serialised JSON holds no GPS coordinates or route bounds.
    let json = serde_json::to_value(&rows[0]).unwrap();
    let obj = json.as_object().unwrap();
    for forbidden in [
        "lat", "lon", "minLat", "maxLat", "minLon", "maxLon", "streams",
    ] {
        assert!(!obj.contains_key(forbidden), "unexpected key {forbidden}");
    }
}

#[test]
fn list_calendar_activities_single_day_and_validation_errors() {
    let (_dir, conn) = new_db();
    let id = insert(&conn, &Seed::new("running", utc("2026-05-10 12:00"), 0));

    let rows = list_calendar_activities(&conn, "2026-05-10", "2026-05-10").unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].id, id);

    assert!(
        list_calendar_activities(&conn, "2026-05-11", "2026-05-11")
            .unwrap()
            .is_empty()
    );

    for (start, end) in [
        ("2026-05-11", "2026-05-10"),
        ("2026-02-29", "2026-03-01"),
        ("bad", "2026-05-10"),
        ("2026-05-10", "2026-13-01"),
    ] {
        assert_eq!(
            list_calendar_activities(&conn, start, end)
                .unwrap_err()
                .kind(),
            "invalid_input",
            "{start}..{end}"
        );
    }
}

#[test]
fn get_calendar_year_days_groups_local_dates_and_deduplicates_sports_in_start_order() {
    let (_dir, conn) = new_db();
    assert!(get_calendar_year_days(&conn, 2019).unwrap().is_empty());

    // Local 2019-01-01 via UTC+8 (2018-12-31 20:00 UTC): included in 2019.
    insert(&conn, &Seed::new("cycling", utc("2018-12-31 20:00"), 8 * H));
    // Local 2018-12-31 (2018-12-31 20:00 UTC+0): excluded from 2019.
    insert(&conn, &Seed::new("walking", utc("2018-12-31 20:00"), 0));

    // Three activities on 2019-06-15: running, cycling, running -> count 3, sports [running, cycling].
    insert(&conn, &Seed::new("running", utc("2019-06-15 06:00"), 0));
    insert(&conn, &Seed::new("cycling", utc("2019-06-15 12:00"), 0));
    insert(&conn, &Seed::new("running", utc("2019-06-15 18:00"), 0));

    // Local 2019-12-31 via UTC-5 (2020-01-01 02:00 UTC): included in 2019.
    insert(&conn, &Seed::new("hiking", utc("2020-01-01 02:00"), -5 * H));
    // Local 2020-01-01 via UTC+13 (2019-12-31 11:30 UTC): excluded from 2019.
    insert(&conn, &Seed::new("yoga", utc("2019-12-31 11:30"), 13 * H));

    let days = get_calendar_year_days(&conn, 2019).unwrap();
    assert_eq!(
        days,
        vec![
            CalendarYearDay {
                local_date: "2019-01-01".into(),
                activity_count: 1,
                sports: vec!["cycling".into()],
            },
            CalendarYearDay {
                local_date: "2019-06-15".into(),
                activity_count: 3,
                sports: vec!["running".into(), "cycling".into()],
            },
            CalendarYearDay {
                local_date: "2019-12-31".into(),
                activity_count: 1,
                sports: vec!["hiking".into()],
            },
        ]
    );

    for bad_year in [0, -1, 10_000] {
        assert_eq!(
            get_calendar_year_days(&conn, bad_year).unwrap_err().kind(),
            "invalid_input",
            "{bad_year}"
        );
    }
}

#[test]
fn calendar_types_export_clean_typescript_without_bigint() {
    let cfg = ts_rs::Config::default();
    let row_decl = CalendarActivityRow::decl(&cfg);
    assert!(!row_decl.contains("bigint"), "{row_decl}");
    assert!(row_decl.contains("localDate: string"), "{row_decl}");
    assert!(row_decl.contains("startTimeUtc: number"), "{row_decl}");
    assert!(row_decl.contains("calories: number | null"), "{row_decl}");

    let day_decl = CalendarYearDay::decl(&cfg);
    assert!(!day_decl.contains("bigint"), "{day_decl}");
    assert!(day_decl.contains("localDate: string"), "{day_decl}");
    assert!(day_decl.contains("activityCount: number"), "{day_decl}");
}

#[test]
fn calendar_leg_rows_carry_their_multisport_ref_and_single_rows_none() {
    let (_dir, conn) = new_db();
    let lone = insert(&conn, &Seed::new("running", utc("2026-06-13 07:00"), 0));
    let legs = insert_legs(&conn, "triathlon", &triathlon_seeds("2026-06-14"));

    let rows = list_calendar_activities(&conn, "2026-06-01", "2026-06-30").unwrap();
    let ids: Vec<i64> = rows.iter().map(|r| r.id).collect();
    assert_eq!(ids, [&[lone][..], &legs[..]].concat());
    assert_eq!(rows[0].multisport, None);
    for (index, row) in (0..).zip(&rows[1..]) {
        assert_eq!(
            row.multisport,
            Some(MultisportRef {
                kind: MultisportKind::Triathlon,
                first_leg_id: legs[0],
                leg_count: 5,
                session_index: index,
            })
        );
    }
    // A date range that cuts the race keeps the full leg count.
    let mut late = triathlon_seeds("2026-07-31");
    late[4].start_utc = utc("2026-08-01 00:30");
    let cut = insert_legs(&conn, "triathlon", &late);
    let august = list_calendar_activities(&conn, "2026-08-01", "2026-08-31").unwrap();
    assert_eq!(august.len(), 1);
    let run = august[0].multisport.unwrap();
    assert_eq!(
        (run.first_leg_id, run.leg_count, run.session_index),
        (cut[0], 5, 4)
    );
}

#[test]
fn calendar_year_days_count_a_multisport_file_once_and_hold_no_transition() {
    let (_dir, conn) = new_db();
    insert_legs(&conn, "triathlon", &triathlon_seeds("2026-06-14"));
    insert(&conn, &Seed::new("running", utc("2026-06-14 18:00"), 0));
    insert(&conn, &Seed::new("running", utc("2026-06-14 19:00"), 0));
    // A second multisport file on the same day counts once more.
    insert_legs(&conn, "duathlon", &triathlon_seeds("2026-06-14")[2..]);
    let days = get_calendar_year_days(&conn, 2026).unwrap();
    assert_eq!(
        days,
        vec![CalendarYearDay {
            local_date: "2026-06-14".into(),
            activity_count: 4,
            sports: vec!["open_water".into(), "cycling".into(), "running".into()],
        }]
    );
}

#[test]
fn a_race_over_midnight_counts_once_on_each_of_its_days() {
    let (_dir, conn) = new_db();
    insert_cross_week_triathlon(&conn);
    let days = get_calendar_year_days(&conn, 2026).unwrap();
    let got: Vec<(&str, u32, Vec<&str>)> = days
        .iter()
        .map(|d| {
            let sports = d.sports.iter().map(String::as_str).collect();
            (d.local_date.as_str(), d.activity_count, sports)
        })
        .collect();
    assert_eq!(
        got,
        [
            ("2026-06-14", 1, vec!["open_water"]),
            ("2026-06-15", 1, vec!["cycling", "running"]),
        ]
    );
}

#[test]
fn calendar_row_bindings_carry_the_multisport_ref_without_positions() {
    let decl = MultisportRef::decl(&ts_rs::Config::default());
    assert!(!decl.contains("bigint"), "{decl}");
    let row = CalendarActivityRow::decl(&ts_rs::Config::default());
    assert!(row.contains("multisport: MultisportRef | null"), "{row}");
    assert!(!row.contains("lat"), "{row}");
}

/// A triathlon at UTC+2 that starts on Sunday 14 June 2026 at 23:30 local: the swim and the
/// first transition are on Sunday, the bike, second transition and run on Monday.
fn insert_cross_week_triathlon(conn: &Connection) -> Vec<i64> {
    let mut legs = triathlon_seeds("2026-06-14");
    let starts = ["21:30", "21:58", "22:05", "23:20", "23:25"];
    for (leg, start) in legs.iter_mut().zip(starts) {
        leg.start_utc = utc(&format!("2026-06-14 {start}"));
        leg.offset = 2 * H;
    }
    insert_legs(conn, "triathlon", &legs)
}

#[test]
fn whole_files_return_every_leg_of_a_race_that_crosses_the_range_edge() {
    let (_dir, conn) = new_db();
    let before = insert(&conn, &Seed::new("running", utc("2026-06-07 09:00"), 0));
    let sunday = insert(&conn, &Seed::new("cycling", utc("2026-06-14 06:00"), 0));
    let legs = insert_cross_week_triathlon(&conn);
    // Exactly at local midnight between the two weeks: in the second week only.
    let monday = insert(&conn, &Seed::new("walking", utc("2026-06-15 00:00"), 0));
    let after = insert(&conn, &Seed::new("running", utc("2026-06-22 09:00"), 0));
    // Multisport files wholly outside both weeks: none of their legs come back.
    insert_legs(&conn, "duathlon", &triathlon_seeds("2026-06-07")[..3]);
    insert_legs(&conn, "duathlon", &triathlon_seeds("2026-06-22")[..3]);

    let dates = [
        "2026-06-14",
        "2026-06-14",
        "2026-06-15",
        "2026-06-15",
        "2026-06-15",
    ];
    for (start, end, want) in [
        (
            "2026-06-08",
            "2026-06-14",
            [&[sunday][..], &legs[..]].concat(),
        ),
        (
            "2026-06-15",
            "2026-06-21",
            [&legs[..], &[monday][..]].concat(),
        ),
    ] {
        let rows = list_calendar_activities_whole_files(&conn, start, end).unwrap();
        let got: Vec<i64> = rows.iter().map(|r| r.id).collect();
        assert_eq!(got, want, "{start}");
        assert!(!got.contains(&before) && !got.contains(&after), "{start}");
        let leg_dates: Vec<&str> = rows
            .iter()
            .filter(|r| r.multisport.is_some())
            .map(|r| r.local_date.as_str())
            .collect();
        assert_eq!(leg_dates, dates, "{start}");
    }

    // The rows are in start order, with no duplicate when every leg is in the range.
    let both = list_calendar_activities_whole_files(&conn, "2026-06-08", "2026-06-21").unwrap();
    let ids: Vec<i64> = both.iter().map(|r| r.id).collect();
    assert_eq!(ids, [&[sunday][..], &legs[..], &[monday][..]].concat());

    // The plain query keeps only rows whose own local date is in the range.
    let plain = list_calendar_activities(&conn, "2026-06-15", "2026-06-21").unwrap();
    let ids: Vec<i64> = plain.iter().map(|r| r.id).collect();
    assert_eq!(ids, [legs[2], legs[3], legs[4], monday]);
}
