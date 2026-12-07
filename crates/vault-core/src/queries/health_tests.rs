use super::*;
use crate::queries::test_support::{Seed, insert, new_db, utc};

#[test]
fn heart_rate_summary_uses_monitoring_intraday_daily_and_weekly_averages() {
    let (_dir, conn) = new_db();
    conn.execute(
        "INSERT INTO monitoring_days (local_date, resting_hr, min_hr, max_hr) \
         VALUES ('2026-12-06', 50, 48, 140), ('2026-12-07', 52, 49, 150)",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO monitoring_hr_samples (local_date, minute_of_day, heart_rate) \
         VALUES ('2026-12-07', 480, 60), ('2026-12-07', 720, 95)",
        [],
    )
    .unwrap();

    let day1 = get_heart_rate_summary(&conn, HealthRange::Day1, "2026-12-07").unwrap();
    assert_eq!(day1.source, HealthDataSource::Monitoring);
    assert_eq!(day1.avg_resting, Some(52));
    assert_eq!(day1.avg_high, Some(150));
    assert_eq!(day1.points.len(), 2);
    assert_eq!(day1.points[0].minute_of_day, Some(480));
    assert_eq!(day1.points[0].value, Some(60));

    let days7 = get_heart_rate_summary(&conn, HealthRange::Days7, "2026-12-07").unwrap();
    assert_eq!(days7.source, HealthDataSource::Monitoring);
    assert_eq!(days7.points.len(), 7);
    assert_eq!(days7.avg_resting, Some(51));
    assert_eq!(days7.avg_high, Some(145));

    let year1 = get_heart_rate_summary(&conn, HealthRange::Year1, "2026-12-07").unwrap();
    assert_eq!(year1.source, HealthDataSource::Monitoring);
    assert_eq!(year1.points.len(), 52);
    // 2026-12-07 is a Monday, so the last bucket is 2026-12-07 (52, 150) and the prior week has 2026-12-06 (50, 140).
    assert_eq!(year1.points[51].date, "2026-12-07");
    assert_eq!(year1.points[51].resting, Some(52));
    assert_eq!(year1.points[50].resting, Some(50));
}

#[test]
fn heart_rate_summary_falls_back_to_activities_when_monitoring_is_empty() {
    let (_dir, conn) = new_db();
    let id = insert(&conn, &Seed::new("running", utc("2026-12-07 09:30"), 0));
    conn.execute(
        "UPDATE activities SET avg_heart_rate = 142, max_heart_rate = 178 WHERE id = ?1",
        [id],
    )
    .unwrap();

    let day1 = get_heart_rate_summary(&conn, HealthRange::Day1, "2026-12-07").unwrap();
    assert_eq!(day1.source, HealthDataSource::ActivitiesFallback);
    assert_eq!(day1.avg_resting, Some(142));
    assert_eq!(day1.avg_high, Some(178));
    assert_eq!(day1.points.len(), 1);
    assert_eq!(day1.points[0].minute_of_day, Some(570));

    let days7 = get_heart_rate_summary(&conn, HealthRange::Days7, "2026-12-07").unwrap();
    assert_eq!(days7.source, HealthDataSource::ActivitiesFallback);
    assert_eq!(days7.avg_resting, Some(142));
    assert_eq!(days7.avg_high, Some(178));
}

#[test]
fn steps_summary_supports_hourly_daily_weekly_monthly_and_activity_fallback() {
    let (_dir, conn) = new_db();
    // Activity fallback when monitoring is empty.
    let run_id = insert(&conn, &Seed::new("running", utc("2026-12-07 08:00"), 0));
    let ride_id = insert(&conn, &Seed::new("cycling", utc("2026-12-07 10:00"), 0));
    conn.execute(
        "UPDATE activities SET steps = 6000, distance = 5000.0 WHERE id = ?1",
        [run_id],
    )
    .unwrap();
    conn.execute(
        "UPDATE activities SET steps = NULL, distance = 25000.0 WHERE id = ?1",
        [ride_id],
    )
    .unwrap();

    let fallback = get_steps_summary(
        &conn,
        HealthRange::Days7,
        "2026-12-07",
        StepsGrouping::Daily,
    )
    .unwrap();
    assert_eq!(fallback.source, HealthDataSource::ActivitiesFallback);
    assert_eq!(fallback.total_steps, 6000);
    // Cycling distance must NOT be counted as foot-sport step distance.
    assert!((fallback.total_distance_m - 5000.0).abs() < 1e-6);

    // Add monitoring data and hourly buckets.
    conn.execute(
        "INSERT INTO monitoring_days (local_date, steps, distance_m) \
         VALUES ('2026-12-07', 10000, 7500.0), ('2026-11-15', 8000, 6000.0)",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO monitoring_step_buckets (local_date, hour_of_day, steps) \
         VALUES ('2026-12-07', 8, 3000), ('2026-12-07', 18, 7000)",
        [],
    )
    .unwrap();

    let day1 =
        get_steps_summary(&conn, HealthRange::Day1, "2026-12-07", StepsGrouping::Daily).unwrap();
    assert_eq!(day1.source, HealthDataSource::Monitoring);
    assert_eq!(day1.buckets.len(), 24);
    assert_eq!(day1.buckets[8].steps, 3000);
    assert_eq!(day1.buckets[18].steps, 7000);
    assert_eq!(day1.total_steps, 10000);

    let year_weekly = get_steps_summary(
        &conn,
        HealthRange::Year1,
        "2026-12-07",
        StepsGrouping::Weekly,
    )
    .unwrap();
    assert_eq!(year_weekly.buckets.len(), 52);
    assert_eq!(year_weekly.total_steps, 18000);

    let year_monthly = get_steps_summary(
        &conn,
        HealthRange::Year1,
        "2026-12-07",
        StepsGrouping::Monthly,
    )
    .unwrap();
    assert_eq!(year_monthly.buckets.len(), 12);
    assert_eq!(year_monthly.total_steps, 18000);
    assert_eq!(year_monthly.buckets[10].steps, 8000); // Nov 2026
    assert_eq!(year_monthly.buckets[11].steps, 10000); // Dec 2026
}

#[test]
fn empty_profile_reports_empty_health_source() {
    let (_dir, conn) = new_db();
    let hr = get_heart_rate_summary(&conn, HealthRange::Days7, "2026-12-07").unwrap();
    assert_eq!(hr.source, HealthDataSource::Empty);
    let steps = get_steps_summary(
        &conn,
        HealthRange::Days7,
        "2026-12-07",
        StepsGrouping::Daily,
    )
    .unwrap();
    assert_eq!(steps.source, HealthDataSource::Empty);
    assert_eq!(steps.total_steps, 0);
}

#[test]
fn health_bindings_emit_no_bigint() {
    let cfg = ts_rs::Config::default();
    for decl in [
        HeartRateSummary::decl(&cfg),
        HeartRatePoint::decl(&cfg),
        StepsSummary::decl(&cfg),
        StepsBucket::decl(&cfg),
    ] {
        assert!(!decl.contains("bigint"), "{decl}");
    }
}
