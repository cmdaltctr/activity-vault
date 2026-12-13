use uuid::Uuid;

use super::fixture::{Vault, sample_workout, seed_json};
use super::*;
use crate::calendar::SetCalendarEntryInput;
use crate::profiles::Sex;
use crate::queries::test_support::{Seed, insert};
use crate::queries::{
    HealthRange, RecordPeriod, RecordSportGroup, StepsGrouping, get_activity, get_sleep_summary,
    get_training_fitness_summary, list_activities, totals,
};

fn not_available<T: std::fmt::Debug>(result: Result<T>) -> bool {
    matches!(result, Err(Error::ProfileNotAvailable))
}

/// Calls every read and write tool that names a profile and checks each fails with
/// "profile not available".
fn every_tool_is_not_available(agent: &AgentVault, profile: &str) {
    let year = TotalsPeriod::Year { year: 2019 };
    assert!(not_available(
        agent.list_activities(profile, &ActivityFilter::default())
    ));
    assert!(not_available(agent.get_activity(profile, 1)));
    assert!(not_available(agent.get_series(profile, 1)));
    assert!(not_available(agent.totals(profile, &year)));
    assert!(not_available(agent.run_sql(profile, "SELECT 1")));
    assert!(not_available(agent.sleep_summary(
        profile,
        HealthRange::Days7,
        None,
        "2024-03-03"
    )));
    assert!(not_available(agent.training_fitness(
        profile,
        None,
        HealthRange::All,
        None,
        "2024-04-01"
    )));
    assert!(not_available(agent.heart_rate_summary(
        profile,
        HealthRange::Days7,
        None,
        "2024-03-03"
    )));
    assert!(not_available(agent.abnormal_hr_events(
        profile,
        "2024-03-01",
        "2024-03-31"
    )));
    assert!(not_available(agent.steps_summary(
        profile,
        HealthRange::Days7,
        None,
        "2024-03-03",
        StepsGrouping::Daily,
    )));
    assert!(not_available(agent.personal_records(
        profile,
        RecordSportGroup::Running,
        RecordPeriod::AllTime,
        "2024-04-01",
    )));
    assert!(not_available(agent.hydration_summary(
        profile,
        HealthRange::Days7,
        None,
        "2024-03-07"
    )));
    assert!(not_available(agent.monthly_distance(profile, 2019)));
    assert!(not_available(agent.fitness_library(profile, None)));
    assert!(not_available(agent.fitness_library(profile, Some(&[]))));
    assert!(not_available(
        agent.training_calendar(profile, None, None, false)
    ));
    every_write_and_route_tool_is_not_available(agent, profile);
}

/// The calendar write tools and every saved-route tool for
/// [`every_tool_is_not_available`].
fn every_write_and_route_tool_is_not_available(agent: &AgentVault, profile: &str) {
    assert!(not_available(agent.list_routes(profile)));
    assert!(not_available(agent.get_route(profile, "route-1")));
    assert!(not_available(agent.check_route_write_allowed(profile)));
    assert!(not_available(
        agent.save_route(profile, super::AgentSaveRouteInput::default())
    ));
    assert!(not_available(agent.delete_route(profile, "route-1")));
    assert!(not_available(agent.save_workout(
        profile,
        sample_workout("Tempo Run", "running", "")
    )));
    assert!(not_available(agent.delete_workout(profile, "template-1")));
    assert!(not_available(agent.schedule_workout(
        profile,
        ScheduleWorkoutAction::Single(SetCalendarEntryInput {
            id: None,
            template_id: "template-1".into(),
            date: "2026-06-01".into(),
            route_id: None,
            clear_route: false,
        }),
    )));
    assert!(not_available(agent.schedule_workout(
        profile,
        ScheduleWorkoutAction::Batch {
            template_id: "template-1".into(),
            dates: vec!["2026-06-01".into()],
            route_id: None,
            clear_route: false,
        },
    )));
    assert!(not_available(
        agent.unschedule_workout(profile, &["entry-1".into()])
    ));
}

#[test]
fn off_profile_is_hidden_and_every_tool_says_profile_not_available() {
    let vault = Vault::new();
    let hidden = vault.profile("B", AgentAccess::Off);
    vault.seed_ride(hidden, 10);
    assert!(vault.agent.list_profiles().unwrap().is_empty());
    every_tool_is_not_available(&vault.agent, &hidden.to_string());
    assert_eq!(
        Error::ProfileNotAvailable.to_string(),
        "profile not available"
    );
}

#[test]
fn unknown_and_malformed_profile_ids_are_not_available() {
    let vault = Vault::new();
    vault.profile("A", AgentAccess::StatsRoutes);
    every_tool_is_not_available(&vault.agent, &Uuid::new_v4().to_string());
    every_tool_is_not_available(&vault.agent, "not-a-uuid");
    every_tool_is_not_available(&vault.agent, "../profiles");
}

#[test]
fn list_profiles_shows_only_shared_profiles_with_level_and_write_flag_without_pii() {
    let vault = Vault::new();
    let a = vault.profile("A", AgentAccess::Stats);
    vault.profile("B", AgentAccess::Off);
    let c = vault.profile("C", AgentAccess::StatsRoutes);
    vault.enable_workout_writes(c);
    vault.store.set_agent_write_routes(a, true).unwrap();
    vault
        .store
        .set_fitness_details(c, Some(Sex::Female), Some(1990))
        .unwrap();

    let listed = vault.agent.list_profiles().unwrap();
    let expected = vec![
        SharedProfile {
            id: a.to_string(),
            name: "A".into(),
            access: AgentAccess::Stats,
            can_write_workouts: false,
            can_write_routes: true,
        },
        SharedProfile {
            id: c.to_string(),
            name: "C".into(),
            access: AgentAccess::StatsRoutes,
            can_write_workouts: true,
            can_write_routes: false,
        },
    ];
    assert_eq!(listed, expected);

    let json = serde_json::to_value(&listed).unwrap();
    assert_eq!(json[0]["canWriteWorkouts"], false);
    assert_eq!(json[1]["canWriteWorkouts"], true);
    assert_eq!(json[0]["canWriteRoutes"], true);
    assert_eq!(json[1]["canWriteRoutes"], false);
    for item in json.as_array().unwrap() {
        let obj = item.as_object().unwrap();
        assert!(!obj.contains_key("sex"));
        assert!(!obj.contains_key("birthYear"));
        assert!(!obj.contains_key("birth_year"));
    }
}

#[test]
fn stats_series_has_samples_but_no_positions_or_bounds() {
    let vault = Vault::new();
    let id = vault.profile("A", AgentAccess::Stats);
    let ride = vault.seed_ride(id, 50);
    let series = vault.agent.get_series(&id.to_string(), ride).unwrap();
    assert_eq!(series.heart_rate.len(), 50);
    assert!(series.altitude.iter().all(Option::is_some));
    assert!(series.speed.iter().all(Option::is_some));
    assert!(series.distance.iter().all(Option::is_some));
    assert_eq!((series.lat, series.lon, series.bounds), (None, None, None));
}

#[test]
fn stats_and_routes_series_includes_positions_and_bounds() {
    let vault = Vault::new();
    let id = vault.profile("A", AgentAccess::StatsRoutes);
    let ride = vault.seed_ride(id, 50);
    let series = vault.agent.get_series(&id.to_string(), ride).unwrap();
    assert_eq!(series.lat.map(|v| v.len()), Some(50));
    assert_eq!(series.lon.map(|v| v.len()), Some(50));
    assert!(series.bounds.is_some());
}

#[test]
fn the_level_is_read_from_profiles_json_on_every_call() {
    let vault = Vault::new();
    let id = vault.profile("A", AgentAccess::Stats);
    let ride = vault.seed_ride(id, 20);
    let profile = id.to_string();
    assert!(
        vault
            .agent
            .get_series(&profile, ride)
            .unwrap()
            .lat
            .is_none()
    );

    vault
        .store
        .set_agent_access(id, AgentAccess::StatsRoutes)
        .unwrap();
    assert!(
        vault
            .agent
            .get_series(&profile, ride)
            .unwrap()
            .lat
            .is_some()
    );
    assert!(
        vault
            .agent
            .run_sql(&profile, "SELECT min_lat FROM streams")
            .is_ok()
    );

    vault.store.set_agent_access(id, AgentAccess::Off).unwrap();
    assert!(vault.agent.list_profiles().unwrap().is_empty());
    every_tool_is_not_available(&vault.agent, &profile);
}

#[test]
fn series_is_thinned_to_the_agent_point_limit() {
    let vault = Vault::new();
    let id = vault.profile("A", AgentAccess::Stats);
    let ride = vault.seed_ride(id, 5000);
    let series = vault.agent.get_series(&id.to_string(), ride).unwrap();
    assert_eq!(series.sample_count, 5000);
    assert!(series.time.len() <= AGENT_MAX_POINTS);
    assert!(series.time.len() > AGENT_MAX_POINTS / 2);
}

#[test]
fn tools_return_the_same_numbers_as_the_app_queries() {
    let vault = Vault::new();
    let id = vault.profile("A", AgentAccess::Stats);
    let ride = vault.seed_ride(id, 10);
    insert(&vault.app_db(id), &Seed::new("running", 1_575_000_000, 0));
    let app = vault.app_db(id);
    let profile = id.to_string();
    let filter = ActivityFilter {
        year: Some(2019),
        ..ActivityFilter::default()
    };
    let year = TotalsPeriod::Year { year: 2019 };
    assert_eq!(
        vault.agent.list_activities(&profile, &filter).unwrap(),
        list_activities(&app, &filter).unwrap()
    );
    assert_eq!(
        vault.agent.get_activity(&profile, ride).unwrap(),
        get_activity(&app, ride).unwrap()
    );
    assert_eq!(
        vault.agent.totals(&profile, &year).unwrap(),
        totals(&app, &year).unwrap()
    );
    assert_eq!(vault.agent.totals(&profile, &year).unwrap().len(), 2);
}

#[test]
fn a_schema_mismatch_fails_every_tool_with_the_rebuild_text() {
    let vault = Vault::new();
    let id = vault.profile("A", AgentAccess::StatsRoutes);
    vault.seed_ride(id, 10);
    rusqlite::Connection::open(vault.paths().database(id))
        .unwrap()
        .pragma_update(None, "user_version", 99)
        .unwrap();
    let profile = id.to_string();
    let year = TotalsPeriod::Year { year: 2019 };
    let errors = [
        vault
            .agent
            .list_activities(&profile, &ActivityFilter::default())
            .unwrap_err(),
        vault.agent.get_activity(&profile, 1).unwrap_err(),
        vault.agent.get_series(&profile, 1).unwrap_err(),
        vault.agent.totals(&profile, &year).unwrap_err(),
        vault.agent.run_sql(&profile, "SELECT 1").unwrap_err(),
        vault.agent.monthly_distance(&profile, 2019).unwrap_err(),
        vault.agent.fitness_library(&profile, None).unwrap_err(),
        vault
            .agent
            .training_calendar(&profile, Some("2019-06-01"), Some("2019-06-30"), true)
            .unwrap_err(),
    ];
    for error in errors {
        assert!(
            error
                .to_string()
                .contains("Open Activity Vault and rebuild this profile's database"),
            "{error}"
        );
    }
}

#[test]
fn tools_change_neither_the_database_nor_profiles_json() {
    let vault = Vault::new();
    let id = vault.profile("A", AgentAccess::StatsRoutes);
    let ride = vault.seed_ride(id, 10);
    let settings = std::fs::read(vault.paths().profiles_file()).unwrap();
    let profile = id.to_string();
    vault.agent.list_profiles().unwrap();
    vault.agent.get_series(&profile, ride).unwrap();
    vault.agent.get_activity(&profile, ride).unwrap();
    let _ = vault.agent.run_sql(&profile, "DELETE FROM activities");
    let _ = vault
        .agent
        .run_sql(&profile, "UPDATE laps SET distance = 0");
    assert_eq!(
        std::fs::read(vault.paths().profiles_file()).unwrap(),
        settings
    );
    let app = vault.app_db(id);
    let count = |sql: &str| -> i64 { app.query_row(sql, [], |r| r.get(0)).unwrap() };
    assert_eq!(count("SELECT count(*) FROM activities"), 1);
    assert_eq!(count("SELECT count(*) FROM laps WHERE distance > 0"), 2);
}

#[test]
fn a_shared_profile_without_a_database_gets_a_plain_not_found() {
    let vault = Vault::new();
    let id = vault.profile_without_db("A", AgentAccess::Stats);
    let error = vault
        .agent
        .totals(&id.to_string(), &TotalsPeriod::Year { year: 2019 });
    assert!(matches!(error, Err(Error::NotFound(_))), "{error:?}");
    assert!(!vault.paths().database(id).exists(), "no file is created");
}

#[test]
fn a_damaged_profiles_json_is_reported_not_hidden() {
    let vault = Vault::new();
    let id = vault.profile("A", AgentAccess::Stats);
    std::fs::write(vault.paths().profiles_file(), "{ damaged").unwrap();
    let profile = id.to_string();
    let error = vault.agent.get_series(&profile, 1);
    assert!(matches!(error, Err(Error::Json(_))), "{error:?}");
    assert!(matches!(vault.agent.list_profiles(), Err(Error::Json(_))));
    assert!(matches!(
        vault
            .agent
            .save_workout(&profile, sample_workout("Run", "running", "")),
        Err(Error::Json(_))
    ));
}

#[test]
fn fixed_tools_read_streams_at_stats_while_sql_cannot() {
    let vault = Vault::new();
    let id = vault.profile("A", AgentAccess::Stats);
    let ride = vault.seed_ride(id, 10);
    let profile = id.to_string();
    assert!(
        vault
            .agent
            .get_activity(&profile, ride)
            .unwrap()
            .has_positions
    );
    assert_eq!(
        vault.agent.get_series(&profile, ride).unwrap().time.len(),
        10
    );
    assert!(matches!(
        vault.agent.run_sql(&profile, "SELECT min_lat FROM streams"),
        Err(Error::PositionsNotShared)
    ));
}

const JSON_FILES: [&str; 3] = [
    "DI-Connect-Wellness/2024-02-01_2024-03-02_1000001_sleepData.json",
    "DI-Connect-Metrics/MetricsMaxMetData_2024-01-01_2024-04-01.json",
    "DI-Connect-Metrics/TrainingHistory_2024-01-01_2024-04-01.json",
];

#[test]
fn sleep_and_training_tools_match_the_app_at_stats_and_hide_off_profiles() {
    let vault = Vault::new();
    let shared = vault.profile("A", AgentAccess::Stats);
    let hidden = vault.profile("B", AgentAccess::Off);
    seed_json(&vault, shared, &JSON_FILES);
    seed_json(&vault, hidden, &JSON_FILES);
    let app = vault.app_db(shared);
    let a = shared.to_string();

    let sleep = vault
        .agent
        .sleep_summary(&a, HealthRange::Weeks4, None, "2024-03-02")
        .unwrap();
    assert!(sleep.nights > 0);
    let expected = get_sleep_summary(&app, HealthRange::Weeks4, None, "2024-03-02").unwrap();
    assert_eq!(sleep, expected);

    let fitness = vault
        .agent
        .training_fitness(&a, None, HealthRange::All, None, "2024-04-01")
        .unwrap();
    assert!(!fitness.vo2_max_points.is_empty());
    let expected =
        get_training_fitness_summary(&app, None, HealthRange::All, None, "2024-04-01").unwrap();
    assert_eq!(fitness, expected);

    every_tool_is_not_available(&vault.agent, &hidden.to_string());
}

#[test]
fn agent_sql_reads_json_tables_at_stats_but_never_files() {
    let vault = Vault::new();
    let id = vault.profile("A", AgentAccess::Stats);
    seed_json(&vault, id, &JSON_FILES);
    let a = id.to_string();
    let nights = vault
        .agent
        .run_sql(&a, "SELECT COUNT(*) FROM sleep_nights")
        .unwrap();
    assert_ne!(nights.rows[0][0], serde_json::json!(0));
    assert!(vault.agent.run_sql(&a, "SELECT * FROM files").is_err());
    assert!(
        vault
            .agent
            .run_sql(
                &a,
                "SELECT source_sha256 FROM sleep_nights JOIN files ON sha256 = source_sha256"
            )
            .is_err()
    );
}
