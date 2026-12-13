//! Read-only MCP tools for activities, totals, health metrics, personal records,
//! fitness library, read-only SQL and diagnostic logs.

use rmcp::handler::server::wrapper::Parameters;
use rmcp::{tool, tool_router};

use super::super::params::{
    AbnormalHrInput, ActivityInput, FitnessLibraryInput, HeartRateInput, HydrationInput,
    ListActivitiesInput, LogsInput, MonthlyDistanceInput, PersonalRecordsInput, SleepRangeInput,
    SqlInput, StepsInput, TotalsInput, TrainingFitnessInput,
};
use super::{ToolResult, VaultServer, plain};

pub(super) const SQL_DESCRIPTION: &str = "Run exactly one read-only SQLite SELECT on a profile. \
Stops after 2 seconds and returns at most 500 rows (truncated is true when rows were cut). \
Readable tables: activities (id, file_sha256, session_index, multisport, device_serial, \
time_created, sport, sub_sport, start_time_utc, utc_offset_s, offset_estimated, distance, \
elapsed_time, moving_time, timer_time, ascent, descent, min_altitude, max_altitude, \
avg_heart_rate, max_heart_rate, calories, avg_speed, max_speed, avg_cadence, max_cadence, steps, \
avg_power, max_power, aerobic_training_effect, anaerobic_training_effect, hr_zones_json, \
pool_length, num_lengths). Each leg of a multisport file is its own activities row: the legs of \
one file share file_sha256, session_index orders them from 0, and multisport is the kind \
(triathlon, duathlon or multisport) on every leg, null for a single-session file. Transition \
legs have sport 'transition'; the totals tools leave them out. Other tables: \
laps (activity_id, lap_index, start_time_utc, elapsed_time, moving_time, timer_time, distance, \
avg_speed, max_speed, avg_gap, avg_heart_rate, max_heart_rate, ascent, descent, calories, \
avg_power, avg_cadence), activity_efforts (activity_id, sport_group, category, duration_s, \
distance_m, value), monitoring_days (local_date, steps, distance_m, resting_hr, min_hr, max_hr), \
monitoring_hr_samples (local_date, minute_of_day, heart_rate), monitoring_step_buckets \
(local_date, hour_of_day, steps), devices (serial, product). From Garmin Connect JSON \
(calendar_date is YYYY-MM-DD, *_utc times are Unix seconds UTC): sleep_nights (calendar_date, \
sleep_start_utc, sleep_end_utc, deep_sleep_s, light_sleep_s, rem_sleep_s, awake_sleep_s, \
unmeasurable_s, confirmation_type, retro), abnormal_hr_events (event_utc, hr_value, \
calendar_date, threshold_value, device_serial), vo2_max_records (calendar_date, sport, \
timestamp_utc, sub_sport, vo2_max, garmin_activity_id), max_met_metrics (calendar_date, sport, \
vo2_max, max_met, max_met_category, fitness_age, fitness_age_description, calibrated), \
training_history (calendar_date, sport, timestamp_utc, sub_sport, training_status, \
fitness_level_trend, load_level_trend, weekly_load_sum, load_tunnel_min, load_tunnel_max), \
hydration_logs (calendar_date, timestamp_local, hydration_source, garmin_activity_id, value_ml, \
estimated_sweat_loss_ml, measured_sweat_loss_ml, capped), gear (gear_key, display_name, \
make_name, model_name, gear_type, status, date_begin, date_end, max_distance_m, \
reported_distance_m, reported_activities), imported_workouts (workout_key, name, sport, \
description, estimated_duration_s, estimated_distance_m, updated_date, steps_json), \
imported_training_plans (plan_key, name, plan_type, sport, start_date, end_date, status, \
sessions_json), weekly_training_reports (week_start_date, week_end_date, activity_count, \
distance_m, duration_s, calories, summary_json); each also has source_sha256. streams \
(activity_id, sample_count, min_lat, max_lat, min_lon, max_lon) only when the profile shares \
routes. Binary columns cannot be returned.";

#[tool_router(router = read_router, vis = "pub(super)")]
impl VaultServer {
    #[tool(
        description = "List the profiles the owner shared with agents: id, name, \
        access (stats, or stats_routes when positions are shared), canWriteWorkouts \
        (true when workout and calendar write tools are allowed for that profile) and \
        canWriteRoutes (true when search_places, plan_route, save_route and delete_route are \
        allowed)."
    )]
    async fn list_profiles(&self) -> ToolResult {
        self.call("list_profiles", |v| plain(v.list_profiles()))
            .await
    }

    #[tool(
        description = "List a profile's activities, newest first. Optional filters: \
        sport, local year, local date range from and to (YYYY-MM-DD, both included). Each leg \
        of a multisport file is its own row; multisport gives its kind, the first leg's id, \
        the leg count and the leg index, and is null for a single-session activity."
    )]
    async fn list_activities(
        &self,
        Parameters(input): Parameters<ListActivitiesInput>,
    ) -> ToolResult {
        self.call("list_activities", move |v| {
            plain(v.list_activities(&input.profile_id, &input.filter()))
        })
        .await
    }

    #[tool(
        description = "Get one activity's summary, recording device and laps, its multisport \
        kind (null for a single-session activity) and the legs of its file (activity id, leg \
        index and sport, in leg order). Holds no positions."
    )]
    async fn get_activity(&self, Parameters(input): Parameters<ActivityInput>) -> ToolResult {
        self.call("get_activity", move |v| {
            plain(v.get_activity(&input.profile_id, input.activity_id))
        })
        .await
    }

    #[tool(
        description = "Get one activity's time series, thinned to at most 1,000 points: \
        time, distance, altitude, heart rate, speed, cadence, temperature. Latitude, \
        longitude and route bounds only when the profile shares routes."
    )]
    async fn get_activity_series(
        &self,
        Parameters(input): Parameters<ActivityInput>,
    ) -> ToolResult {
        self.call("get_activity_series", move |v| {
            plain(v.get_series(&input.profile_id, input.activity_id))
        })
        .await
    }

    #[tool(
        description = "Get totals per sport (count, distance, moving time, ascent) for a \
        local year, a year and month, or a date range from and to (YYYY-MM-DD). The same \
        numbers as the app's totals page: each multisport leg counts in its own sport and \
        transition legs are left out."
    )]
    async fn get_totals(&self, Parameters(input): Parameters<TotalsInput>) -> ToolResult {
        self.call("get_totals", move |v| {
            let period = input.period()?;
            plain(v.totals(&input.profile_id, &period))
        })
        .await
    }

    #[tool(
        description = "Get monthly distance per sport (12 months, in metres) for a local \
        calendar year. Sports with no distance in that year and transition legs are omitted. \
        Same numbers as the app's Totals chart."
    )]
    async fn get_monthly_distance(
        &self,
        Parameters(input): Parameters<MonthlyDistanceInput>,
    ) -> ToolResult {
        self.call("get_monthly_distance", move |v| {
            plain(v.monthly_distance(&input.profile_id, input.year))
        })
        .await
    }

    #[tool(
        description = "Get heart-rate summary for a profile (24/7 monitoring merged with \
        activity fallback): source, granularity, average resting and high bpm, points and \
        availableYears. range is day1, days7, weeks4, year1, all or custom (custom needs \
        start_date). end_date (YYYY-MM-DD) is the last local date."
    )]
    async fn get_heart_rate_summary(
        &self,
        Parameters(input): Parameters<HeartRateInput>,
    ) -> ToolResult {
        self.call("get_heart_rate_summary", move |v| {
            let range = input.parsed_range()?;
            plain(v.heart_rate_summary(
                &input.profile_id,
                range,
                input.start_date.as_deref(),
                &input.end_date,
            ))
        })
        .await
    }

    #[tool(
        description = "List Garmin Connect abnormal heart-rate alerts between start_date \
        and end_date (YYYY-MM-DD, both included), oldest first: eventUtc, hrValue, \
        calendarDate and thresholdValue. Never returns device serial numbers."
    )]
    async fn list_abnormal_hr_events(
        &self,
        Parameters(input): Parameters<AbnormalHrInput>,
    ) -> ToolResult {
        self.call("list_abnormal_hr_events", move |v| {
            plain(v.abnormal_hr_events(&input.profile_id, &input.start_date, &input.end_date))
        })
        .await
    }

    #[tool(
        description = "Get step counts and distance for a profile (24/7 monitoring merged \
        with activity fallback): source, grouping, totalSteps, averageSteps, distanceM, \
        buckets and availableYears. range is day1, days7, weeks4, year1, all or custom \
        (custom needs start_date). end_date (YYYY-MM-DD) is the last local date. Optional \
        grouping: auto (default: daily for day1/days7/weeks4, weekly for year1/all/custom; \
        custom and all still adapt to short spans), daily, weekly or monthly."
    )]
    async fn get_steps_summary(&self, Parameters(input): Parameters<StepsInput>) -> ToolResult {
        self.call("get_steps_summary", move |v| {
            let range = input.parsed_range()?;
            let grouping = input.parsed_grouping(range)?;
            plain(v.steps_summary(
                &input.profile_id,
                range,
                input.start_date.as_deref(),
                &input.end_date,
                grouping,
            ))
        })
        .await
    }

    #[tool(
        description = "Get personal records for a sport group and time window ending on \
        reference_date (YYYY-MM-DD): canonical rows, achieved tab counts and dynamic \
        extraTabs. sport_group is steps, running, cycling, pool_swimming, strength, yoga \
        or any recorded sport key (such as hiking or walking). transition (the change between \
        multisport legs) is not a sport: it has no tab and no record values. period is \
        weeks12, months6, year1 or all_time."
    )]
    async fn get_personal_records(
        &self,
        Parameters(input): Parameters<PersonalRecordsInput>,
    ) -> ToolResult {
        self.call("get_personal_records", move |v| {
            let sport_group = input.parsed_sport_group()?;
            let period = input.parsed_period()?;
            plain(v.personal_records(
                &input.profile_id,
                sport_group,
                period,
                &input.reference_date,
            ))
        })
        .await
    }

    #[tool(
        description = "Get sleep for a profile: nights counted, average total, deep, light, \
        REM and awake seconds, and one point per day, week or month. range is day1, days7, \
        weeks4, year1, all or custom (custom needs start_date). end_date (YYYY-MM-DD) is the \
        last local date. day1 also returns that night's sleepStartUtc and sleepEndUtc (Unix \
        seconds), its confirmation type and Garmin's retro flag. availableYears lists \
        the years with nights, newest first."
    )]
    async fn get_sleep_summary(
        &self,
        Parameters(input): Parameters<SleepRangeInput>,
    ) -> ToolResult {
        self.call("get_sleep_summary", move |v| {
            let range = input.parsed_range()?;
            plain(v.sleep_summary(
                &input.profile_id,
                range,
                input.start_date.as_deref(),
                &input.end_date,
            ))
        })
        .await
    }

    #[tool(
        description = "Get Garmin Connect daily hydration summary for a profile: \
        daysCounted, totalMl, avgMl, totalSweatLossMl, points and availableYears. range is \
        day1, days7, weeks4, year1, all or custom (custom needs start_date). end_date \
        (YYYY-MM-DD) is the last local date."
    )]
    async fn get_hydration_summary(
        &self,
        Parameters(input): Parameters<HydrationInput>,
    ) -> ToolResult {
        self.call("get_hydration_summary", move |v| {
            let range = input.parsed_range()?;
            plain(v.hydration_summary(
                &input.profile_id,
                range,
                input.start_date.as_deref(),
                &input.end_date,
            ))
        })
        .await
    }

    #[tool(
        description = "Get training and fitness for a profile: the latest VO2 Max, fitness \
        age, training status and weekly training load (weeklyLoad, with the optimal load \
        tunnel tunnelMin and tunnelMax), and their history (vo2MaxPoints, loadPoints, \
        statusHistory). availableYears lists the years with values, newest first. Optional sport \
        (for example running or cycling); the reply lists the sports that have values. range is \
        day1, days7, weeks4, year1, all or custom (custom needs start_date). end_date \
        (YYYY-MM-DD) is the last local date."
    )]
    async fn get_training_fitness(
        &self,
        Parameters(input): Parameters<TrainingFitnessInput>,
    ) -> ToolResult {
        self.call("get_training_fitness", move |v| {
            let range = input.parsed_range()?;
            plain(v.training_fitness(
                &input.profile_id,
                input.sport.as_deref(),
                range,
                input.start_date.as_deref(),
                &input.end_date,
            ))
        })
        .await
    }

    #[tool(
        description = "Get a profile's imported Garmin Connect fitness library: gear, \
        importedWorkouts (excluding workouts hidden by the owner), trainingPlans and \
        weeklyReports. Optional include array picks specific sections (gear, \
        imported_workouts, training_plans, weekly_reports); omit to return all four."
    )]
    async fn get_fitness_library(
        &self,
        Parameters(input): Parameters<FitnessLibraryInput>,
    ) -> ToolResult {
        self.call("get_fitness_library", move |v| {
            let include = input.parsed_include()?;
            plain(v.fitness_library(&input.profile_id, include.as_deref()))
        })
        .await
    }

    #[tool(description = SQL_DESCRIPTION)]
    async fn run_sql(&self, Parameters(input): Parameters<SqlInput>) -> ToolResult {
        self.call("run_sql", move |v| {
            plain(v.run_sql(&input.profile_id, &input.sql))
        })
        .await
    }

    #[tool(
        description = "Read recent privacy-safe Activity Vault diagnostic logs (no GPS, file \
        paths, profile names or watch serials) to diagnose app, import, watch, rebuild or iCloud \
        issues. Optional filters: level (info, warn, error), target (app, profile, import, \
        rebuild, watch, icloud, mcp), and limit (default 200, max 500)."
    )]
    async fn get_app_logs(&self, Parameters(input): Parameters<LogsInput>) -> ToolResult {
        self.call("get_app_logs", move |v| {
            let level = input.parsed_level()?;
            let limit = input
                .limit
                .map(|n| usize::try_from(n).unwrap_or(usize::MAX));
            plain(v.app_logs(level, input.target.as_deref(), limit))
        })
        .await
    }
}
