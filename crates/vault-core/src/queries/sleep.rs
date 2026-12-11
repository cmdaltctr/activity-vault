//! Sleep and abnormal heart-rate reads from Garmin Connect JSON (ADR-017, design D5).
//!
//! Nights are grouped by Garmin's `calendar_date`, so the result never depends on the
//! Mac's time zone.

use std::collections::BTreeMap;

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use ts_rs::TS;

use super::health_common::{HealthGranularity, HealthRange};
use super::json_range::{calendar_years, window};
use super::period::parse_local_days;
use crate::{Error, Result};

/// One bar of the sleep chart: the average night of a day, week or month.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SleepPoint {
    /// Axis label.
    pub label: String,
    /// First day of the bucket, `YYYY-MM-DD`.
    pub date: String,
    /// Nights with data in the bucket. 0 means a gap.
    pub nights: u32,
    pub deep_s: Option<u32>,
    pub light_s: Option<u32>,
    /// `None` when no night in the bucket has REM (older watches).
    pub rem_s: Option<u32>,
    pub awake_s: Option<u32>,
}

/// The night shown on the `1 Day` view.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SleepNightDetail {
    /// Seconds since 1970 (UTC).
    #[ts(type = "number | null")]
    pub sleep_start_utc: Option<i64>,
    #[ts(type = "number | null")]
    pub sleep_end_utc: Option<i64>,
    /// Garmin's confirmation, for example `ENHANCED_CONFIRMED_FINAL`.
    pub confirmation: Option<String>,
    pub retro: bool,
}

/// Sleep for a range ending on `end_date`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SleepSummary {
    pub granularity: HealthGranularity,
    pub start_date: String,
    pub end_date: String,
    /// Nights with data in the range.
    pub nights: u32,
    /// Average deep + light + REM per night, in seconds.
    pub avg_total_s: Option<u32>,
    pub avg_deep_s: Option<u32>,
    pub avg_light_s: Option<u32>,
    pub avg_rem_s: Option<u32>,
    pub avg_awake_s: Option<u32>,
    /// The night itself, for the `1 Day` range only.
    pub night: Option<SleepNightDetail>,
    pub points: Vec<SleepPoint>,
    /// Every year with a night, newest first, for the Year picker.
    pub available_years: Vec<i32>,
}

/// One abnormal heart-rate alert for the Heart Rate page. The device is never returned.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AbnormalHrEventRow {
    pub calendar_date: String,
    /// Seconds since 1970 (UTC).
    #[ts(type = "number")]
    pub event_utc: i64,
    pub hr_value: u8,
    pub threshold_value: Option<u8>,
}

/// The stage seconds of one night.
#[derive(Debug, Clone, Copy, Default)]
struct Stages {
    deep: Option<u32>,
    light: Option<u32>,
    rem: Option<u32>,
    awake: Option<u32>,
}

impl Stages {
    fn total(self) -> Option<u32> {
        let parts = [self.deep, self.light, self.rem];
        parts
            .iter()
            .any(Option::is_some)
            .then(|| parts.iter().flatten().sum())
    }
}

/// Collects values and gives their rounded mean.
#[derive(Debug, Default)]
struct Mean {
    sum: u64,
    count: u64,
}

impl Mean {
    fn add(&mut self, value: Option<u32>) {
        if let Some(v) = value {
            self.sum += u64::from(v);
            self.count += 1;
        }
    }

    fn get(&self) -> Option<u32> {
        (self.count > 0)
            .then(|| u32::try_from((self.sum + self.count / 2) / self.count).unwrap_or(u32::MAX))
    }
}

#[derive(Debug, Default)]
struct StageMeans {
    nights: u32,
    deep: Mean,
    light: Mean,
    rem: Mean,
    awake: Mean,
    total: Mean,
}

impl StageMeans {
    fn add(&mut self, s: Stages) {
        self.nights += 1;
        self.deep.add(s.deep);
        self.light.add(s.light);
        self.rem.add(s.rem);
        self.awake.add(s.awake);
        self.total.add(s.total());
    }
}

/// Sleep for `range` ending on `end_date` (`YYYY-MM-DD`). `start_date` is for `Custom`.
///
/// # Errors
/// [`Error::InvalidInput`] for an invalid date or custom range; [`Error::Sqlite`] when a
/// read fails.
pub fn get_sleep_summary(
    conn: &Connection,
    range: HealthRange,
    start_date: Option<&str>,
    end_date: &str,
) -> Result<SleepSummary> {
    let bounds: Option<(Option<String>, Option<String>)> = conn
        .prepare_cached("SELECT MIN(calendar_date), MAX(calendar_date) FROM sleep_nights")?
        .query_row([], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?;
    let bounds = bounds.and_then(|(first, last)| first.zip(last));
    let w = window(range, start_date, end_date, bounds)?;
    let mut overall = StageMeans::default();
    let mut by_bucket: BTreeMap<String, StageMeans> = BTreeMap::new();
    let mut stmt = conn.prepare_cached(
        "SELECT calendar_date, deep_sleep_s, light_sleep_s, rem_sleep_s, awake_sleep_s \
         FROM sleep_nights WHERE calendar_date BETWEEN ?1 AND ?2 ORDER BY calendar_date",
    )?;
    let rows = stmt.query_map(params![w.start_date, w.end_date], |r| {
        Ok((
            r.get::<_, String>(0)?,
            Stages {
                deep: r.get(1)?,
                light: r.get(2)?,
                rem: r.get(3)?,
                awake: r.get(4)?,
            },
        ))
    })?;
    for row in rows {
        let (date, stages) = row?;
        overall.add(stages);
        by_bucket
            .entry(w.bucket_of(&date)?)
            .or_default()
            .add(stages);
    }
    let points = w
        .buckets()?
        .into_iter()
        .map(|b| {
            let m = by_bucket.remove(&b.date).unwrap_or_default();
            SleepPoint {
                label: b.label,
                date: b.date,
                nights: m.nights,
                deep_s: m.deep.get(),
                light_s: m.light.get(),
                rem_s: m.rem.get(),
                awake_s: m.awake.get(),
            }
        })
        .collect();
    let night = if range == HealthRange::Day1 {
        night_detail(conn, &w.end_date)?
    } else {
        None
    };
    Ok(SleepSummary {
        granularity: w.granularity,
        start_date: w.start_date,
        end_date: w.end_date,
        nights: overall.nights,
        avg_total_s: overall.total.get(),
        avg_deep_s: overall.deep.get(),
        avg_light_s: overall.light.get(),
        avg_rem_s: overall.rem.get(),
        avg_awake_s: overall.awake.get(),
        night,
        points,
        available_years: calendar_years(conn, &["sleep_nights"])?,
    })
}

fn night_detail(conn: &Connection, date: &str) -> Result<Option<SleepNightDetail>> {
    Ok(conn
        .prepare_cached(
            "SELECT sleep_start_utc, sleep_end_utc, confirmation_type, retro \
             FROM sleep_nights WHERE calendar_date = ?1",
        )?
        .query_row([date], |r| {
            Ok(SleepNightDetail {
                sleep_start_utc: r.get(0)?,
                sleep_end_utc: r.get(1)?,
                confirmation: r.get(2)?,
                retro: r.get(3)?,
            })
        })
        .optional()?)
}

/// Abnormal heart-rate alerts dated `start_date` to `end_date` (inclusive), oldest first.
///
/// # Errors
/// [`Error::InvalidInput`] for an invalid date or a start after the end; [`Error::Sqlite`]
/// when the read fails.
pub fn list_abnormal_hr_events(
    conn: &Connection,
    start_date: &str,
    end_date: &str,
) -> Result<Vec<AbnormalHrEventRow>> {
    if parse_local_days(start_date)? > parse_local_days(end_date)? {
        return Err(Error::InvalidInput(
            "Start date must be on or before end date.".into(),
        ));
    }
    let mut stmt = conn.prepare_cached(
        "SELECT calendar_date, event_utc, hr_value, threshold_value FROM abnormal_hr_events \
         WHERE calendar_date BETWEEN ?1 AND ?2 ORDER BY event_utc, hr_value",
    )?;
    let rows = stmt.query_map(params![start_date, end_date], |r| {
        Ok(AbnormalHrEventRow {
            calendar_date: r.get(0)?,
            event_utc: r.get(1)?,
            hr_value: r.get(2)?,
            threshold_value: r.get(3)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

#[cfg(test)]
#[path = "sleep_tests.rs"]
mod tests;
