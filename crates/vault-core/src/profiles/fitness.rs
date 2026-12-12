//! Rules for a profile's optional birth year, and the calendar year they need.

use std::time::{SystemTime, UNIX_EPOCH};

use crate::queries::period::civil_from_days;
use crate::{Error, Result};

/// The earliest birth year a profile accepts.
pub(super) const MIN_BIRTH_YEAR: u16 = 1900;

const SECONDS_PER_DAY: u64 = 86_400;

/// Checks that a birth year, when given, is from [`MIN_BIRTH_YEAR`] to `current_year`.
///
/// # Errors
/// [`Error::InvalidInput`] for a year outside that range.
pub(super) fn check_birth_year(birth_year: Option<u16>, current_year: u16) -> Result<()> {
    match birth_year {
        Some(year) if !(MIN_BIRTH_YEAR..=current_year).contains(&year) => Err(Error::InvalidInput(
            format!("Enter a birth year between {MIN_BIRTH_YEAR} and {current_year}."),
        )),
        _ => Ok(()),
    }
}

/// The current UTC calendar year.
pub(super) fn current_year() -> u16 {
    let seconds = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    year_at(seconds)
}

/// The UTC calendar year of a Unix time in seconds.
fn year_at(unix_seconds: u64) -> u16 {
    let days = i64::try_from(unix_seconds / SECONDS_PER_DAY).unwrap_or(0);
    let (year, _, _) = civil_from_days(days);
    u16::try_from(year).unwrap_or(u16::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn year_at_follows_the_utc_calendar() {
        assert_eq!(year_at(0), 1970);
        assert_eq!(year_at(1_767_225_599), 2025); // 2025-12-31 23:59:59
        assert_eq!(year_at(1_767_225_600), 2026); // 2026-01-01 00:00:00
        assert_eq!(year_at(951_782_400), 2000); // 2000-02-29, a leap day
    }

    #[test]
    fn current_year_is_plausible() {
        assert!((2026..2200).contains(&current_year()));
    }

    #[test]
    fn birth_year_is_optional() {
        assert!(check_birth_year(None, 2026).is_ok());
    }

    #[test]
    fn birth_year_bounds_are_inclusive() {
        assert!(check_birth_year(Some(1900), 2026).is_ok());
        assert!(check_birth_year(Some(2026), 2026).is_ok());
        for bad in [0, 1899, 2027, u16::MAX] {
            let err = check_birth_year(Some(bad), 2026).unwrap_err();
            assert!(
                matches!(&err, Error::InvalidInput(m) if m == "Enter a birth year between 1900 and 2026."),
                "{bad}"
            );
        }
    }
}
