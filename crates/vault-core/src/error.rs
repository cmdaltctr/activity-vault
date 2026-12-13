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

    /// An archived original no longer matches its SHA-256, so it was not read (rebuild,
    /// design D13). The rebuild records it as damaged and goes on. Carries the hash, never
    /// the path.
    #[error(
        "The archived file {sha} no longer matches its checksum, so it was not read. \
         Restore the archive folder from a backup to get it back."
    )]
    ArchiveDamaged {
        /// The SHA-256 the file was stored under.
        sha: String,
    },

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

    /// macOS refused to let the app read a watch volume (spec "Watch access denied").
    #[error(
        "Activity Vault was not allowed to read the watch. Allow \"Removable Volumes\" for \
         Activity Vault in System Settings > Privacy & Security, then plug the watch in again."
    )]
    VolumeAccessDenied,

    /// An MCP tool named a profile whose agent access is off, or that does not exist
    /// (spec agent-access "Profile set to Off"). One error for both, so an agent cannot tell
    /// a hidden profile from a missing one.
    #[error("profile not available")]
    ProfileNotAvailable,

    /// An MCP tool asked for positions in a "Stats only" profile (spec "Positions blocked").
    #[error("Positions are not shared for this profile.")]
    PositionsNotShared,

    /// An MCP write tool was called on a profile whose workout write toggle is off.
    #[error(
        "Workout and calendar writes are turned off for this profile. \
         Turn them on in Settings > AI integration."
    )]
    WritesNotAllowed,

    /// An MCP route tool (place search, route planning, saving or deleting a route) was
    /// called on a profile whose route write toggle is off.
    #[error(
        "Route planning and writes are turned off for this profile. \
         Turn them on in Settings > AI integration."
    )]
    RouteWritesNotAllowed,

    /// `HOME` is missing, empty or not an absolute folder, so the data folder is unknown.
    #[error("The HOME folder is not set, so Activity Vault cannot find its data folder.")]
    HomeNotSet,

    /// An update is queued, so a new import or rebuild is refused (spec app-updates,
    /// "New import while an update waits"; design D12).
    #[error(
        "An update is being installed. Activity Vault restarts when it is done. \
         Try again after the restart."
    )]
    UpdatePending,

    /// The release feed could not be read (offline, feed down). The launch check stays
    /// silent; "Check for updates" in Settings shows this text.
    #[error(
        "Activity Vault could not check for updates. Check the internet connection and try again."
    )]
    UpdateCheckFailed,

    /// The download or install of an update failed. The installed app is unchanged.
    #[error(
        "Update failed. The installed version keeps working. Check the internet connection \
         and try again."
    )]
    UpdateFailed,

    /// The downloaded update does not match its signature. Nothing was installed.
    #[error(
        "Update could not be verified, so it was not installed. The installed version keeps \
         working."
    )]
    UpdateNotVerified,

    /// The app runs from the disk image, App Translocation or another read-only place,
    /// so it cannot replace itself (spec "App not in Applications").
    #[error(
        "Activity Vault is running from the disk image or another read-only place. Move it \
         to the Applications folder, open it from there, then update."
    )]
    AppNotInApplications,

    /// A network call (place search, offline map download) failed or was rate-limited.
    #[error("{0}")]
    Network(String),

    /// The user cancelled a running operation (such as a map download).
    #[error("The download was cancelled.")]
    Cancelled,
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
            Self::ArchiveDamaged { .. } => "archive_damaged",
            Self::NotFound(_) => "not_found",
            Self::WatchOwned { .. } => "watch_owned",
            Self::VolumeAccessDenied => "volume_access_denied",
            Self::ProfileNotAvailable => "profile_not_available",
            Self::PositionsNotShared => "positions_not_shared",
            Self::WritesNotAllowed => "writes_not_allowed",
            Self::RouteWritesNotAllowed => "route_writes_not_allowed",
            Self::HomeNotSet => "home_not_set",
            Self::UpdatePending => "update_pending",
            Self::UpdateCheckFailed => "update_check_failed",
            Self::UpdateFailed => "update_failed",
            Self::UpdateNotVerified => "update_not_verified",
            Self::AppNotInApplications => "app_not_in_applications",
            Self::Network(_) => "network",
            Self::Cancelled => "cancelled",
        }
    }
}

/// The error as the UI receives it: `{ kind, message }`. Tauri commands return it, and the
/// UI matches on `kind`.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, ts_rs::TS)]
#[ts(export)]
pub struct ErrorPayload {
    /// [`Error::kind`].
    pub kind: String,
    /// The `Display` text of the error.
    pub message: String,
}

impl From<&Error> for ErrorPayload {
    fn from(error: &Error) -> Self {
        Self {
            kind: error.kind().to_owned(),
            message: error.to_string(),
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
            (
                Error::ArchiveDamaged { sha: "ab".into() },
                "archive_damaged",
            ),
            (Error::NotFound("x".into()), "not_found"),
            (
                Error::WatchOwned {
                    owner: uuid::Uuid::nil(),
                },
                "watch_owned",
            ),
            (Error::VolumeAccessDenied, "volume_access_denied"),
            (Error::ProfileNotAvailable, "profile_not_available"),
            (Error::PositionsNotShared, "positions_not_shared"),
            (Error::WritesNotAllowed, "writes_not_allowed"),
            (Error::RouteWritesNotAllowed, "route_writes_not_allowed"),
            (Error::HomeNotSet, "home_not_set"),
            (Error::UpdatePending, "update_pending"),
            (Error::UpdateCheckFailed, "update_check_failed"),
            (Error::UpdateFailed, "update_failed"),
            (Error::UpdateNotVerified, "update_not_verified"),
            (Error::AppNotInApplications, "app_not_in_applications"),
            (Error::Network("x".into()), "network"),
            (Error::Cancelled, "cancelled"),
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

    #[test]
    fn access_messages_use_the_spec_wording() {
        // Spec agent-access: "profile not available" and "Positions are not shared for this profile."
        assert!(
            Error::ProfileNotAvailable
                .to_string()
                .contains("profile not available")
        );
        assert_eq!(
            Error::PositionsNotShared.to_string(),
            "Positions are not shared for this profile."
        );
        assert_eq!(
            Error::WritesNotAllowed.to_string(),
            "Workout and calendar writes are turned off for this profile. \
             Turn them on in Settings > AI integration."
        );
        assert_eq!(
            Error::RouteWritesNotAllowed.to_string(),
            "Route planning and writes are turned off for this profile. \
             Turn them on in Settings > AI integration."
        );
        // Spec activity-import "Watch access denied".
        let denied = Error::VolumeAccessDenied.to_string();
        assert!(denied.contains("Removable Volumes"));
        assert!(denied.contains("System Settings > Privacy & Security"));
    }

    #[test]
    fn update_messages_use_the_spec_wording() {
        // Spec app-updates: "An update is being installed", "Update failed",
        // "Update could not be verified", and the move to Applications.
        assert!(
            Error::UpdatePending
                .to_string()
                .starts_with("An update is being installed")
        );
        assert!(Error::UpdateFailed.to_string().starts_with("Update failed"));
        assert!(
            Error::UpdateNotVerified
                .to_string()
                .starts_with("Update could not be verified")
        );
        assert!(
            Error::AppNotInApplications
                .to_string()
                .contains("Applications folder")
        );
        assert!(
            Error::UpdateCheckFailed
                .to_string()
                .contains("check for updates")
        );
    }

    #[test]
    fn payload_carries_kind_and_message_as_camel_case_json() {
        let payload = ErrorPayload::from(&Error::PositionsNotShared);
        let json = serde_json::to_value(&payload).unwrap();
        assert_eq!(json["kind"], "positions_not_shared");
        assert_eq!(
            json["message"],
            "Positions are not shared for this profile."
        );
        assert_eq!(json.as_object().unwrap().len(), 2);
    }
}
