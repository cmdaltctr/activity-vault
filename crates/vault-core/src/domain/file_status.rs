//! What happened to a file the profile has seen (design D2, D3).

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// The status stored in `files.status` for every hash the profile has seen.
///
/// Only `Imported` files are copied to the archive. The other statuses are recorded so the
/// same file is never offered as new again (spec "Skip duplicate files").
/// The strings from [`FileStatus::as_str`] are the only values the schema CHECK accepts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum FileStatus {
    /// Archived and stored as an activity.
    Imported,
    /// A valid FIT file whose type is not "activity" (for example settings).
    NotActivity,
    /// Its `(device_serial, time_created)` matches an activity already stored.
    DuplicateActivity,
    /// Failed its integrity check or could not be read.
    Damaged,
}

impl FileStatus {
    /// Every status, in declaration order.
    pub const ALL: [Self; 4] = [
        Self::Imported,
        Self::NotActivity,
        Self::DuplicateActivity,
        Self::Damaged,
    ];

    /// The value stored in `files.status`. Same text as the JSON form.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Imported => "imported",
            Self::NotActivity => "not_activity",
            Self::DuplicateActivity => "duplicate_activity",
            Self::Damaged => "damaged",
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stored_text_equals_json_text() {
        for status in FileStatus::ALL {
            let json = serde_json::to_string(&status).unwrap();
            assert_eq!(json, format!("\"{}\"", status.as_str()));
        }
        assert_eq!(FileStatus::DuplicateActivity.as_str(), "duplicate_activity");
        assert_eq!(FileStatus::NotActivity.as_str(), "not_activity");
    }
}
