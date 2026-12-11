//! Tool inputs as agents send them, and their conversion to vault-core types.

use rmcp::schemars::JsonSchema;
use serde::Deserialize;
use vault_core::queries::{ActivityFilter, HealthRange, TotalsPeriod};

/// Input of `list_activities`. Filters are combined with AND.
#[derive(Debug, Deserialize, JsonSchema)]
#[schemars(crate = "rmcp::schemars")]
pub struct ListActivitiesInput {
    /// Profile ID from `list_profiles`.
    pub profile_id: String,
    /// Only this sport key, for example `cycling`, `running` or `swimming`.
    pub sport: Option<String>,
    /// Only activities that started in this local calendar year.
    pub year: Option<i32>,
    /// First local date to include, `YYYY-MM-DD`.
    pub from: Option<String>,
    /// Last local date to include, `YYYY-MM-DD`.
    pub to: Option<String>,
}

impl ListActivitiesInput {
    /// The filter for [`vault_core::queries::list_activities`].
    pub fn filter(&self) -> ActivityFilter {
        ActivityFilter {
            sport: self.sport.clone(),
            year: self.year,
            from: self.from.clone(),
            to: self.to.clone(),
        }
    }
}

/// Input of `get_activity` and `get_activity_series`.
#[derive(Debug, Deserialize, JsonSchema)]
#[schemars(crate = "rmcp::schemars")]
pub struct ActivityInput {
    /// Profile ID from `list_profiles`.
    pub profile_id: String,
    /// Activity `id` from `list_activities`.
    pub activity_id: i64,
}

/// Input of `get_totals`: give `year`, or `year` and `month`, or `from` and `to`.
#[derive(Debug, Deserialize, JsonSchema)]
#[schemars(crate = "rmcp::schemars")]
pub struct TotalsInput {
    /// Profile ID from `list_profiles`.
    pub profile_id: String,
    /// Local calendar year.
    pub year: Option<i32>,
    /// Month 1 to 12; needs `year`.
    pub month: Option<u8>,
    /// First local date, `YYYY-MM-DD`; needs `to`.
    pub from: Option<String>,
    /// Last local date, `YYYY-MM-DD`; needs `from`.
    pub to: Option<String>,
}

impl TotalsInput {
    /// The period to total.
    ///
    /// # Errors
    /// A plain message when the fields do not name exactly one month, year or date range.
    pub fn period(&self) -> Result<TotalsPeriod, String> {
        match (self.year, self.month, &self.from, &self.to) {
            (Some(year), Some(month), None, None) => Ok(TotalsPeriod::Month { year, month }),
            (Some(year), None, None, None) => Ok(TotalsPeriod::Year { year }),
            (None, None, Some(from), Some(to)) => Ok(TotalsPeriod::Range {
                from: from.clone(),
                to: to.clone(),
            }),
            _ => Err("Give a year, a year and a month, or a from and a to date. \
                      Do not mix them."
                .to_owned()),
        }
    }
}

/// Input of `get_sleep_summary`.
#[derive(Debug, Deserialize, JsonSchema)]
#[schemars(crate = "rmcp::schemars")]
pub struct SleepRangeInput {
    /// Profile ID from `list_profiles`.
    pub profile_id: String,
    /// `day1`, `days7`, `weeks4`, `year1`, `all` or `custom`.
    pub range: String,
    /// First local date, `YYYY-MM-DD`; only for `custom`.
    pub start_date: Option<String>,
    /// Last local date to include, `YYYY-MM-DD`.
    pub end_date: String,
}

impl SleepRangeInput {
    /// The range as a [`HealthRange`].
    ///
    /// # Errors
    /// A plain message when `range` is not one of the six names.
    pub fn parsed_range(&self) -> Result<HealthRange, String> {
        parse_range(&self.range)
    }
}

/// Input of `get_training_fitness`.
#[derive(Debug, Deserialize, JsonSchema)]
#[schemars(crate = "rmcp::schemars")]
pub struct TrainingFitnessInput {
    /// Profile ID from `list_profiles`.
    pub profile_id: String,
    /// `day1`, `days7`, `weeks4`, `year1`, `all` or `custom`.
    pub range: String,
    /// First local date, `YYYY-MM-DD`; only for `custom`.
    pub start_date: Option<String>,
    /// Last local date to include, `YYYY-MM-DD`.
    pub end_date: String,
    /// A sport key such as `running`; omit for the overall values.
    pub sport: Option<String>,
}

impl TrainingFitnessInput {
    /// The range as a [`HealthRange`].
    ///
    /// # Errors
    /// A plain message when `range` is not one of the six names.
    pub fn parsed_range(&self) -> Result<HealthRange, String> {
        parse_range(&self.range)
    }
}

/// A range name as a [`HealthRange`], ignoring case and spaces around it.
fn parse_range(range: &str) -> Result<HealthRange, String> {
    match range.trim().to_ascii_lowercase().as_str() {
        "day1" => Ok(HealthRange::Day1),
        "days7" => Ok(HealthRange::Days7),
        "weeks4" => Ok(HealthRange::Weeks4),
        "year1" => Ok(HealthRange::Year1),
        "all" => Ok(HealthRange::All),
        "custom" => Ok(HealthRange::Custom),
        _ => Err("Unknown range. Use day1, days7, weeks4, year1, all or custom.".to_owned()),
    }
}

/// Input of `run_sql`.
#[derive(Debug, Deserialize, JsonSchema)]
#[schemars(crate = "rmcp::schemars")]
pub struct SqlInput {
    /// Profile ID from `list_profiles`.
    pub profile_id: String,
    /// Exactly one SQLite SELECT statement.
    pub sql: String,
}

/// Input of `get_app_logs`.
#[derive(Debug, Deserialize, JsonSchema)]
#[schemars(crate = "rmcp::schemars")]
pub struct LogsInput {
    /// Optional severity filter: `info`, `warn` or `error`.
    pub level: Option<String>,
    /// Optional subsystem filter, for example `app`, `profile`, `import`, `rebuild`, `watch`, `mcp`.
    pub target: Option<String>,
    /// Maximum entries to return (default 200, max 500).
    pub limit: Option<u32>,
}

impl LogsInput {
    /// Converts `level` into [`vault_core::logging::LogLevel`].
    ///
    /// # Errors
    /// Plain message when `level` is not one of `info`, `warn`, `warning`, `error`.
    pub fn parsed_level(&self) -> Result<Option<vault_core::logging::LogLevel>, String> {
        let Some(raw) = self
            .level
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            return Ok(None);
        };
        match raw.to_ascii_lowercase().as_str() {
            "info" => Ok(Some(vault_core::logging::LogLevel::Info)),
            "warn" | "warning" => Ok(Some(vault_core::logging::LogLevel::Warn)),
            "error" => Ok(Some(vault_core::logging::LogLevel::Error)),
            "all" => Ok(None),
            _ => Err("Unknown log level. Use info, warn, error or all.".to_owned()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn totals(
        year: Option<i32>,
        month: Option<u8>,
        from: Option<&str>,
        to: Option<&str>,
    ) -> TotalsInput {
        TotalsInput {
            profile_id: String::new(),
            year,
            month,
            from: from.map(str::to_owned),
            to: to.map(str::to_owned),
        }
    }

    #[test]
    fn totals_input_names_one_month_year_or_range() {
        assert_eq!(
            totals(Some(2026), Some(11), None, None).period(),
            Ok(TotalsPeriod::Month {
                year: 2026,
                month: 11
            })
        );
        assert_eq!(
            totals(Some(2019), None, None, None).period(),
            Ok(TotalsPeriod::Year { year: 2019 })
        );
        assert_eq!(
            totals(None, None, Some("2019-01-01"), Some("2019-03-31")).period(),
            Ok(TotalsPeriod::Range {
                from: "2019-01-01".into(),
                to: "2019-03-31".into()
            })
        );
    }

    #[test]
    fn totals_input_refuses_missing_or_mixed_fields() {
        for input in [
            totals(None, None, None, None),
            totals(None, Some(3), None, None),
            totals(None, None, Some("2019-01-01"), None),
            totals(None, None, None, Some("2019-01-01")),
            totals(Some(2019), None, Some("2019-01-01"), Some("2019-02-01")),
            totals(Some(2019), Some(1), Some("2019-01-01"), Some("2019-02-01")),
        ] {
            let error = input.period().unwrap_err();
            assert!(error.contains("Do not mix them"), "{error}");
        }
    }

    #[test]
    fn list_input_copies_every_filter_field() {
        let input = ListActivitiesInput {
            profile_id: String::new(),
            sport: Some("cycling".into()),
            year: Some(2019),
            from: Some("2019-02-01".into()),
            to: Some("2019-02-28".into()),
        };
        assert_eq!(
            input.filter(),
            ActivityFilter {
                sport: Some("cycling".into()),
                year: Some(2019),
                from: Some("2019-02-01".into()),
                to: Some("2019-02-28".into()),
            }
        );
    }

    fn range_input(range: &str) -> TrainingFitnessInput {
        TrainingFitnessInput {
            profile_id: String::new(),
            range: range.into(),
            start_date: None,
            end_date: "2024-03-02".into(),
            sport: None,
        }
    }

    fn property_names<T: rmcp::schemars::JsonSchema>() -> Vec<String> {
        let schema = serde_json::to_value(rmcp::schemars::schema_for!(T)).unwrap();
        let mut names: Vec<String> = schema["properties"]
            .as_object()
            .unwrap()
            .keys()
            .cloned()
            .collect();
        names.sort();
        names
    }

    #[test]
    fn only_the_training_tool_offers_a_sport() {
        assert_eq!(
            property_names::<SleepRangeInput>(),
            ["end_date", "profile_id", "range", "start_date"]
        );
        assert_eq!(
            property_names::<TrainingFitnessInput>(),
            ["end_date", "profile_id", "range", "sport", "start_date"]
        );
        let sleep = SleepRangeInput {
            profile_id: String::new(),
            range: "Year1".into(),
            start_date: None,
            end_date: "2024-03-02".into(),
        };
        assert_eq!(sleep.parsed_range(), Ok(HealthRange::Year1));
        assert!(sleep_range_error("week").starts_with("Unknown range"));
    }

    fn sleep_range_error(range: &str) -> String {
        SleepRangeInput {
            profile_id: String::new(),
            range: range.into(),
            start_date: None,
            end_date: "2024-03-02".into(),
        }
        .parsed_range()
        .unwrap_err()
    }

    #[test]
    fn range_input_names_each_health_range() {
        for (name, range) in [
            ("day1", HealthRange::Day1),
            ("days7", HealthRange::Days7),
            ("weeks4", HealthRange::Weeks4),
            ("year1", HealthRange::Year1),
            ("all", HealthRange::All),
            (" Custom ", HealthRange::Custom),
        ] {
            assert_eq!(range_input(name).parsed_range(), Ok(range));
        }
        let error = range_input("week").parsed_range().unwrap_err();
        assert!(error.starts_with("Unknown range"), "{error}");
    }
}
