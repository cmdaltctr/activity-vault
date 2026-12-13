//! Tolerant readers for Garmin Connect JSON fields (ADR-017).
//!
//! Garmin has changed field types over the years: a number may come as text, a time as
//! ISO text or as epoch milliseconds, a flag as `true` or `1`. Each reader accepts the known
//! forms and gives `None` for anything else, so one odd field skips that value, not the file.
//!
//! Only named fields are ever read. Account fields such as `userProfilePK` are never
//! touched, so they cannot reach the database.

use serde_json::{Map, Value};

use crate::archive::sha256_hex;
use crate::queries::period::{format_local_date, parse_local_days};

/// One JSON object record.
pub(super) type Obj = Map<String, Value>;

const SECONDS_PER_DAY: i64 = 86_400;
/// Epoch values above this are milliseconds (year 5138 in seconds).
const MILLIS_THRESHOLD: i64 = 100_000_000_000;

/// The record objects of a file. Garmin writes a top-level array, an object holding the
/// list under a wrapper key (`{"workoutList": [...]}`), or an array of such wrapper objects
/// (`[{"gear": [...]}]`). Anything that is not an object is left out.
pub(super) fn records<'a>(value: &'a Value, wrappers: &[&str]) -> Vec<&'a Obj> {
    let mut out = Vec::new();
    let tops: Vec<&Value> = match value {
        Value::Array(items) => items.iter().collect(),
        other => vec![other],
    };
    for top in tops {
        let Value::Object(obj) = top else { continue };
        match wrappers.iter().find_map(|key| obj.get(*key)) {
            Some(Value::Array(inner)) => out.extend(inner.iter().filter_map(Value::as_object)),
            Some(_) => {}
            None => out.push(obj),
        }
    }
    out
}

/// True when any record (after unwrapping) has the field.
pub(super) fn any_has(records: &[&Obj], key: &str) -> bool {
    records
        .iter()
        .any(|r| r.get(key).is_some_and(|v| !v.is_null()))
}

/// Trimmed, non-empty text. Numbers and flags are not text.
pub(super) fn text(obj: &Obj, key: &str) -> Option<String> {
    obj.get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
}

/// Text, or a whole number written as text (Garmin writes some status codes as numbers).
pub(super) fn label(obj: &Obj, key: &str) -> Option<String> {
    match obj.get(key)? {
        Value::Number(n) => n.as_i64().map(|n| n.to_string()),
        _ => text(obj, key),
    }
}

/// Text from a nested object, for example `sportType.sportTypeKey`.
pub(super) fn nested_text(obj: &Obj, path: &[&str]) -> Option<String> {
    let (last, parents) = path.split_last()?;
    let mut current = obj;
    for key in parents {
        current = current.get(*key)?.as_object()?;
    }
    text(current, last)
}

/// A finite number, also when written as text.
pub(super) fn number(obj: &Obj, key: &str) -> Option<f64> {
    let value = match obj.get(key)? {
        Value::Number(n) => n.as_f64()?,
        Value::String(s) => s.trim().parse().ok()?,
        _ => return None,
    };
    value.is_finite().then_some(value)
}

/// A number that is zero or more.
pub(super) fn non_negative(obj: &Obj, key: &str) -> Option<f64> {
    number(obj, key).filter(|n| *n >= 0.0)
}

/// Largest whole number read from JSON: every integer up to it is exact in an `f64`.
const MAX_WHOLE: f64 = 9.0e15;

/// A whole number (a fraction is rounded). `None` past [`MAX_WHOLE`].
pub(super) fn integer(obj: &Obj, key: &str) -> Option<i64> {
    whole(number(obj, key)?)
}

fn whole(value: f64) -> Option<i64> {
    let value = value.round();
    // The cast is exact: the value is whole and within MAX_WHOLE.
    #[allow(clippy::cast_possible_truncation)] // bounded by MAX_WHOLE just before
    (value.abs() <= MAX_WHOLE).then_some(value as i64)
}

/// A whole number that is zero or more.
pub(super) fn count(obj: &Obj, key: &str) -> Option<i64> {
    integer(obj, key).filter(|n| *n >= 0)
}

/// A flag written as `true`/`false`, `1`/`0` or text. Missing means `false`.
pub(super) fn flag(obj: &Obj, key: &str) -> bool {
    match obj.get(key) {
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|n| n != 0.0),
        Some(Value::String(s)) => s.eq_ignore_ascii_case("true") || s == "1",
        _ => false,
    }
}

/// Unix seconds of 0001-01-01T00:00:00Z and of 9999-12-31T23:59:59Z. A time outside them
/// has no `YYYY-MM-DD` day the schema's 10-character date columns can hold (the years
/// `queries::period` accepts), so the readers treat it as absent.
const FIRST_SECOND: i64 = -62_135_596_800;
const LAST_SECOND: i64 = 253_402_300_799;

fn storable(seconds: i64) -> Option<i64> {
    (FIRST_SECOND..=LAST_SECOND)
        .contains(&seconds)
        .then_some(seconds)
}

/// The first of `keys` that holds a time from year 1 to 9999, as Unix seconds (UTC).
pub(super) fn utc_seconds(obj: &Obj, keys: &[&str]) -> Option<i64> {
    keys.iter().find_map(|key| match obj.get(*key)? {
        Value::Number(n) => n.as_i64().and_then(from_epoch),
        Value::String(s) => parse_utc(s),
        _ => None,
    })
}

/// Epoch seconds or milliseconds as seconds, or `None` outside years 1 to 9999.
fn from_epoch(value: i64) -> Option<i64> {
    // `unsigned_abs` cannot overflow, unlike `abs` on `i64::MIN`.
    let seconds = if value.unsigned_abs() >= MILLIS_THRESHOLD.unsigned_abs() {
        value.div_euclid(1000)
    } else {
        value
    };
    storable(seconds)
}

/// `YYYY-MM-DD[T| ]HH:MM[:SS[.fff]][Z|±HH:MM]` as Unix seconds. A time with no offset is
/// UTC: Garmin's `*GMT` fields carry none. `None` when the offset moves it outside years 1
/// to 9999.
pub(super) fn parse_utc(text: &str) -> Option<i64> {
    let text = text.trim();
    let days = parse_local_days(text.get(..10)?).ok()?;
    let rest = text.get(10..)?;
    if rest.is_empty() {
        return storable(days * SECONDS_PER_DAY);
    }
    let rest = rest.strip_prefix(['T', ' '])?;
    let (clock, offset) = split_offset(rest)?;
    let clock = clock.split('.').next()?;
    let mut parts = clock.split(':');
    let hours = digits(parts.next()?)?;
    let minutes = digits(parts.next()?)?;
    let seconds = parts.next().map_or(Some(0), digits)?;
    if parts.next().is_some() || hours > 23 || minutes > 59 || seconds > 60 {
        return None;
    }
    storable(days * SECONDS_PER_DAY + hours * 3600 + minutes * 60 + seconds - offset)
}

/// Splits a clock from its UTC offset in seconds (`Z` or none is 0).
fn split_offset(rest: &str) -> Option<(&str, i64)> {
    if let Some(clock) = rest.strip_suffix(['Z', 'z']) {
        return Some((clock, 0));
    }
    let Some(at) = rest.rfind(['+', '-']) else {
        return Some((rest, 0));
    };
    let (clock, zone) = rest.split_at(at);
    let sign = if zone.starts_with('-') { -1 } else { 1 };
    let (h, m) = zone.get(1..)?.split_once(':')?;
    let hours = digits(h)?;
    let minutes = digits(m)?;
    if hours > 23 || minutes > 59 {
        return None;
    }
    Some((clock, sign * (hours * 3600 + minutes * 60)))
}

/// A clock or offset part: one or more ASCII digits, so a sign or a blank part is refused.
fn digits(part: &str) -> Option<i64> {
    if part.is_empty() || !part.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    part.parse().ok()
}

/// A `YYYY-MM-DD` date: the first ten characters of a date or time text, or the UTC day of
/// an epoch number. `None` outside years 1 to 9999.
pub(super) fn date(obj: &Obj, key: &str) -> Option<String> {
    match obj.get(key)? {
        Value::String(s) => {
            let day = s.trim().get(..10)?;
            parse_local_days(day).ok().map(|_| day.to_owned())
        }
        Value::Number(n) => n.as_i64().and_then(from_epoch).and_then(utc_date),
        _ => None,
    }
}

/// The UTC day of Unix seconds, as `YYYY-MM-DD`. `None` outside years 1 to 9999.
pub(super) fn utc_date(seconds: i64) -> Option<String> {
    storable(seconds).map(|s| format_local_date(s.div_euclid(SECONDS_PER_DAY)))
}

/// A sport name in lower case (`RUNNING` and `running` are the same sport).
pub(super) fn sport(obj: &Obj, key: &str) -> Option<String> {
    text(obj, key).map(|s| s.to_ascii_lowercase())
}

/// A stable key for a record with no ID of its own: `h:` and 16 hex digits of a SHA-256.
pub(super) fn hashed_key(parts: &[&str]) -> String {
    let joined = parts.join("\u{1f}");
    format!("h:{}", &sha256_hex(joined.as_bytes())[..16])
}

/// A number as a sortable whole number of thousandths, for merge ranks. Missing sorts first.
pub(super) fn rank_of(value: Option<f64>) -> i64 {
    value.and_then(|v| whole(v * 1000.0)).unwrap_or(i64::MIN)
}

#[cfg(test)]
#[path = "fields_tests.rs"]
mod tests;
