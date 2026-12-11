//! `DI-Connect-Wellness`: sleep nights and abnormal heart-rate alerts (ADR-017, D4).

use rusqlite::{Connection, OptionalExtension, params};
use serde_json::Value;

use super::fields::{count, date, flag, integer, records, text, utc_date, utc_seconds};
use super::keeps_new;
use crate::Result;

/// One night from `*_sleepData.json`. Seconds are `None` when missing or negative.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SleepNight {
    pub calendar_date: String,
    pub start_utc: Option<i64>,
    pub end_utc: Option<i64>,
    pub deep_s: Option<i64>,
    pub light_s: Option<i64>,
    pub rem_s: Option<i64>,
    pub awake_s: Option<i64>,
    pub unmeasurable_s: Option<i64>,
    pub confirmation: Option<String>,
    pub retro: bool,
}

/// One alert from `*_AbnormalHrEvents.json`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AbnormalHrEvent {
    pub calendar_date: String,
    pub event_utc: i64,
    pub hr_value: i64,
    pub threshold: Option<i64>,
    pub device_serial: Option<i64>,
}

/// Lowest and highest plausible heart rate, as the schema checks.
const HR_RANGE: std::ops::RangeInclusive<i64> = 20..=250;

/// Reads every night with a calendar date. Other records are skipped.
pub(super) fn parse_sleep(value: &Value) -> Vec<SleepNight> {
    records(value, &[])
        .into_iter()
        .filter_map(|r| {
            Some(SleepNight {
                calendar_date: date(r, "calendarDate")?,
                start_utc: utc_seconds(r, &["sleepStartTimestampGMT"]),
                end_utc: utc_seconds(r, &["sleepEndTimestampGMT"]),
                deep_s: count(r, "deepSleepSeconds"),
                light_s: count(r, "lightSleepSeconds"),
                rem_s: count(r, "remSleepSeconds"),
                awake_s: count(r, "awakeSleepSeconds"),
                unmeasurable_s: count(r, "unmeasurableSeconds"),
                confirmation: text(r, "sleepWindowConfirmationType"),
                retro: flag(r, "retro"),
            })
        })
        .collect()
}

/// Reads every alert with a time and a plausible heart rate. Its date is the export's
/// `calendarDate`, or the UTC day of the alert when that is missing.
pub(super) fn parse_abnormal_hr(value: &Value) -> Vec<AbnormalHrEvent> {
    records(value, &[])
        .into_iter()
        .filter_map(|r| {
            let event_utc = utc_seconds(r, &["abnormalHrEventGMT"])?;
            let hr_value = integer(r, "abnormalHrValue").filter(|hr| HR_RANGE.contains(hr))?;
            Some(AbnormalHrEvent {
                calendar_date: date(r, "calendarDate").unwrap_or_else(|| utc_date(event_utc)),
                event_utc,
                hr_value,
                threshold: integer(r, "abnormalHrThresholdValue")
                    .filter(|hr| HR_RANGE.contains(hr)),
                device_serial: integer(r, "deviceId")
                    .filter(|id| (0..=i64::from(u32::MAX)).contains(id)),
            })
        })
        .collect()
}

/// How sure Garmin is of a night: higher wins a merge.
fn confirmation_rank(confirmation: Option<&str>) -> u8 {
    match confirmation {
        Some(
            "ENHANCED_CONFIRMED_FINAL" | "ENHANCED_CONFIRMED" | "CONFIRMED" | "CONFIRMED_FINAL",
        ) => 3,
        Some("AUTO_CONFIRMED" | "AUTO_CONFIRMED_FINAL") => 2,
        Some("UNCONFIRMED") => 1,
        _ => 0,
    }
}

/// Merge rank of a night: confirmation, then not retro, then measured sleep, then hash.
type SleepRank = (u8, bool, i64, String);

fn sleep_rank(
    confirmation: Option<&str>,
    retro: bool,
    stages: [Option<i64>; 3],
    sha: &str,
) -> SleepRank {
    let measured = stages.iter().map(|s| s.unwrap_or(0)).sum();
    (
        confirmation_rank(confirmation),
        !retro,
        measured,
        sha.to_owned(),
    )
}

/// Stores each night unless a better one for the same date is already stored.
pub(super) fn store_sleep(conn: &Connection, sha: &str, nights: &[SleepNight]) -> Result<()> {
    let mut read = conn.prepare_cached(
        "SELECT confirmation_type, retro, deep_sleep_s, light_sleep_s, rem_sleep_s, source_sha256 \
         FROM sleep_nights WHERE calendar_date = ?1",
    )?;
    let mut write = conn.prepare_cached(
        "INSERT OR REPLACE INTO sleep_nights (calendar_date, sleep_start_utc, sleep_end_utc, \
         deep_sleep_s, light_sleep_s, rem_sleep_s, awake_sleep_s, unmeasurable_s, \
         confirmation_type, retro, source_sha256) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
    )?;
    for n in nights {
        let stored = read
            .query_row([&n.calendar_date], |r| {
                let confirmation: Option<String> = r.get(0)?;
                Ok(sleep_rank(
                    confirmation.as_deref(),
                    r.get(1)?,
                    [r.get(2)?, r.get(3)?, r.get(4)?],
                    &r.get::<_, String>(5)?,
                ))
            })
            .optional()?;
        let new = sleep_rank(
            n.confirmation.as_deref(),
            n.retro,
            [n.deep_s, n.light_s, n.rem_s],
            sha,
        );
        if keeps_new(stored, &new) {
            write.execute(params![
                n.calendar_date,
                n.start_utc,
                n.end_utc,
                n.deep_s,
                n.light_s,
                n.rem_s,
                n.awake_s,
                n.unmeasurable_s,
                n.confirmation,
                n.retro,
                sha
            ])?;
        }
    }
    Ok(())
}

/// Stores each alert. A repeat of the same alert keeps the fuller row: one with a threshold,
/// then one with a device, then the greater file hash. That is a total order, so the result
/// never depends on which files came first.
pub(super) fn store_abnormal_hr(
    conn: &Connection,
    sha: &str,
    events: &[AbnormalHrEvent],
) -> Result<()> {
    let mut read = conn.prepare_cached(
        "SELECT threshold_value IS NOT NULL, device_serial IS NOT NULL, source_sha256 \
         FROM abnormal_hr_events WHERE event_utc = ?1 AND hr_value = ?2",
    )?;
    let mut write = conn.prepare_cached(
        "INSERT OR REPLACE INTO abnormal_hr_events (event_utc, hr_value, calendar_date, \
         threshold_value, device_serial, source_sha256) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
    )?;
    for e in events {
        let stored = read
            .query_row(params![e.event_utc, e.hr_value], |r| {
                Ok((
                    r.get::<_, bool>(0)?,
                    r.get::<_, bool>(1)?,
                    r.get::<_, String>(2)?,
                ))
            })
            .optional()?;
        let new = (
            e.threshold.is_some(),
            e.device_serial.is_some(),
            sha.to_owned(),
        );
        if keeps_new(stored, &new) {
            write.execute(params![
                e.event_utc,
                e.hr_value,
                e.calendar_date,
                e.threshold,
                e.device_serial,
                sha
            ])?;
        }
    }
    Ok(())
}

#[cfg(test)]
#[path = "wellness_tests.rs"]
mod tests;
