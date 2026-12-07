//! The error the app sends to the UI: `{ kind, message }`.
//!
//! Every command returns [`CommandError`]. It serialises exactly as
//! [`vault_core::ErrorPayload`], so the UI gets one shape for every failure and matches on
//! `kind`. Errors that are not vault-core errors (a failed background task, a poisoned
//! lock) become [`INTERNAL`] with a plain message and no detail, so no panic text or file
//! path reaches the UI.

use serde::Serialize;
use vault_core::ErrorPayload;

/// `kind` for a failure inside the app that the user cannot fix by changing input.
pub const INTERNAL: &str = "internal";

/// `kind` when a rebuild commit failed and the profile, open before, could not be opened
/// again. The UI shows the profile picker.
pub const PROFILE_CLOSED: &str = "profile_closed";

/// Added to the message of a [`PROFILE_CLOSED`] error.
const PROFILE_CLOSED_NOTE: &str = "The profile was closed. Open it again from the profile list.";

/// The message for an [`INTERNAL`] error.
const INTERNAL_MESSAGE: &str = "Something went wrong inside Activity Vault. Try again, and restart the app if it keeps happening.";

/// A command error. Serialises as `{ kind, message }`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(transparent)]
pub struct CommandError(ErrorPayload);

impl CommandError {
    /// An [`INTERNAL`] error.
    pub fn internal() -> Self {
        Self(ErrorPayload {
            kind: INTERNAL.to_owned(),
            message: INTERNAL_MESSAGE.to_owned(),
        })
    }

    /// A [`PROFILE_CLOSED`] error: `cause`'s message, then a note that the profile was
    /// closed.
    pub fn profile_closed(cause: &Self) -> Self {
        Self(ErrorPayload {
            kind: PROFILE_CLOSED.to_owned(),
            message: format!("{} {PROFILE_CLOSED_NOTE}", cause.0.message),
        })
    }

    /// The `kind` the UI and diagnostic logs match on.
    pub fn kind(&self) -> &str {
        &self.0.kind
    }

    /// The text the UI shows.
    #[cfg(test)]
    pub fn message(&self) -> &str {
        &self.0.message
    }
}

impl From<vault_core::Error> for CommandError {
    fn from(error: vault_core::Error) -> Self {
        Self(ErrorPayload::from(&error))
    }
}

/// The only Tauri error a command meets is a failed `spawn_blocking` task (a panic or a
/// cancel). Its text can hold a panic message, so it is replaced, not passed on.
impl From<tauri::Error> for CommandError {
    fn from(_: tauri::Error) -> Self {
        Self::internal()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn core_errors_keep_their_kind_and_message() {
        let error = CommandError::from(vault_core::Error::NotFound("No such thing.".into()));
        assert_eq!(error.kind(), "not_found");
        assert_eq!(error.message(), "No such thing.");
        let json = serde_json::to_value(&error).unwrap();
        assert_eq!(
            json,
            serde_json::json!({ "kind": "not_found", "message": "No such thing." })
        );
    }

    #[test]
    fn a_damaged_archive_file_keeps_its_kind_and_hash_but_no_path() {
        let sha = "ab".repeat(32);
        let error = CommandError::from(vault_core::Error::ArchiveDamaged { sha: sha.clone() });
        assert_eq!(error.kind(), "archive_damaged");
        assert!(error.message().contains(&sha));
        assert!(!error.message().contains('/'));
    }

    #[test]
    fn profile_closed_keeps_the_cause_and_adds_the_note() {
        let cause = CommandError::from(vault_core::Error::InvalidInput("Swap failed.".into()));
        let error = CommandError::profile_closed(&cause);
        assert_eq!(error.kind(), PROFILE_CLOSED);
        assert_eq!(
            error.message(),
            format!("Swap failed. {PROFILE_CLOSED_NOTE}")
        );
    }

    #[test]
    fn a_failed_background_task_becomes_internal_without_its_text() {
        let task = tauri::async_runtime::spawn_blocking(|| -> () {
            panic!("panicked at private/folder/secret.rs");
        });
        let joined = tauri::async_runtime::block_on(task);
        assert!(matches!(joined, Err(tauri::Error::JoinError(_))));
        let error = CommandError::from(joined.unwrap_err());
        assert_eq!(error.kind(), INTERNAL);
        assert!(!error.message().contains("secret.rs"));
        assert!(!error.message().contains("panicked"));
        let json = serde_json::to_value(&error).unwrap();
        assert_eq!(json["kind"], "internal");
        assert_eq!(json["message"], INTERNAL_MESSAGE);
    }
}
