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

    let day1 = get_heart_rate_summary(&conn, HealthRange::Day1, None, "2026-12-07").unwrap();
    assert_eq!(day1.source, HealthDataSource::Monitoring);
    assert_eq!(day1.granularity, HealthGranularity::Intraday);
    assert_eq!(day1.avg_resting, Some(52));
    assert_eq!(day1.avg_high, Some(150));
    assert_eq!(day1.points.len(), 2);
    assert_eq!(day1.points[0].minute_of_day, Some(480));
    assert_eq!(day1.points[0].value, Some(60));
    assert_eq!(day1.available_years, vec![2026]);

    let days7 = get_heart_rate_summary(&conn, HealthRange::Days7, None, "2026-12-07").unwrap();
    assert_eq!(days7.source, HealthDataSource::Monitoring);
    assert_eq!(days7.granularity, HealthGranularity::Daily);
    assert_eq!(days7.points.len(), 7);
    assert_eq!(days7.avg_resting, Some(51));
    assert_eq!(days7.avg_high, Some(145));

    let year1 = get_heart_rate_summary(&conn, HealthRange::Year1, None, "2026-12-07").unwrap();
    assert_eq!(year1.source, HealthDataSource::Monitoring);
    assert_eq!(year1.granularity, HealthGranularity::Weekly);
    assert_eq!(year1.points.len(), 52);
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

    let day1 = get_heart_rate_summary(&conn, HealthRange::Day1, None, "2026-12-07").unwrap();
    assert_eq!(day1.source, HealthDataSource::ActivitiesFallback);
    assert_eq!(day1.avg_resting, Some(142));
    assert_eq!(day1.avg_high, Some(178));
    assert_eq!(day1.points.len(), 1);
    assert_eq!(day1.points[0].minute_of_day, Some(570));

    let days7 = get_heart_rate_summary(&conn, HealthRange::Days7, None, "2026-12-07").unwrap();
    assert_eq!(days7.source, HealthDataSource::ActivitiesFallback);
    assert_eq!(days7.avg_resting, Some(142));
    assert_eq!(days7.avg_high, Some(178));
}

#[test]
fn monitoring_and_activities_merge_per_date_without_hiding_recent_watch_data() {
    let (_dir, conn) = new_db();
    // Historical Garmin Connect monitoring data in Jan 2026 only.
    conn.execute(
        "INSERT INTO monitoring_days (local_date, steps, distance_m, resting_hr, min_hr, max_hr) \
         VALUES ('2026-01-15', 9000, 6800.0, 56, 52, 132)",
        [],
    )
    .unwrap();
    // Recent watch activity in Nov 2026 with NO monitoring_days row, plus an activity on Jan 15
    // whose peak HR exceeds the monitoring max_hr.
    let nov_id = insert(&conn, &Seed::new("running", utc("2026-11-20 08:00"), 0));
    conn.execute(
        "UPDATE activities SET avg_heart_rate = 148, max_heart_rate = 182, steps = 7500, distance = 6000.0 WHERE id = ?1",
        [nov_id],
    )
    .unwrap();
    let jan_id = insert(&conn, &Seed::new("running", utc("2026-01-15 18:00"), 0));
    conn.execute(
        "UPDATE activities SET avg_heart_rate = 140, max_heart_rate = 175, steps = 4000, distance = 3200.0 WHERE id = ?1",
        [jan_id],
    )
    .unwrap();

    // Year1 ending Dec 2026 MUST include BOTH Jan 15 monitoring AND Nov 20 watch activity.
    let hr_year = get_heart_rate_summary(&conn, HealthRange::Year1, None, "2026-12-07").unwrap();
    assert_eq!(hr_year.source, HealthDataSource::Monitoring);
    let jan_week = hr_year
        .points
        .iter()
        .find(|p| p.date == "2026-01-12")
        .unwrap();
    assert_eq!(jan_week.resting, Some(56)); // prefers monitoring resting HR
    assert_eq!(jan_week.high, Some(175)); // keeps higher activity peak HR
    let nov_week = hr_year
        .points
        .iter()
        .find(|p| p.date == "2026-11-16")
        .unwrap();
    assert_eq!(nov_week.resting, Some(148));
    assert_eq!(nov_week.high, Some(182));

    // Day1 on Nov 20 falls back cleanly to that day's watch activity even though Jan 15 has monitoring.
    let hr_nov_day = get_heart_rate_summary(&conn, HealthRange::Day1, None, "2026-11-20").unwrap();
    assert_eq!(hr_nov_day.source, HealthDataSource::ActivitiesFallback);
    assert_eq!(hr_nov_day.avg_high, Some(182));

    // Steps merges Jan 15 monitoring (9,000 > 4,000) AND Nov 20 watch activity (7,500) = 16,500 total.
    let steps_year = get_steps_summary(
        &conn,
        HealthRange::Year1,
        None,
        "2026-12-07",
        StepsGrouping::Monthly,
    )
    .unwrap();
    assert_eq!(steps_year.source, HealthDataSource::Monitoring);
    assert_eq!(steps_year.total_steps, 16_500);
    let nov_steps_day = get_steps_summary(
        &conn,
        HealthRange::Day1,
        None,
        "2026-11-20",
        StepsGrouping::Daily,
    )
    .unwrap();
    assert_eq!(nov_steps_day.source, HealthDataSource::ActivitiesFallback);
    assert_eq!(nov_steps_day.total_steps, 7_500);
}

#[test]
fn all_and_custom_ranges_bucket_multi_year_and_validate_bounds() {
    let (_dir, conn) = new_db();
    conn.execute(
        "INSERT INTO monitoring_days (local_date, steps, distance_m, resting_hr, max_hr) \
         VALUES ('2023-06-10', 8000, 6000.0, 58, 130)",
        [],
    )
    .unwrap();
    let act_id = insert(&conn, &Seed::new("running", utc("2026-11-10 08:00"), 0));
    conn.execute(
        "UPDATE activities SET avg_heart_rate = 144, max_heart_rate = 176, steps = 5000, distance = 4000.0 WHERE id = ?1",
        [act_id],
    )
    .unwrap();

    // Multi-year All range produces monthly buckets spanning Jun 2023 .. Nov 2026.
    let hr_all = get_heart_rate_summary(&conn, HealthRange::All, None, "2026-12-07").unwrap();
    assert_eq!(hr_all.granularity, HealthGranularity::Monthly);
    assert_eq!(hr_all.start_date, "2023-06-10");
    assert_eq!(hr_all.end_date, "2026-11-10");
    assert_eq!(hr_all.available_years, vec![2026, 2023]);
    assert_eq!(hr_all.points.first().unwrap().date, "2023-06-01");
    assert_eq!(hr_all.points.last().unwrap().date, "2026-11-01");

    let steps_all = get_steps_summary(
        &conn,
        HealthRange::All,
        None,
        "2026-12-07",
        StepsGrouping::Weekly,
    )
    .unwrap();
    assert_eq!(steps_all.grouping, StepsGrouping::Monthly);
    assert_eq!(steps_all.total_steps, 13_000);
    assert_eq!(steps_all.available_years, vec![2026, 2023]);

    // Custom 10-day range produces daily buckets.
    let custom_short =
        get_heart_rate_summary(&conn, HealthRange::Custom, Some("2023-06-05"), "2023-06-14")
            .unwrap();
    assert_eq!(custom_short.granularity, HealthGranularity::Daily);
    assert_eq!(custom_short.points.len(), 10);

    // Custom inverted range fails cleanly.
    let bad = get_heart_rate_summary(&conn, HealthRange::Custom, Some("2026-12-10"), "2026-12-01");
    assert!(bad.is_err());
}

#[test]
fn steps_summary_supports_hourly_daily_weekly_monthly_and_activity_fallback() {
    let (_dir, conn) = new_db();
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
        None,
        "2026-12-07",
        StepsGrouping::Daily,
    )
    .unwrap();
    assert_eq!(fallback.source, HealthDataSource::ActivitiesFallback);
    assert_eq!(fallback.total_steps, 6000);
    assert!((fallback.total_distance_m - 5000.0).abs() < 1e-6);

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

    let day1 = get_steps_summary(
        &conn,
        HealthRange::Day1,
        None,
        "2026-12-07",
        StepsGrouping::Daily,
    )
    .unwrap();
    assert_eq!(day1.source, HealthDataSource::Monitoring);
    assert_eq!(day1.buckets.len(), 24);
    assert_eq!(day1.buckets[8].steps, 3000);
    assert_eq!(day1.buckets[18].steps, 7000);
    assert_eq!(day1.total_steps, 10000);

    let year_weekly = get_steps_summary(
        &conn,
        HealthRange::Year1,
        None,
        "2026-12-07",
        StepsGrouping::Weekly,
    )
    .unwrap();
    assert_eq!(year_weekly.buckets.len(), 52);
    assert_eq!(year_weekly.total_steps, 18000);

    let year_monthly = get_steps_summary(
        &conn,
        HealthRange::Year1,
        None,
        "2026-12-07",
        StepsGrouping::Monthly,
    )
    .unwrap();
    assert_eq!(year_monthly.buckets.len(), 12);
    assert_eq!(year_monthly.total_steps, 18000);
    assert_eq!(year_monthly.buckets[10].steps, 8000);
    assert_eq!(year_monthly.buckets[11].steps, 10000);
}

/// A Year pick sends a Custom range that starts midweek (1 Jan 2025 is a Wednesday). The
/// two days before it in the Monday's week must not count.
fn seed_year_edge(conn: &Connection) {
    conn.execute(
        "INSERT INTO monitoring_days (local_date, steps, distance_m, resting_hr, max_hr) \
         VALUES ('2024-12-30', 5000, 4000.0, 40, 200), ('2024-12-31', 5000, 4000.0, 40, 200), \
                ('2025-01-01', 1000, 800.0, 60, 140), ('2025-06-15', 2000, 1600.0, 60, 140), \
                ('2026-01-01', 7000, 5000.0, 40, 200)",
        [],
    )
    .unwrap();
}

#[test]
fn steps_custom_year_that_starts_midweek_counts_only_its_own_days() {
    let (_dir, conn) = new_db();
    seed_year_edge(&conn);
    let year = |grouping| {
        get_steps_summary(
            &conn,
            HealthRange::Custom,
            Some("2025-01-01"),
            "2025-12-31",
            grouping,
        )
        .unwrap()
    };
    let weekly = year(StepsGrouping::Weekly);
    assert_eq!(weekly.grouping, StepsGrouping::Weekly);
    assert_eq!(
        (weekly.start_date.as_str(), weekly.end_date.as_str()),
        ("2025-01-01", "2025-12-31")
    );
    assert_eq!(weekly.total_steps, 3000);
    assert!((weekly.total_distance_m - 2400.0).abs() < 1e-6);
    // 3000 steps over the 365 days of 2025.
    assert_eq!(weekly.avg_daily, 8);
    assert_eq!(weekly.avg_weekly, 58);
    // The first week bucket is still labelled from its Monday but holds only 1 Jan.
    assert_eq!(weekly.buckets.first().unwrap().date, "2024-12-30");
    assert_eq!(weekly.buckets.first().unwrap().steps, 1000);
    assert_eq!(weekly.buckets.last().unwrap().date, "2025-12-29");
    let bucket_sum: u64 = weekly.buckets.iter().map(|b| b.steps).sum();
    assert_eq!(bucket_sum, weekly.total_steps);

    // Monthly and weekly grouping of the same window agree.
    let monthly = year(StepsGrouping::Monthly);
    assert_eq!(monthly.total_steps, weekly.total_steps);
    assert_eq!(monthly.avg_daily, weekly.avg_daily);
    assert_eq!(monthly.start_date, "2025-01-01");
}

#[test]
fn heart_rate_custom_year_that_starts_midweek_averages_only_its_own_days() {
    let (_dir, conn) = new_db();
    seed_year_edge(&conn);
    let year = get_heart_rate_summary(&conn, HealthRange::Custom, Some("2025-01-01"), "2025-12-31")
        .unwrap();
    assert_eq!(year.granularity, HealthGranularity::Weekly);
    assert_eq!(
        (year.start_date.as_str(), year.end_date.as_str()),
        ("2025-01-01", "2025-12-31")
    );
    assert_eq!(year.avg_resting, Some(60));
    assert_eq!(year.avg_high, Some(140));
    let first = year.points.first().unwrap();
    assert_eq!(first.date, "2024-12-30");
    assert_eq!((first.resting, first.high), (Some(60), Some(140)));
    assert_eq!(year.points.last().unwrap().date, "2025-12-29");
}

#[test]
fn empty_profile_reports_empty_health_source() {
    let (_dir, conn) = new_db();
    let hr = get_heart_rate_summary(&conn, HealthRange::Days7, None, "2026-12-07").unwrap();
    assert_eq!(hr.source, HealthDataSource::Empty);
    let steps = get_steps_summary(
        &conn,
        HealthRange::Days7,
        None,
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
