//! The `profiles.json` format (design D6) and the rules for names and colours.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::domain::AgentAccess;
use crate::{Error, Result};

/// The `profiles.json` format version this app writes. Version 2 added `deletedProfiles` and
/// `watchOwners` (ADR-026); this app still reads version 1 files.
pub const FORMAT_VERSION: u32 = 2;

/// The longest profile name, in characters (not bytes) after trimming.
pub const MAX_NAME_CHARS: usize = 40;

/// The fixed colour palette. A profile stores one of these keys as `colour`.
///
/// The keys match the Astryx categorical data colours
/// (`--color-data-categorical-<key>`), so the UI maps each key to its token.
pub const PALETTE: [&str; 10] = [
    "blue", "green", "orange", "purple", "red", "teal", "pink", "indigo", "cyan", "brown",
];

/// One profile in `profiles.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Profile {
    /// Random ID. It also names the profile folder, so a rename never moves data.
    #[serde(with = "uuid_text")]
    #[ts(type = "string")]
    pub id: Uuid,
    /// Trimmed, 1 to 40 characters, unique among profiles ignoring case.
    pub name: String,
    /// A key from [`PALETTE`].
    pub colour: String,
    /// IANA time zone name (for example `Europe/London`). Used when a file has no local time.
    pub time_zone: String,
    /// What an AI agent may read through MCP. Read on every MCP tool call.
    pub agent_access: AgentAccess,
    /// Whether an AI agent may create, edit, delete or schedule workouts in
    /// `training-calendar.json`. Read on every MCP write tool call; defaults to `false`.
    #[serde(default)]
    pub agent_write_workouts: bool,
    /// Whether an AI agent may search public places, plan routes through the online router,
    /// and save or delete its own routes in `routes.json`. Read on every MCP route write
    /// call; defaults to `false` and is reset to `false` by iCloud sync.
    #[serde(default)]
    pub agent_write_routes: bool,
    /// The person's sex. Used only to rate VO2 Max against Garmin's age and sex table; stays
    /// on this Mac and in the profile's iCloud backup; never sent to MCP agents. Unset by default.
    #[serde(default)]
    pub sex: Option<Sex>,
    /// The person's birth year, 1900 or later. Used only to rate VO2 Max against Garmin's age
    /// and sex table; stays on this Mac and in the profile's iCloud backup; never sent to MCP
    /// agents. Unset by default.
    #[serde(default)]
    pub birth_year: Option<u16>,
    /// The watches that belong to this profile. A watch belongs to at most one profile.
    pub watches: Vec<Watch>,
}

/// The sex Garmin's VO2 Max table uses to rate a profile's fitness.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum Sex {
    /// Rate against the female column of the table.
    Female,
    /// Rate against the male column of the table.
    Male,
}

/// A watch linked to a profile.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Watch {
    /// `<Id>` in the watch's `GarminDevice.xml`; equals the serial number in its FIT files.
    pub unit_id: u32,
    /// `<Description>` in `GarminDevice.xml`, for example `fenix 3 HR`.
    pub model: String,
    /// Whether an automatic daily snapshot runs when this watch mounts (off by default).
    #[serde(default)]
    pub auto_backup: bool,
}

/// The whole `profiles.json` file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProfilesFile {
    /// [`FORMAT_VERSION`] when this app wrote the file.
    pub version: u32,
    /// The profiles, in creation order.
    pub profiles: Vec<Profile>,
    /// Profiles deleted on any Mac, sorted by ID. iCloud sync never brings them back.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub deleted_profiles: Vec<DeletedProfile>,
    /// The last owner change of each watch, sorted by unit ID. iCloud sync uses the newest
    /// change, so a moved watch stays in one profile.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub watch_owners: Vec<WatchOwner>,
}

impl ProfilesFile {
    /// A file with no profiles and no history.
    pub(crate) fn empty() -> Self {
        Self {
            version: FORMAT_VERSION,
            profiles: Vec::new(),
            deleted_profiles: Vec::new(),
            watch_owners: Vec::new(),
        }
    }
}

/// A profile that was deleted. Profile IDs are random and never reused.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DeletedProfile {
    #[serde(with = "uuid_text")]
    pub id: Uuid,
    /// Milliseconds since the Unix epoch when it was first deleted.
    pub deleted_at: i64,
}

/// The newest owner change of one watch: a link or a move.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WatchOwner {
    pub unit_id: u32,
    /// The profile the watch was linked or moved to.
    #[serde(with = "uuid_text")]
    pub owner: Uuid,
    /// Milliseconds since the Unix epoch, always later than the change it replaced.
    pub changed_at: i64,
}

/// Trims a profile name and checks its length.
///
/// # Errors
/// [`Error::InvalidInput`] when the trimmed name is empty or longer than [`MAX_NAME_CHARS`].
pub(super) fn clean_name(name: &str) -> Result<String> {
    let name = name.trim();
    if name.is_empty() {
        return Err(Error::InvalidInput("Enter a name for the profile.".into()));
    }
    if name.chars().count() > MAX_NAME_CHARS {
        return Err(Error::InvalidInput(format!(
            "A profile name can have at most {MAX_NAME_CHARS} characters."
        )));
    }
    Ok(name.to_owned())
}

/// Checks that `colour` is a key from [`PALETTE`].
///
/// # Errors
/// [`Error::InvalidInput`] for any other value.
pub(super) fn check_colour(colour: &str) -> Result<()> {
    if PALETTE.contains(&colour) {
        Ok(())
    } else {
        Err(Error::InvalidInput(
            "Choose a colour from the palette.".into(),
        ))
    }
}

/// Checks that no profile other than `except` uses `name`, ignoring case.
///
/// # Errors
/// [`Error::InvalidInput`] when the name is taken.
pub(super) fn check_name_free(
    profiles: &[Profile],
    name: &str,
    except: Option<Uuid>,
) -> Result<()> {
    let wanted = name.to_lowercase();
    let taken = profiles
        .iter()
        .any(|p| Some(p.id) != except && p.name.to_lowercase() == wanted);
    if taken {
        return Err(Error::InvalidInput(
            "This name is already used by another profile. Choose another name.".into(),
        ));
    }
    Ok(())
}

/// Stores a [`Uuid`] as hyphenated text. vault-core does not turn on the `serde`
/// feature of `uuid`, so the field uses this module instead.
mod uuid_text {
    use serde::de::Error as _;
    use serde::{Deserialize, Deserializer, Serializer};
    use uuid::Uuid;

    pub(super) fn serialize<S: Serializer>(id: &Uuid, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_str(&id.hyphenated())
    }

    pub(super) fn deserialize<'de, D: Deserializer<'de>>(
        deserializer: D,
    ) -> Result<Uuid, D::Error> {
        let text = String::deserialize(deserializer)?;
        Uuid::parse_str(&text).map_err(D::Error::custom)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "0f8fad5b-d9cb-469f-a165-70867728950e";

    fn profile(name: &str) -> Profile {
        Profile {
            id: Uuid::new_v4(),
            name: name.into(),
            colour: "blue".into(),
            time_zone: "UTC".into(),
            agent_access: AgentAccess::Off,
            agent_write_workouts: false,
            agent_write_routes: false,
            sex: None,
            birth_year: None,
            watches: Vec::new(),
        }
    }

    fn is_invalid(result: Result<impl std::fmt::Debug>, text: &str) -> bool {
        matches!(result, Err(Error::InvalidInput(m)) if m.contains(text))
    }

    #[test]
    fn name_is_trimmed() {
        assert_eq!(clean_name("  Sam \t").unwrap(), "Sam");
        assert_eq!(clean_name("Alex").unwrap(), "Alex");
    }

    #[test]
    fn name_needs_one_to_forty_characters() {
        assert_eq!(clean_name("A").unwrap(), "A");
        let forty = "x".repeat(40);
        assert_eq!(clean_name(&forty).unwrap(), forty);
        assert!(is_invalid(clean_name(&"x".repeat(41)), "40 characters"));
        assert!(is_invalid(clean_name(""), "Enter a name"));
        assert!(is_invalid(clean_name("   "), "Enter a name"));
    }

    #[test]
    fn name_length_counts_characters_not_bytes() {
        // 40 characters, 80 bytes in UTF-8.
        let accented = "é".repeat(40);
        assert_eq!(clean_name(&accented).unwrap(), accented);
        // Spaces around do not count.
        assert_eq!(clean_name(&format!(" {accented} ")).unwrap(), accented);
    }

    #[test]
    fn colour_must_come_from_the_palette() {
        for key in PALETTE {
            assert!(check_colour(key).is_ok(), "{key}");
        }
        for bad in ["", "Blue", "magenta", "#0000ff", " blue"] {
            assert!(is_invalid(check_colour(bad), "palette"), "{bad}");
        }
    }

    #[test]
    fn name_taken_ignoring_case() {
        let profiles = [profile("Alex"), profile("Élodie")];
        assert!(is_invalid(
            check_name_free(&profiles, "alex", None),
            "already used"
        ));
        assert!(is_invalid(
            check_name_free(&profiles, "ALEX", None),
            "already used"
        ));
        // Unicode-aware: "É" and "é" are the same letter in another case.
        assert!(is_invalid(
            check_name_free(&profiles, "élodie", None),
            "already used"
        ));
        assert!(check_name_free(&profiles, "Sam", None).is_ok());
        assert!(check_name_free(&[], "Alex", None).is_ok());
    }

    #[test]
    fn own_name_is_free_for_that_profile_only() {
        let profiles = [profile("Alex"), profile("Sam")];
        let alex = profiles[0].id;
        assert!(check_name_free(&profiles, "ALEX", Some(alex)).is_ok());
        assert!(is_invalid(
            check_name_free(&profiles, "sam", Some(alex)),
            "already used"
        ));
    }

    #[test]
    fn json_uses_the_profiles_json_field_names() {
        let mut p = profile("Alex");
        p.id = Uuid::parse_str(ID).unwrap();
        p.watches.push(Watch {
            unit_id: 3_000_000_001,
            model: "fenix 3 HR".into(),
            auto_backup: false,
        });
        let value = serde_json::to_value(&p).unwrap();
        assert_eq!(
            value,
            serde_json::json!({
                "id": ID,
                "name": "Alex",
                "colour": "blue",
                "timeZone": "UTC",
                "agentAccess": "off",
                "agentWriteWorkouts": false,
                "agentWriteRoutes": false,
                "sex": null,
                "birthYear": null,
                "watches": [{ "unitId": 3_000_000_001_u32, "model": "fenix 3 HR", "autoBackup": false }],
            })
        );
        assert_eq!(serde_json::from_value::<Profile>(value).unwrap(), p);
        // Existing profiles.json files written without autoBackup or agentWriteWorkouts
        // still load with false.
        let legacy = serde_json::json!({
            "id": ID,
            "name": "Alex",
            "colour": "blue",
            "timeZone": "UTC",
            "agentAccess": "off",
            "watches": [{ "unitId": 3_000_000_001_u32, "model": "fenix 3 HR" }],
        });
        let loaded = serde_json::from_value::<Profile>(legacy).unwrap();
        assert!(!loaded.agent_write_workouts);
        assert!(!loaded.agent_write_routes);
        assert_eq!(loaded, p);
    }

    #[test]
    fn agent_write_workouts_round_trips_when_enabled() {
        let mut p = profile("Alex");
        p.agent_write_workouts = true;
        let value = serde_json::to_value(&p).unwrap();
        assert_eq!(value["agentWriteWorkouts"], true);
        assert_eq!(serde_json::from_value::<Profile>(value).unwrap(), p);
    }

    #[test]
    fn agent_write_routes_round_trips_when_enabled() {
        let mut p = profile("Alex");
        p.agent_write_routes = true;
        let value = serde_json::to_value(&p).unwrap();
        assert_eq!(value["agentWriteRoutes"], true);
        assert_eq!(value["agentWriteWorkouts"], false);
        assert_eq!(serde_json::from_value::<Profile>(value).unwrap(), p);
    }

    #[test]
    fn fitness_details_use_lowercase_sex_and_camel_case_year() {
        let mut p = profile("Alex");
        p.sex = Some(Sex::Female);
        p.birth_year = Some(1990);
        let value = serde_json::to_value(&p).unwrap();
        assert_eq!(value["sex"], "female");
        assert_eq!(value["birthYear"], 1990);
        assert_eq!(serde_json::to_value(Sex::Male).unwrap(), "male");
        assert_eq!(serde_json::from_value::<Profile>(value).unwrap(), p);
    }

    #[test]
    fn profiles_json_without_fitness_details_loads_as_unset() {
        // Files written before sex and birth year existed have neither key.
        let text = r#"{"id":"0f8fad5b-d9cb-469f-a165-70867728950e","name":"A","colour":"blue","timeZone":"UTC","agentAccess":"off","watches":[]}"#;
        let p = serde_json::from_str::<Profile>(text).unwrap();
        assert!(!p.agent_write_workouts);
        assert!(!p.agent_write_routes);
        assert_eq!(p.sex, None);
        assert_eq!(p.birth_year, None);
    }

    #[test]
    fn json_with_a_bad_id_is_refused() {
        let text = r#"{"id":"not-a-uuid","name":"A","colour":"blue","timeZone":"UTC","agentAccess":"off","watches":[]}"#;
        assert!(serde_json::from_str::<Profile>(text).is_err());
    }
}
