//! Daily hydration from Garmin Connect `HydrationLogFile_*.json` (ADR-017, design D5).
//!
//! Each day sums its entries: cups, undos (negative volumes) and sweat loss. A day's net
//! intake is never shown below 0, which happens when an undo's cup is outside the export.
//! Days are Garmin's `calendar_date`, so the result never depends on the Mac's time zone.

use std::collections::BTreeMap;

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use ts_rs::TS;

use super::health_common::{HealthGranularity, HealthRange};
use super::json_range::window;
use crate::Result;

/// One bar of the hydration chart: the average day of a day, week or month, in millilitres.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct HydrationPoint {
    pub label: String,
    /// First day of the bucket, `YYYY-MM-DD`.
    pub date: String,
    /// Days with entries in the bucket. 0 means a gap.
    pub days: u32,
    pub intake_ml: Option<u32>,
    /// Sweat loss Garmin estimated from activities.
    pub estimated_sweat_loss_ml: Option<u32>,
    /// Sweat loss the owner measured.
    pub measured_sweat_loss_ml: Option<u32>,
}

/// Hydration for a range ending on `end_date`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct HydrationSummary {
    /// True when the profile has any hydration entry: the Overview card shows only then.
    pub has_data: bool,
    pub granularity: HealthGranularity,
    pub start_date: String,
    pub end_date: String,
    /// Days with entries in the range.
    pub days: u32,
    pub avg_intake_ml: Option<u32>,
    pub avg_estimated_sweat_loss_ml: Option<u32>,
    pub avg_measured_sweat_loss_ml: Option<u32>,
    pub points: Vec<HydrationPoint>,
}

/// One day's sums, in millilitres.
#[derive(Debug, Clone, Copy)]
struct Day {
    intake: f64,
    estimated: Option<f64>,
    measured: Option<f64>,
}

/// Mean of values, rounded to whole millilitres.
#[derive(Debug, Default)]
struct Mean {
    sum: f64,
    count: u32,
}

impl Mean {
    fn add(&mut self, value: Option<f64>) {
        if let Some(v) = value {
            self.sum += v;
            self.count += 1;
        }
    }

    fn get(&self) -> Option<u32> {
        (self.count > 0).then(|| to_ml(self.sum / f64::from(self.count)))
    }
}

/// Whole millilitres, never below 0.
fn to_ml(value: f64) -> u32 {
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)] // clamped to u32 range first
    let ml = value.round().clamp(0.0, f64::from(u32::MAX)) as u32;
    ml
}

#[derive(Debug, Default)]
struct DayMeans {
    days: u32,
    intake: Mean,
    estimated: Mean,
    measured: Mean,
}

impl DayMeans {
    fn add(&mut self, d: Day) {
        self.days += 1;
        self.intake.add(Some(d.intake.max(0.0)));
        self.estimated.add(d.estimated);
        self.measured.add(d.measured);
    }
}

/// Hydration for `range` ending on `end_date` (`YYYY-MM-DD`). `start_date` is for `Custom`.
///
/// # Errors
/// [`crate::Error::InvalidInput`] for an invalid date or custom range;
/// [`crate::Error::Sqlite`] when a read fails.
pub fn get_hydration_summary(
    conn: &Connection,
    range: HealthRange,
    start_date: Option<&str>,
    end_date: &str,
) -> Result<HydrationSummary> {
    let bounds: Option<(Option<String>, Option<String>)> = conn
        .prepare_cached("SELECT MIN(calendar_date), MAX(calendar_date) FROM hydration_logs")?
        .query_row([], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?;
    let bounds = bounds.and_then(|(first, last)| first.zip(last));
    let has_data = bounds.is_some();
    let w = window(range, start_date, end_date, bounds)?;
    let mut stmt = conn.prepare_cached(
        "SELECT calendar_date, SUM(value_ml), SUM(estimated_sweat_loss_ml), \
         SUM(measured_sweat_loss_ml) FROM hydration_logs \
         WHERE calendar_date BETWEEN ?1 AND ?2 GROUP BY calendar_date ORDER BY calendar_date",
    )?;
    let rows = stmt.query_map(params![w.start_date, w.end_date], |r| {
        Ok((
            r.get::<_, String>(0)?,
            Day {
                intake: r.get(1)?,
                estimated: r.get(2)?,
                measured: r.get(3)?,
            },
        ))
    })?;
    let mut overall = DayMeans::default();
    let mut by_bucket: BTreeMap<String, DayMeans> = BTreeMap::new();
    for row in rows {
        let (date, day) = row?;
        overall.add(day);
        by_bucket.entry(w.bucket_of(&date)?).or_default().add(day);
    }
    let points = w
        .buckets()?
        .into_iter()
        .map(|b| {
            let m = by_bucket.remove(&b.date).unwrap_or_default();
            HydrationPoint {
                label: b.label,
                date: b.date,
                days: m.days,
                intake_ml: m.intake.get(),
                estimated_sweat_loss_ml: m.estimated.get(),
                measured_sweat_loss_ml: m.measured.get(),
            }
        })
        .collect();
    Ok(HydrationSummary {
        has_data,
        granularity: w.granularity,
        start_date: w.start_date,
        end_date: w.end_date,
        days: overall.days,
        avg_intake_ml: overall.intake.get(),
        avg_estimated_sweat_loss_ml: overall.estimated.get(),
        avg_measured_sweat_loss_ml: overall.measured.get(),
        points,
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::import::garmin_json::test_support::{fixture, store, test_db};

    const FIRST: &str = "DI-Connect-Aggregator/HydrationLogFile_2024-03-01_2024-03-05.json";
    const SECOND: &str = "DI-Connect-Aggregator/HydrationLogFile_2024-03-03_2024-03-07.json";

    #[test]
    fn overlapping_files_sum_each_day_once() {
        let (_dir, mut conn) = test_db();
        store(&mut conn, &fixture(FIRST));
        store(&mut conn, &fixture(SECOND));
        let s = get_hydration_summary(&conn, HealthRange::Days7, None, "2024-03-07").unwrap();
        assert!(s.has_data);
        let day = |date: &str| s.points.iter().find(|p| p.date == date).unwrap();
        assert_eq!(day("2024-03-02").intake_ml, Some(1250));
        assert_eq!(day("2024-03-02").estimated_sweat_loss_ml, Some(650));
        // 250 in, then the same cup undone: 0, counted once though both files hold it.
        assert_eq!(day("2024-03-03").intake_ml, Some(0));
        assert_eq!(day("2024-03-04").measured_sweat_loss_ml, Some(400));
        assert_eq!(day("2024-03-05").days, 0);
        assert_eq!(s.days, 3);
        assert_eq!(s.avg_intake_ml, Some(750));
        assert_eq!(s.avg_estimated_sweat_loss_ml, Some(650));
    }

    #[test]
    fn an_undo_without_its_cup_shows_zero_not_a_negative_day() {
        let (_dir, mut conn) = test_db();
        let undo = json!([{ "calendarDate": "2024-03-02", "timestampLocal": "2024-03-02T08:00:00.0",
                            "valueInML": -250.0 }]);
        store(&mut conn, &serde_json::to_vec(&undo).unwrap());
        let s = get_hydration_summary(&conn, HealthRange::Day1, None, "2024-03-02").unwrap();
        assert_eq!(s.points[0].intake_ml, Some(0));
        assert_eq!(s.points[0].estimated_sweat_loss_ml, None);
    }

    #[test]
    fn weeks_average_their_days_and_an_empty_profile_has_no_data() {
        let (_dir, mut conn) = test_db();
        let entries = json!([
            { "calendarDate": "2024-03-04", "timestampLocal": "a", "valueInML": 1000.0 },
            { "calendarDate": "2024-03-05", "timestampLocal": "a", "valueInML": 2000.0 },
        ]);
        store(&mut conn, &serde_json::to_vec(&entries).unwrap());
        let s = get_hydration_summary(&conn, HealthRange::Year1, None, "2024-03-10").unwrap();
        let week = s.points.last().unwrap();
        assert_eq!(
            (week.date.as_str(), week.days, week.intake_ml),
            ("2024-03-04", 2, Some(1500))
        );
        let (_dir2, empty) = test_db();
        let none = get_hydration_summary(&empty, HealthRange::Days7, None, "2024-03-10").unwrap();
        assert!(!none.has_data);
        assert_eq!(none.avg_intake_ml, None);
        assert_eq!(none.points.len(), 7);
    }

    #[test]
    fn millilitres_round_and_never_go_below_zero() {
        assert_eq!(to_ml(-3.0), 0);
        assert_eq!(to_ml(2.5), 3);
        assert_eq!(to_ml(f64::MAX), u32::MAX);
    }
}
