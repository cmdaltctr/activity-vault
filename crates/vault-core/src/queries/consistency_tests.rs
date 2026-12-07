//! Task 6.4: the totals equal the sum of the filtered list (spec "Totals match the
//! activity list"), over several sports, time zones and a missing distance.
//!
//! Values are exact in binary (multiples of 0.25), so the sums match exactly whatever
//! order or method SQLite uses to add them.

use rusqlite::Connection;

use crate::queries::test_support::{Seed, insert, new_db, utc};
use crate::queries::{ActivityFilter, ActivityRow, TotalsPeriod, list_activities, totals};

const H: i32 = 3600;

/// A mixed profile: sports, offsets from UTC-8 to UTC+13, activities near month and year
/// edges, and a cycling ride with no distance.
fn seed_profile(conn: &Connection) {
    let rows: [(&str, &str, i32, Option<f64>); 15] = [
        ("cycling", "2019-01-31 16:30", 8 * H, Some(12_345.75)),
        ("cycling", "2019-02-14 09:00", 0, None),
        ("cycling", "2019-02-28 23:30", -8 * H, Some(40_000.25)),
        ("cycling", "2019-12-31 11:30", 13 * H, Some(5_000.0)),
        ("cycling", "2018-12-31 20:00", 8 * H, Some(999.0)),
        ("walking", "2019-02-01 00:10", 0, Some(3_210.0)),
        ("walking", "2019-02-28 22:00", 5 * H + 1800, Some(4_100.5)),
        ("walking", "2019-07-04 18:00", -4 * H, Some(2_000.0)),
        ("walking", "2020-01-01 02:00", -5 * H, Some(1_500.0)),
        ("yoga", "2019-02-05 07:00", 0, None),
        ("yoga", "2019-02-06 07:00", 0, None),
        ("hiking", "2019-08-10 06:00", 2 * H, Some(15_000.0)),
        ("running", "2019-02-20 06:00", H, Some(10_000.0)),
        ("running", "2020-02-20 06:00", H, Some(8_000.0)),
        ("walking", "2018-06-01 08:00", 0, Some(750.0)),
    ];
    for (i, (sport, start, offset, distance)) in rows.into_iter().enumerate() {
        let mut seed = Seed::new(sport, utc(start), offset);
        seed.distance = distance;
        seed.moving = Some(600.0 + i as f64 * 37.5);
        seed.ascent = distance.map(|d| d / 4.0);
        insert(conn, &seed);
    }
}

fn sum(rows: &[ActivityRow], value: fn(&ActivityRow) -> Option<f64>) -> Option<f64> {
    rows.iter().filter_map(value).reduce(|a, b| a + b)
}

/// Checks every sport of a period: same count and same sums as the filtered list.
fn assert_totals_match(conn: &Connection, period: &TotalsPeriod, filter: &ActivityFilter) {
    let sport_totals = totals(conn, period).unwrap();
    assert!(!sport_totals.is_empty(), "{period:?} has no activities");
    for row in &sport_totals {
        let list = list_activities(
            conn,
            &ActivityFilter {
                sport: Some(row.sport.clone()),
                ..filter.clone()
            },
        )
        .unwrap();
        let label = format!("{} {period:?}", row.sport);
        assert_eq!(row.count as usize, list.len(), "{label}");
        assert_eq!(row.distance, sum(&list, |r| r.distance), "{label}");
        assert_eq!(row.moving_time, sum(&list, |r| r.moving_time), "{label}");
        assert_eq!(row.ascent, sum(&list, |r| r.ascent), "{label}");
    }
    // No sport is missing from the totals.
    let listed = list_activities(conn, filter).unwrap();
    let counted: u32 = sport_totals.iter().map(|r| r.count).sum();
    assert_eq!(counted as usize, listed.len(), "{period:?}");
}

#[test]
fn totals_equal_the_sum_of_the_filtered_list() {
    let (_dir, conn) = new_db();
    seed_profile(&conn);
    for year in [2018, 2019, 2020] {
        let filter = ActivityFilter {
            year: Some(year),
            ..ActivityFilter::default()
        };
        assert_totals_match(&conn, &TotalsPeriod::Year { year }, &filter);
    }
    let months = [
        ("2019-02-01", "2019-02-28", 2),
        ("2019-01-01", "2019-01-31", 1),
    ];
    for (from, to, month) in months {
        let filter = ActivityFilter {
            from: Some(from.into()),
            to: Some(to.into()),
            ..ActivityFilter::default()
        };
        let period = TotalsPeriod::Month { year: 2019, month };
        assert_totals_match(&conn, &period, &filter);
        let range = TotalsPeriod::Range {
            from: from.into(),
            to: to.into(),
        };
        assert_totals_match(&conn, &range, &filter);
    }
}

#[test]
fn cycling_2019_cross_check_counts_the_ride_without_distance() {
    let (_dir, conn) = new_db();
    seed_profile(&conn);
    let cycling = totals(&conn, &TotalsPeriod::Year { year: 2019 })
        .unwrap()
        .into_iter()
        .find(|r| r.sport == "cycling")
        .unwrap();
    // Local 2019: 1 Feb (UTC+8), 14 Feb, 28 Feb (UTC-8), 31 Dec 11:30 UTC is 1 Jan 2020 at
    // UTC+13 (left out), and 31 Dec 2018 20:00 UTC is 1 Jan 2019 at UTC+8 (counted).
    assert_eq!(cycling.count, 4);
    assert_eq!(cycling.distance, Some(12_345.75 + 40_000.25 + 999.0));
}
