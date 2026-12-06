//! The one error type of vault-core.
//!
//! The app sends `{ kind, message }` to the UI: `kind` is [`Error::kind`] (a stable
//! snake_case code the UI can match on) and `message` is the `Display` text, written so
//! a user can act on it. Messages never hold file paths, positions, names or serials.

/// Every error vault-core returns.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    /// A file or folder operation failed.
    #[error("A file could not be read or written: {0}")]
    Io(#[from] std::io::Error),

    /// SQLite refused or failed a statement.
    #[error("The profile database reported an error: {0}")]
    Sqlite(#[from] rusqlite::Error),

    /// Stored or received JSON (stream data, `profiles.json`) could not be read or written.
    #[error("Activity data could not be read or written: {0}")]
    Json(#[from] serde_json::Error),

    /// The database `user_version` is not the version this app writes (design D3).
    /// There are no migrations: the GUI offers "Rebuild database" and MCP tools return this text.
    #[error(
        "This profile's database is format {found}, but this app needs format {expected}. \
         Open Activity Vault and rebuild this profile's database."
    )]
    SchemaMismatch {
        /// The `user_version` read from the file.
        found: i32,
        /// [`crate::db::SCHEMA_VERSION`].
        expected: i32,
    },

    /// Input from the UI or an agent breaks a rule. The text says which rule.
    #[error("{0}")]
    InvalidInput(String),

    /// A profile, database or activity does not exist. The text says what is missing.
    #[error("{0}")]
    NotFound(String),

    /// The watch belongs to another profile (spec "Watch already owned by another
    /// profile"). Carries the owner's ID, not its name, so the UI looks the name up.
    #[error("This watch belongs to another profile. Confirm moving it to this profile first.")]
    WatchOwned {
        /// ID of the profile that owns the watch now.
        owner: uuid::Uuid,
    },

    /// `HOME` is missing, empty or not an absolute folder, so the data folder is unknown.
    #[error("The HOME folder is not set, so Activity Vault cannot find its data folder.")]
    HomeNotSet,
}

impl Error {
    /// A short, stable snake_case code for the UI. Do not change existing codes.
    #[must_use]
    pub fn kind(&self) -> &'static str {
        match self {
            Self::Io(_) => "io",
            Self::Sqlite(_) => "sqlite",
            Self::Json(_) => "json",
            Self::SchemaMismatch { .. } => "schema_mismatch",
            Self::InvalidInput(_) => "invalid_input",
            Self::NotFound(_) => "not_found",
            Self::WatchOwned { .. } => "watch_owned",
            Self::HomeNotSet => "home_not_set",
        }
    }
}

/// Result type of vault-core.
pub type Result<T, E = Error> = std::result::Result<T, E>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kinds_are_stable_snake_case_codes() {
        let json_err = serde_json::from_str::<u8>("x").unwrap_err();
        let cases = [
            (Error::Io(std::io::Error::other("x")), "io"),
            (Error::Sqlite(rusqlite::Error::InvalidQuery), "sqlite"),
            (Error::Json(json_err), "json"),
            (
                Error::SchemaMismatch {
                    found: 0,
                    expected: 1,
                },
                "schema_mismatch",
            ),
            (Error::InvalidInput("x".into()), "invalid_input"),
            (Error::NotFound("x".into()), "not_found"),
            (
                Error::WatchOwned {
                    owner: uuid::Uuid::nil(),
                },
                "watch_owned",
            ),
            (Error::HomeNotSet, "home_not_set"),
        ];
        for (error, kind) in cases {
            assert_eq!(error.kind(), kind);
        }
    }

    #[test]
    fn schema_mismatch_message_tells_the_user_to_rebuild() {
        let message = Error::SchemaMismatch {
            found: 7,
            expected: 1,
        }
        .to_string();
        // Exact sentence required by the agent-access spec ("Database needs a rebuild").
        assert!(message.contains("Open Activity Vault and rebuild this profile's database"));
        assert!(message.contains("format 7"));
        assert!(message.contains("format 1"));
    }
}
