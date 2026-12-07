//! Local-time periods as half-open ranges of local seconds (design D4).
//!
//! An activity's local start is `start_time_utc + utc_offset_s`. Read that sum as if it
//! were UTC and it gives the wall-clock time the watch showed. Every period here is a
//! range of those "local seconds", worked out with integer maths. Nothing here, and no
//! query in this module, reads the Mac's time zone, so a result never depends on `TZ`.

use crate::{Error, Result};

const SECONDS_PER_DAY: i64 = 86_400;

/// A half-open range `[start, end)` of local seconds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct LocalRange {
    /// First local second inside the range.
    pub start: i64,
    /// First local second after the range.
    pub end: i64,
}

impl LocalRange {
    /// Every activity.
    pub const ALL: Self = Self {
        start: i64::MIN,
        end: i64::MAX,
    };

    /// One local calendar year.
    pub fn year(year: i32) -> Result<Self> {
        check_year(year)?;
        Ok(Self {
            start: day_start(year, 1, 1),
            end: day_start(year + 1, 1, 1),
        })
    }

    /// One local calendar month (`month` is 1 to 12).
    pub fn month(year: i32, month: u8) -> Result<Self> {
        check_year(year)?;
        if !(1..=12).contains(&month) {
            return Err(Error::InvalidInput(format!(
                "Month {month} does not exist. Use a month from 1 to 12."
            )));
        }
        let (next_year, next_month) = if month == 12 {
            (year + 1, 1)
        } else {
            (year, month + 1)
        };
        Ok(Self {
            start: day_start(year, month, 1),
            end: day_start(next_year, next_month, 1),
        })
    }

    /// Local days `from` to `to`, both included, as `YYYY-MM-DD` text.
    pub fn days(from: &str, to: &str) -> Result<Self> {
        Self::days_between(Some(from), Some(to))
    }

    /// Like [`LocalRange::days`], but either end may be open.
    pub fn days_between(from: Option<&str>, to: Option<&str>) -> Result<Self> {
        let start = from.map(parse_local_date).transpose()?;
        let last = to.map(parse_local_date).transpose()?;
        if let (Some(start), Some(last)) = (start, last)
            && start > last
        {
            return Err(Error::InvalidInput(
                "The start date is after the end date. Pick a start date on or before the end date."
                    .into(),
            ));
        }
        Ok(Self {
            start: start.unwrap_or(Self::ALL.start),
            end: last.map_or(Self::ALL.end, |day| day + SECONDS_PER_DAY),
        })
    }

    /// The part of `self` that is also in `other`. May be empty (`start >= end`).
    pub fn intersect(self, other: Self) -> Self {
        Self {
            start: self.start.max(other.start),
            end: self.end.min(other.end),
        }
    }
}

fn check_year(year: i32) -> Result<()> {
    if (1..=9999).contains(&year) {
        Ok(())
    } else {
        Err(Error::InvalidInput(format!(
            "Year {year} is out of range. Use a year from 1 to 9999."
        )))
    }
}

/// Parses a local date `YYYY-MM-DD` into the local second at its midnight.
pub(crate) fn parse_local_date(text: &str) -> Result<i64> {
    Ok(parse_local_days(text)? * SECONDS_PER_DAY)
}

/// Parses a local date `YYYY-MM-DD` into days since `1970-01-01`.
pub(crate) fn parse_local_days(text: &str) -> Result<i64> {
    let (year, month, day) = parse_local_date_parts(text)?;
    Ok(days_from_civil(i64::from(year), u32::from(month), day))
}

/// Parses a local date `YYYY-MM-DD` into `(year, month, day)`.
pub(crate) fn parse_local_date_parts(text: &str) -> Result<(i32, u8, u32)> {
    let invalid = || {
        Error::InvalidInput(format!(
            "\"{text}\" is not a date. Write dates as YYYY-MM-DD, for example 2026-11-30."
        ))
    };
    let bytes = text.as_bytes();
    if bytes.len() != 10 || bytes[4] != b'-' || bytes[7] != b'-' {
        return Err(invalid());
    }
    let number = |range: std::ops::Range<usize>| -> Option<u32> {
        let part = text.get(range)?;
        if part.bytes().all(|b| b.is_ascii_digit()) {
            part.parse().ok()
        } else {
            None
        }
    };
    let (Some(year), Some(month), Some(day)) = (number(0..4), number(5..7), number(8..10)) else {
        return Err(invalid());
    };
    let year = i32::try_from(year).map_err(|_| invalid())?;
    let month = u8::try_from(month).map_err(|_| invalid())?;
    if year < 1 || !(1..=12).contains(&month) || day < 1 || day > days_in_month(year, month) {
        return Err(invalid());
    }
    Ok((year, month, day))
}

/// Formats days since `1970-01-01` as `YYYY-MM-DD` (timezone-independent).
pub(crate) fn format_local_date(days_since_epoch: i64) -> String {
    let (year, month, day) = civil_from_days(days_since_epoch);
    format!("{year:04}-{month:02}-{day:02}")
}

/// Shifts a `YYYY-MM-DD` date by `delta_months` calendar months, clamping the day to the
/// target month's length (for example `2026-08-31` minus 6 months gives `2026-02-28`).
pub(crate) fn shift_months(text: &str, delta_months: i32) -> Result<String> {
    let (year, month, day) = parse_local_date_parts(text)?;
    let total = year * 12 + i32::from(month - 1) + delta_months;
    let new_year = total.div_euclid(12);
    check_year(new_year)?;
    let new_month = u8::try_from(total.rem_euclid(12) + 1).map_err(|_| {
        Error::InvalidInput(format!("Date \"{text}\" shifted out of calendar range."))
    })?;
    let new_day = day.min(days_in_month(new_year, new_month));
    Ok(format!("{new_year:04}-{new_month:02}-{new_day:02}"))
}

/// Days since `1970-01-01` of the Monday on or before `days_since_epoch`.
pub(crate) fn monday_of_week(days_since_epoch: i64) -> i64 {
    let weekday = (days_since_epoch + 3).rem_euclid(7);
    days_since_epoch - weekday
}

fn days_in_month(year: i32, month: u8) -> u32 {
    match month {
        2 if is_leap(year) => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

fn is_leap(year: i32) -> bool {
    (year % 4 == 0 && year % 100 != 0) || year % 400 == 0
}

/// Local second at midnight of a valid date.
fn day_start(year: i32, month: u8, day: u32) -> i64 {
    days_from_civil(i64::from(year), u32::from(month), day) * SECONDS_PER_DAY
}

/// Days since 1970-01-01 in the proleptic Gregorian calendar (H. Hinnant's algorithm).
fn days_from_civil(year: i64, month: u32, day: u32) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let year_of_era = year - era * 400;
    let month_from_march = i64::from((month + 9) % 12);
    let day_of_year = (153 * month_from_march + 2) / 5 + i64::from(day) - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    era * 146_097 + day_of_era - 719_468
}

/// Civil `(year, month, day)` from days since `1970-01-01` (H. Hinnant's algorithm).
pub(crate) fn civil_from_days(days_since_epoch: i64) -> (i64, u32, u32) {
    let z = days_since_epoch + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    (
        year,
        u32::try_from(m).unwrap_or(1),
        u32::try_from(d).unwrap_or(1),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Unix seconds of a UTC date, from SQLite (an independent reference).
    fn sqlite_day(date: &str) -> i64 {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.query_row("SELECT unixepoch(?1)", [date], |r| r.get(0))
            .unwrap()
    }

    #[test]
    fn day_starts_match_sqlite_for_edge_dates() {
        for date in [
            "1970-01-01",
            "1969-12-31",
            "2000-02-29",
            "2019-02-01",
            "2024-02-29",
            "2024-03-01",
            "2026-12-31",
            "1900-03-01",
            "0001-01-01",
            "9999-12-31",
        ] {
            assert_eq!(parse_local_date(date).unwrap(), sqlite_day(date), "{date}");
        }
    }

    #[test]
    fn bad_dates_are_refused_with_the_expected_format() {
        for bad in [
            "",
            "2019-2-01",
            "2019/02/01",
            "2019-02-1x",
            "2019-13-01",
            "2019-00-10",
            "2019-02-29",
            "2100-02-29",
            "2019-04-31",
            "2019-01-00",
            "0000-01-01",
            "+019-01-01",
            "2019-01-01T00",
            "2019-01x01",
            "2019x01-01",
        ] {
            let err = parse_local_date(bad).unwrap_err();
            assert_eq!(err.kind(), "invalid_input", "{bad}");
            assert!(err.to_string().contains("YYYY-MM-DD"), "{bad}");
        }
        // Leap days that do exist.
        parse_local_date("2000-02-29").unwrap();
        parse_local_date("2024-02-29").unwrap();
    }

    #[test]
    fn days_in_month_covers_every_month() {
        let expected = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
        for (i, days) in expected.into_iter().enumerate() {
            let month = u8::try_from(i + 1).unwrap();
            assert_eq!(days_in_month(2019, month), days, "month {month}");
        }
        assert_eq!(days_in_month(2024, 2), 29);
        assert_eq!(days_in_month(1900, 2), 28);
        assert_eq!(days_in_month(2000, 2), 29);
    }

    #[test]
    fn year_and_month_ranges_are_half_open() {
        let year = LocalRange::year(2019).unwrap();
        assert_eq!(year.start, sqlite_day("2019-01-01"));
        assert_eq!(year.end, sqlite_day("2020-01-01"));

        let feb = LocalRange::month(2019, 2).unwrap();
        assert_eq!(feb.start, sqlite_day("2019-02-01"));
        assert_eq!(feb.end, sqlite_day("2019-03-01"));

        let dec = LocalRange::month(2019, 12).unwrap();
        assert_eq!(dec.start, sqlite_day("2019-12-01"));
        assert_eq!(dec.end, sqlite_day("2020-01-01"));
    }

    #[test]
    fn out_of_range_years_and_months_are_refused() {
        for year in [0, -1, 10_000] {
            assert_eq!(LocalRange::year(year).unwrap_err().kind(), "invalid_input");
        }
        LocalRange::year(1).unwrap();
        LocalRange::year(9999).unwrap();
        for month in [0, 13] {
            assert_eq!(
                LocalRange::month(2019, month).unwrap_err().kind(),
                "invalid_input"
            );
        }
        assert_eq!(LocalRange::month(0, 1).unwrap_err().kind(), "invalid_input");
    }

    #[test]
    fn day_ranges_include_both_ends() {
        let range = LocalRange::days("2019-02-01", "2019-02-28").unwrap();
        assert_eq!(range.start, sqlite_day("2019-02-01"));
        assert_eq!(range.end, sqlite_day("2019-03-01"));
        assert_eq!(range, LocalRange::month(2019, 2).unwrap());

        let one_day = LocalRange::days("2019-02-01", "2019-02-01").unwrap();
        assert_eq!(one_day.end - one_day.start, SECONDS_PER_DAY);
    }

    #[test]
    fn open_ended_and_reversed_day_ranges() {
        let from = LocalRange::days_between(Some("2019-02-01"), None).unwrap();
        assert_eq!(from.start, sqlite_day("2019-02-01"));
        assert_eq!(from.end, i64::MAX);
        let to = LocalRange::days_between(None, Some("2019-02-01")).unwrap();
        assert_eq!(to.start, i64::MIN);
        assert_eq!(to.end, sqlite_day("2019-02-02"));
        assert_eq!(
            LocalRange::days_between(None, None).unwrap(),
            LocalRange::ALL
        );

        let err = LocalRange::days("2019-02-02", "2019-02-01").unwrap_err();
        assert_eq!(err.kind(), "invalid_input");
        assert!(err.to_string().contains("start date is after the end date"));
        assert_eq!(
            LocalRange::days("2019-02-30", "2019-03-01")
                .unwrap_err()
                .kind(),
            "invalid_input"
        );
    }

    #[test]
    fn intersect_keeps_the_overlap() {
        let year = LocalRange::year(2019).unwrap();
        let days = LocalRange::days("2018-12-01", "2019-01-31").unwrap();
        let both = year.intersect(days);
        assert_eq!(both.start, year.start);
        assert_eq!(both.end, days.end);
        assert_eq!(days.intersect(year), both);
        assert_eq!(LocalRange::ALL.intersect(year), year);
    }
}
