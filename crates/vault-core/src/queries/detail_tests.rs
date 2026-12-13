use rusqlite::params;

use super::*;
use crate::queries::test_support::{
    Seed, insert, insert_laps, insert_legs, insert_streams, new_db, streams, triathlon_seeds, utc,
};

#[test]
fn summary_has_every_stored_field_and_the_device_product() {
    let (_dir, conn) = new_db();
    let mut seed = Seed::new("lap_swimming", utc("2019-03-01 08:00"), 3600);
    seed.sub_sport = Some("lap_swimming");
    seed.distance = Some(630.0);
    let id = insert(&conn, &seed);
    conn.execute(
        "UPDATE activities SET offset_estimated = 1, timer_time = 605.0, descent = 4.5, \
         min_altitude = 12.0, max_altitude = 24.5, max_heart_rate = 171, calories = 321, \
         avg_speed = 0.9, max_speed = 1.4, avg_cadence = 32, max_cadence = 40, steps = 500, \
         avg_power = 210, max_power = 315, aerobic_training_effect = 3.2, \
         anaerobic_training_effect = 1.1, pool_length = 30.0, num_lengths = 21 \
         WHERE id = ?1",
        [id],
    )
    .unwrap();
    let detail = get_activity(&conn, id).unwrap();
    assert_eq!(
        detail,
        ActivityDetail {
            id,
            sport: "lap_swimming".into(),
            sub_sport: Some("lap_swimming".into()),
            start_time_utc: utc("2019-03-01 08:00"),
            utc_offset_s: 3600,
            offset_estimated: true,
            distance: Some(630.0),
            elapsed_time: Some(660.0),
            moving_time: Some(600.0),
            timer_time: Some(605.0),
            ascent: Some(10.0),
            descent: Some(4.5),
            min_altitude: Some(12.0),
            max_altitude: Some(24.5),
            avg_heart_rate: Some(120),
            max_heart_rate: Some(171),
            calories: Some(321),
            avg_speed: Some(0.9),
            max_speed: Some(1.4),
            avg_cadence: Some(32),
            max_cadence: Some(40),
            steps: Some(500),
            avg_power: Some(210),
            max_power: Some(315),
            aerobic_training_effect: Some(3.2),
            anaerobic_training_effect: Some(1.1),
            hr_zones: None,
            pool_length: Some(30.0),
            num_lengths: Some(21),
            device_product: Some("fenix3_hr".into()),
            has_positions: false,
            laps: Vec::new(),
            multisport: None,
            legs: vec![ActivityLeg {
                id,
                session_index: 0,
                sport: "lap_swimming".into(),
            }],
        }
    );
}

#[test]
fn laps_are_numbered_from_one_in_file_order() {
    let (_dir, conn) = new_db();
    let id = insert(&conn, &Seed::new("walking", utc("2019-03-01 08:00"), 0));
    insert_laps(&conn, id, 5);
    // Another activity's laps must not leak in.
    let other = insert(&conn, &Seed::new("walking", utc("2019-03-02 08:00"), 0));
    insert_laps(&conn, other, 2);

    let laps = get_activity(&conn, id).unwrap().laps;
    assert_eq!(laps.len(), 5);
    let numbers: Vec<u32> = laps.iter().map(|l| l.number).collect();
    assert_eq!(numbers, [1, 2, 3, 4, 5]);
    let distances: Vec<Option<f64>> = laps.iter().map(|l| l.lap.distance).collect();
    assert_eq!(
        distances,
        [
            Some(100.0),
            Some(200.0),
            Some(300.0),
            Some(400.0),
            Some(500.0)
        ]
    );
    let first = &laps[0].lap;
    assert_eq!(first.start_time_utc, 1_000);
    assert_eq!(first.elapsed_time, Some(60.0));
    assert_eq!(first.avg_heart_rate, Some(130));
    assert_eq!(first.moving_time, None);
}

#[test]
fn every_lap_column_is_read_into_its_own_field() {
    let (_dir, conn) = new_db();
    let id = insert(&conn, &Seed::new("cycling", utc("2019-03-01 08:00"), 0));
    conn.execute(
        "INSERT INTO laps VALUES (?1, 0, 5, 1.5, 2.5, 2.25, 3.5, 4.5, 5.5, 4.8, 61, 62, 6.5, 7.5, 63, 240, 88)",
        params![id],
    )
    .unwrap();
    let lap = &get_activity(&conn, id).unwrap().laps[0].lap;
    assert_eq!(
        *lap,
        Lap {
            start_time_utc: 5,
            elapsed_time: Some(1.5),
            moving_time: Some(2.5),
            timer_time: Some(2.25),
            distance: Some(3.5),
            avg_speed: Some(4.5),
            max_speed: Some(5.5),
            avg_gap: Some(4.8),
            avg_heart_rate: Some(61),
            max_heart_rate: Some(62),
            ascent: Some(6.5),
            descent: Some(7.5),
            calories: Some(63),
            avg_power: Some(240),
            avg_cadence: Some(88),
        }
    );
}

#[test]
fn activity_without_laps_has_an_empty_list() {
    let (_dir, conn) = new_db();
    let id = insert(&conn, &Seed::new("yoga", utc("2019-03-01 08:00"), 0));
    assert!(get_activity(&conn, id).unwrap().laps.is_empty());
}

#[test]
fn has_positions_follows_the_stored_route_bounds() {
    let (_dir, conn) = new_db();
    let gps = insert(&conn, &Seed::new("walking", utc("2019-03-01 08:00"), 0));
    insert_streams(&conn, gps, &streams(10, true));
    let indoor = insert(&conn, &Seed::new("walking", utc("2019-03-02 08:00"), 0));
    insert_streams(&conn, indoor, &streams(10, false));
    let no_streams = insert(&conn, &Seed::new("yoga", utc("2019-03-03 08:00"), 0));
    assert!(get_activity(&conn, gps).unwrap().has_positions);
    assert!(!get_activity(&conn, indoor).unwrap().has_positions);
    assert!(!get_activity(&conn, no_streams).unwrap().has_positions);
}

#[test]
fn unknown_activity_is_not_found() {
    let (_dir, conn) = new_db();
    let err = get_activity(&conn, 42).unwrap_err();
    assert_eq!(err.kind(), "not_found");
    assert!(err.to_string().contains("not in this profile"));
}

#[test]
fn lap_json_is_flat_camel_case() {
    let lap = ActivityLap {
        number: 2,
        lap: Lap {
            start_time_utc: 7,
            elapsed_time: Some(1.0),
            moving_time: None,
            timer_time: None,
            distance: None,
            avg_speed: None,
            max_speed: None,
            avg_gap: None,
            avg_heart_rate: None,
            max_heart_rate: None,
            ascent: None,
            descent: None,
            calories: None,
            avg_power: None,
            avg_cadence: None,
        },
    };
    let json = serde_json::to_value(&lap).unwrap();
    assert_eq!(json["number"], 2);
    assert_eq!(json["startTimeUtc"], 7);
    let decl = ActivityDetail::decl(&ts_rs::Config::default());
    assert!(!decl.contains("bigint"), "{decl}");
    assert!(
        !decl.contains("lat"),
        "detail must hold no coordinates: {decl}"
    );
}

fn leg_list(legs: &[ActivityLeg]) -> Vec<(i64, u32, &str)> {
    legs.iter()
        .map(|l| (l.id, l.session_index, l.sport.as_str()))
        .collect()
}

#[test]
fn every_leg_of_a_triathlon_lists_the_files_legs_in_leg_order() {
    let (_dir, conn) = new_db();
    let before = insert(&conn, &Seed::new("running", utc("2026-06-13 07:00"), 0));
    let ids = insert_legs(&conn, "triathlon", &triathlon_seeds("2026-06-14"));
    let after = insert(&conn, &Seed::new("running", utc("2026-06-15 07:00"), 0));
    // Swap the first and last legs' indices, so row order is not leg order.
    for (id, index) in [(ids[0], 9), (ids[4], 0), (ids[0], 4)] {
        conn.execute(
            "UPDATE activities SET session_index = ?1 WHERE id = ?2",
            params![index, id],
        )
        .unwrap();
    }

    let expected = vec![
        (ids[4], 0, "running"),
        (ids[1], 1, "transition"),
        (ids[2], 2, "cycling"),
        (ids[3], 3, "transition"),
        (ids[0], 4, "open_water"),
    ];
    for &id in &ids {
        let detail = get_activity(&conn, id).unwrap();
        assert_eq!(leg_list(&detail.legs), expected, "leg {id}");
        assert_eq!(detail.multisport, Some(MultisportKind::Triathlon));
    }
    // The cycling leg's summary is its own.
    let ride = get_activity(&conn, ids[2]).unwrap();
    assert_eq!(
        (ride.sport.as_str(), ride.distance),
        ("cycling", Some(40_000.0))
    );
    // Activities of other files are not legs.
    for id in [before, after] {
        let detail = get_activity(&conn, id).unwrap();
        assert_eq!(leg_list(&detail.legs), vec![(id, 0, "running")]);
        assert_eq!(detail.multisport, None);
    }
}

#[test]
fn legs_hold_ids_indices_and_sports_only() {
    let (_dir, conn) = new_db();
    let ids = insert_legs(&conn, "duathlon", &triathlon_seeds("2026-06-14"));
    insert_streams(&conn, ids[2], &streams(10, true));
    let detail = get_activity(&conn, ids[2]).unwrap();
    assert!(detail.has_positions);
    let json = serde_json::to_value(&detail).unwrap();
    assert_eq!(json["multisport"], "duathlon");
    for leg in json["legs"].as_array().unwrap() {
        let mut keys: Vec<&String> = leg.as_object().unwrap().keys().collect();
        keys.sort();
        assert_eq!(keys, ["id", "sessionIndex", "sport"]);
    }
    let decl = ActivityLeg::decl(&ts_rs::Config::default());
    assert!(!decl.contains("bigint"), "{decl}");
}
