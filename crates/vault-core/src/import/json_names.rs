//! The Garmin Connect JSON allowlist and clean file names (ADR-017, design D2).
//!
//! An export holds many JSON files. Only 10 name patterns are read; every other JSON file
//! (account, social, settings) is never extracted, hashed or archived.
//!
//! Garmin starts many names with the owner's email or numeric account ID, for example
//! `<email>_0_sleepData.json` or `<id>_gear.json`. [`sanitise_json_source_name`] keeps only
//! the canonical pattern name and any `YYYY-MM-DD` date tokens, so neither can reach
//! `files.source_name`, the UI or a log.

/// Where the fixed part of a pattern sits in the file name.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Place {
    /// `<anything>_<canonical>.json`
    Suffix,
    /// `<canonical>_<anything>.json`
    Prefix,
}

/// One allowlisted pattern: its fixed part as Garmin writes it.
struct Pattern {
    canonical: &'static str,
    place: Place,
}

const PATTERNS: [Pattern; 10] = [
    Pattern {
        canonical: "sleepData",
        place: Place::Suffix,
    },
    Pattern {
        canonical: "AbnormalHrEvents",
        place: Place::Suffix,
    },
    Pattern {
        canonical: "ActivityVo2Max",
        place: Place::Prefix,
    },
    Pattern {
        canonical: "MetricsMaxMetData",
        place: Place::Prefix,
    },
    Pattern {
        canonical: "TrainingHistory",
        place: Place::Prefix,
    },
    Pattern {
        canonical: "HydrationLogFile",
        place: Place::Prefix,
    },
    Pattern {
        canonical: "gear",
        place: Place::Suffix,
    },
    Pattern {
        canonical: "workout",
        place: Place::Suffix,
    },
    Pattern {
        canonical: "trainingPlan",
        place: Place::Suffix,
    },
    Pattern {
        canonical: "weekly_training_report",
        place: Place::Suffix,
    },
];

const EXTENSION: &str = ".json";

/// The pattern a file name matches (letter case ignored), with the name's free part: the
/// text between the fixed part and `.json`. The free part is never empty.
fn matching(name: &str) -> Option<(&'static Pattern, &str)> {
    let lower = name.to_ascii_lowercase();
    let stem_len = lower.strip_suffix(EXTENSION)?.len();
    PATTERNS.iter().find_map(|pattern| {
        let fixed = pattern.canonical.to_ascii_lowercase();
        let fixed_len = fixed.len() + 1; // with its `_`
        let (start, end, matched) = match pattern.place {
            Place::Suffix => (
                0,
                stem_len.checked_sub(fixed_len)?,
                lower[..stem_len].ends_with(&format!("_{fixed}")),
            ),
            Place::Prefix => (fixed_len, stem_len, lower.starts_with(&format!("{fixed}_"))),
        };
        // Byte offsets are safe: lower-casing ASCII keeps every length.
        (matched && end > start).then(|| (pattern, &name[start..end]))
    })
}

/// True when the file name matches one of the 10 allowlisted Garmin Connect patterns.
#[must_use]
pub fn is_allowlisted_json(name: &str) -> bool {
    matching(name).is_some()
}

/// The file name to store and show for an allowlisted JSON file: the canonical pattern name
/// plus the name's `YYYY-MM-DD` date tokens. Emails, account IDs and every other token are
/// dropped. `None` when the name is not allowlisted.
#[must_use]
pub fn sanitise_json_source_name(raw: &str) -> Option<String> {
    let (pattern, free) = matching(raw)?;
    let dates: Vec<&str> = free.split('_').filter(|t| is_date_token(t)).collect();
    let canonical = pattern.canonical;
    Some(match (pattern.place, dates.is_empty()) {
        (_, true) => format!("{canonical}{EXTENSION}"),
        (Place::Suffix, false) => format!("{}_{canonical}{EXTENSION}", dates.join("_")),
        (Place::Prefix, false) => format!("{canonical}_{}{EXTENSION}", dates.join("_")),
    })
}

/// True for `YYYY-MM-DD` with digits in place. Bare numbers are never kept: an 8-digit
/// token could be an account ID.
fn is_date_token(token: &str) -> bool {
    let bytes = token.as_bytes();
    bytes.len() == 10
        && bytes.iter().enumerate().all(|(i, b)| match i {
            4 | 7 => *b == b'-',
            _ => b.is_ascii_digit(),
        })
}

#[cfg(test)]
#[path = "json_names_tests.rs"]
mod tests;
