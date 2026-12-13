//! Activity, totals, SQL and diagnostic-log tool inputs.

use rmcp::schemars::JsonSchema;
use serde::Deserialize;
use vault_core::logging::LogLevel;
use vault_core::queries::{ActivityFilter, TotalsPeriod};

/// Input of `list_activities`. Filters are combined with AND.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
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
#[serde(deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
pub struct ActivityInput {
    /// Profile ID from `list_profiles`.
    pub profile_id: String,
    /// Activity `id` from `list_activities`.
    pub activity_id: i64,
}

/// Input of `get_totals`: give `year`, or `year` and `month`, or `from` and `to`.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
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

/// Input of `get_monthly_distance`.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
pub struct MonthlyDistanceInput {
    /// Profile ID from `list_profiles`.
    pub profile_id: String,
    /// Local calendar year, for example `2026`.
    pub year: i32,
}

/// Input of `run_sql`.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
pub struct SqlInput {
    /// Profile ID from `list_profiles`.
    pub profile_id: String,
    /// Exactly one SQLite SELECT statement.
    pub sql: String,
}

/// Input of `get_app_logs`.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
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
    /// Converts `level` into [`LogLevel`].
    ///
    /// # Errors
    /// Plain message when `level` is not one of `info`, `warn`, `warning`, `error` or `all`.
    pub fn parsed_level(&self) -> Result<Option<LogLevel>, String> {
        let Some(raw) = self
            .level
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            return Ok(None);
        };
        match raw.to_ascii_lowercase().as_str() {
            "info" => Ok(Some(LogLevel::Info)),
            "warn" | "warning" => Ok(Some(LogLevel::Warn)),
            "error" => Ok(Some(LogLevel::Error)),
            "all" => Ok(None),
            _ => Err("Unknown log level. Use info, warn, error or all.".to_owned()),
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::mcp::params::{assert_refuses_field, property_names, schema_denies_extra_fields};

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

    #[test]
    fn activity_inputs_refuse_unknown_or_misnamed_fields() {
        assert_refuses_field::<ListActivitiesInput>(
            json!({ "profile_id": "p", "start_date": "2026-01-01" }),
            "start_date",
        );
        assert_refuses_field::<ListActivitiesInput>(
            json!({ "profile_id": "p", "sportKey": "running" }),
            "sportKey",
        );
        assert_refuses_field::<ActivityInput>(
            json!({ "profile_id": "p", "activityId": 1 }),
            "activityId",
        );
        assert_refuses_field::<TotalsInput>(
            json!({ "profile_id": "p", "start": "2026-01-01" }),
            "start",
        );
        assert_refuses_field::<MonthlyDistanceInput>(
            json!({ "profile_id": "p", "year": 2026, "sport": "running" }),
            "sport",
        );
        assert_refuses_field::<SqlInput>(
            json!({ "profile_id": "p", "query": "SELECT 1" }),
            "query",
        );
        assert_refuses_field::<LogsInput>(json!({ "severity": "error" }), "severity");
        assert!(schema_denies_extra_fields::<ListActivitiesInput>());
        assert!(schema_denies_extra_fields::<ActivityInput>());
        assert!(schema_denies_extra_fields::<TotalsInput>());
        assert!(schema_denies_extra_fields::<MonthlyDistanceInput>());
        assert!(schema_denies_extra_fields::<SqlInput>());
        assert!(schema_denies_extra_fields::<LogsInput>());
    }

    #[test]
    fn activity_inputs_still_take_their_own_fields() {
        let list: ListActivitiesInput = serde_json::from_value(json!({
            "profile_id": "p", "sport": "running", "year": 2026, "from": "2026-01-01", "to": "2026-02-01"
        }))
        .unwrap();
        assert_eq!(list.year, Some(2026));
        let logs: LogsInput = serde_json::from_value(json!({})).unwrap();
        assert!(logs.level.is_none());
        assert_eq!(
            property_names::<ListActivitiesInput>(),
            ["from", "profile_id", "sport", "to", "year"]
        );
        assert_eq!(property_names::<SqlInput>(), ["profile_id", "sql"]);
        assert_eq!(property_names::<LogsInput>(), ["level", "limit", "target"]);
    }

    #[test]
    fn monthly_distance_schema_has_profile_and_year() {
        assert_eq!(
            property_names::<MonthlyDistanceInput>(),
            ["profile_id", "year"]
        );
    }
}
