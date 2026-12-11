//! Date windows and buckets for the Garmin Connect JSON pages (Sleep, Hydration, Training &
//! Fitness), ADR-017.
//!
//! Every JSON table holds a `calendar_date` (`YYYY-MM-DD`) that Garmin already set in the
//! owner's local time, so the windows are plain civil-day arithmetic: no query reads the
//! Mac's time zone. The ranges match the Heart Rate and Steps pages.

use super::health_common::{
    DAILY_SPAN_MAX_DAYS, HealthGranularity, HealthRange, WEEKLY_SPAN_MAX_DAYS, month_label,
    month_starts_between, resolve_custom_bounds, short_day_label,
};
use super::period::{format_local_date, monday_of_week, parse_local_days};
use crate::Result;

/// The days a summary covers and how they are grouped.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Window {
    pub granularity: HealthGranularity,
    pub start_date: String,
    pub end_date: String,
}

/// One chart bucket: a day, a week (from its Monday) or a month (from its 1st).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Bucket {
    /// First day of the bucket, `YYYY-MM-DD`.
    pub date: String,
    /// Short label for the chart axis.
    pub label: String,
}

/// Every year that has a `calendar_date` in one of `tables`, newest first. Only the date
/// text is read, so the result never depends on the Mac's time zone.
pub(super) fn calendar_years(conn: &rusqlite::Connection, tables: &[&str]) -> Result<Vec<i32>> {
    let union = tables
        .iter()
        .map(|t| format!("SELECT CAST(substr(calendar_date, 1, 4) AS INTEGER) AS year FROM {t}"))
        .collect::<Vec<_>>()
        .join(" UNION ");
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT DISTINCT year FROM ({union}) WHERE year IS NOT NULL ORDER BY year DESC"
    ))?;
    let years = stmt.query_map([], |r| r.get::<_, i32>(0))?;
    Ok(years.collect::<rusqlite::Result<_>>()?)
}

/// The window for `range` ending on `end_date`. `All` spans `bounds` (the table's first and
/// last date), or just `end_date` when the table is empty.
///
/// # Errors
/// [`crate::Error::InvalidInput`] for an invalid date, or a custom range with no start date
/// or a start after its end.
pub(super) fn window(
    range: HealthRange,
    start_date: Option<&str>,
    end_date: &str,
    bounds: Option<(String, String)>,
) -> Result<Window> {
    let end_days = parse_local_days(end_date)?;
    let end = format_local_date(end_days);
    let fixed = |days_back: i64, granularity| Window {
        granularity,
        start_date: format_local_date(end_days - days_back),
        end_date: end.clone(),
    };
    Ok(match range {
        HealthRange::Day1 => fixed(0, HealthGranularity::Daily),
        HealthRange::Days7 => fixed(6, HealthGranularity::Daily),
        HealthRange::Weeks4 => fixed(27, HealthGranularity::Daily),
        HealthRange::Year1 => Window {
            granularity: HealthGranularity::Weekly,
            start_date: format_local_date(monday_of_week(end_days) - 51 * 7),
            end_date: end.clone(),
        },
        HealthRange::All => match bounds {
            Some((first, last)) => span(parse_local_days(&first)?, parse_local_days(&last)?),
            None => fixed(0, HealthGranularity::Daily),
        },
        HealthRange::Custom => {
            let (start_days, end_days, _, _) = resolve_custom_bounds(start_date, end_date)?;
            span(start_days, end_days)
        }
    })
}

/// Daily up to about two months, weekly up to about a year, monthly beyond.
fn span(start_days: i64, end_days: i64) -> Window {
    let days = end_days - start_days + 1;
    let granularity = if days <= DAILY_SPAN_MAX_DAYS {
        HealthGranularity::Daily
    } else if days <= WEEKLY_SPAN_MAX_DAYS {
        HealthGranularity::Weekly
    } else {
        HealthGranularity::Monthly
    };
    // The window keeps its exact first day, so a filter never reaches back before it; only
    // the week buckets start on the Monday (see `buckets`).
    Window {
        granularity,
        start_date: format_local_date(start_days),
        end_date: format_local_date(end_days),
    }
}

impl Window {
    /// Every bucket of the window, oldest first, including empty ones.
    pub(super) fn buckets(&self) -> Result<Vec<Bucket>> {
        let first = parse_local_days(&self.start_date)?;
        let end = parse_local_days(&self.end_date)?;
        let days = |start: i64, step: usize| {
            (start..=end).step_by(step).map(|day| Bucket {
                date: format_local_date(day),
                label: short_day_label(day),
            })
        };
        Ok(match self.granularity {
            HealthGranularity::Intraday | HealthGranularity::Daily => days(first, 1).collect(),
            HealthGranularity::Weekly => days(monday_of_week(first), 7).collect(),
            HealthGranularity::Monthly => month_starts_between(&self.start_date, &self.end_date)?
                .into_iter()
                .map(|(date, year, month)| Bucket {
                    date,
                    label: month_label(year, month),
                })
                .collect(),
        })
    }

    /// The bucket `calendar_date` falls in: its own date, its week's Monday or its month's
    /// 1st.
    pub(super) fn bucket_of(&self, calendar_date: &str) -> Result<String> {
        Ok(match self.granularity {
            HealthGranularity::Intraday | HealthGranularity::Daily => calendar_date.to_owned(),
            HealthGranularity::Weekly => {
                format_local_date(monday_of_week(parse_local_days(calendar_date)?))
            }
            HealthGranularity::Monthly => format!("{}-01", &calendar_date[..7]),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dates(w: &Window) -> Vec<String> {
        w.buckets().unwrap().into_iter().map(|b| b.date).collect()
    }

    #[test]
    fn fixed_ranges_end_on_the_given_day() {
        let day = window(HealthRange::Day1, None, "2024-03-10", None).unwrap();
        assert_eq!(dates(&day), ["2024-03-10"]);
        let week = window(HealthRange::Days7, None, "2024-03-10", None).unwrap();
        assert_eq!(week.start_date, "2024-03-04");
        assert_eq!(week.buckets().unwrap().len(), 7);
        let month = window(HealthRange::Weeks4, None, "2024-03-10", None).unwrap();
        assert_eq!(month.buckets().unwrap().len(), 28);
        let year = window(HealthRange::Year1, None, "2024-03-10", None).unwrap();
        assert_eq!(year.granularity, HealthGranularity::Weekly);
        let weeks = dates(&year);
        assert_eq!(weeks.len(), 52);
        assert_eq!(weeks[51], "2024-03-04");
        assert_eq!(year.bucket_of("2024-03-10").unwrap(), "2024-03-04");
    }

    #[test]
    fn all_and_custom_pick_the_grouping_from_the_span() {
        let bounds = Some(("2023-01-15".to_owned(), "2024-03-10".to_owned()));
        let all = window(HealthRange::All, None, "2024-12-31", bounds).unwrap();
        assert_eq!(all.granularity, HealthGranularity::Monthly);
        assert_eq!(dates(&all).first().map(String::as_str), Some("2023-01-01"));
        assert_eq!(all.bucket_of("2023-02-28").unwrap(), "2023-02-01");
        let empty = window(HealthRange::All, None, "2024-03-10", None).unwrap();
        assert_eq!(dates(&empty), ["2024-03-10"]);
        let custom = window(HealthRange::Custom, Some("2024-01-03"), "2024-03-10", None).unwrap();
        assert_eq!(custom.granularity, HealthGranularity::Weekly);
        assert_eq!(custom.start_date, "2024-01-03");
        assert_eq!(
            dates(&custom).first().map(String::as_str),
            Some("2024-01-01")
        );
        let short = window(HealthRange::Custom, Some("2024-03-01"), "2024-03-10", None).unwrap();
        assert_eq!(short.granularity, HealthGranularity::Daily);
        assert!(window(HealthRange::Custom, None, "2024-03-10", None).is_err());
        assert!(window(HealthRange::Days7, None, "2024-13-10", None).is_err());
    }

    #[test]
    fn a_year_that_starts_midweek_keeps_its_first_day() {
        let year = window(HealthRange::Custom, Some("2025-01-01"), "2025-12-31", None).unwrap();
        assert_eq!(year.granularity, HealthGranularity::Weekly);
        assert_eq!(
            (year.start_date.as_str(), year.end_date.as_str()),
            ("2025-01-01", "2025-12-31")
        );
        // The first week bucket still starts on the Monday, so bucket_of finds it.
        let weeks = dates(&year);
        assert_eq!(weeks.first().map(String::as_str), Some("2024-12-30"));
        assert_eq!(weeks.last().map(String::as_str), Some("2025-12-29"));
        assert_eq!(year.bucket_of("2025-01-01").unwrap(), "2024-12-30");
    }

    #[test]
    fn span_thresholds_are_inclusive() {
        let daily = span(0, DAILY_SPAN_MAX_DAYS - 1);
        assert_eq!(daily.granularity, HealthGranularity::Daily);
        let weekly = span(0, DAILY_SPAN_MAX_DAYS);
        assert_eq!(weekly.granularity, HealthGranularity::Weekly);
        let still_weekly = span(0, WEEKLY_SPAN_MAX_DAYS - 1);
        assert_eq!(still_weekly.granularity, HealthGranularity::Weekly);
        let monthly = span(0, WEEKLY_SPAN_MAX_DAYS);
        assert_eq!(monthly.granularity, HealthGranularity::Monthly);
    }
}
