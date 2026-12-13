//! Test fixture: a temporary home folder with profiles and seeded databases.

use rusqlite::Connection;
use tempfile::TempDir;
use uuid::Uuid;

use super::AgentVault;
use crate::calendar::{
    SaveWorkoutTemplateInput, SavedWorkoutBlock, SavedWorkoutDuration, SavedWorkoutStep,
    SavedWorkoutStepType, SavedWorkoutTarget,
};
use crate::db::open_app;
use crate::domain::AgentAccess;
use crate::paths::VaultPaths;
use crate::profiles::ProfileStore;
use crate::queries::test_support::{Seed, insert, insert_laps, insert_streams, streams, utc};

/// A home folder, the app's profile store and the agent view over the same files.
pub(crate) struct Vault {
    pub home: TempDir,
    pub store: ProfileStore,
    pub agent: AgentVault,
}

impl Vault {
    pub(crate) fn new() -> Self {
        let home = tempfile::tempdir().unwrap();
        let paths = VaultPaths::new(home.path());
        Self {
            store: ProfileStore::with_zone_source(paths.clone(), || "Europe/London".to_owned()),
            agent: AgentVault::new(paths),
            home,
        }
    }

    pub(crate) fn paths(&self) -> VaultPaths {
        VaultPaths::new(self.home.path())
    }

    /// Creates a profile at `level` without creating its database file. Returns its ID.
    pub(crate) fn profile_without_db(&self, name: &str, level: AgentAccess) -> Uuid {
        let id = self.store.create(name, "blue").unwrap().id;
        self.store.set_agent_access(id, level).unwrap();
        id
    }

    /// Creates a profile at `level` with an empty database. Returns its ID.
    pub(crate) fn profile(&self, name: &str, level: AgentAccess) -> Uuid {
        let id = self.profile_without_db(name, level);
        drop(open_app(&self.paths().database(id)).unwrap());
        id
    }

    /// Turns on workout and calendar writes for profile `id`.
    pub(crate) fn enable_workout_writes(&self, id: Uuid) {
        self.store.set_agent_write_workouts(id, true).unwrap();
    }

    /// The app's connection to a profile database, for seeding and comparing.
    pub(crate) fn app_db(&self, id: Uuid) -> Connection {
        open_app(&self.paths().database(id)).unwrap()
    }

    /// Adds a 2019 cycling activity with two laps and `samples` GPS samples. Returns its id.
    pub(crate) fn seed_ride(&self, id: Uuid, samples: usize) -> i64 {
        let conn = self.app_db(id);
        let activity = insert(&conn, &Seed::new("cycling", utc("2019-06-01 08:00"), 3600));
        insert_laps(&conn, activity, 2);
        insert_streams(&conn, activity, &streams(samples, true));
        activity
    }
}

/// Imports the synthetic Garmin Connect JSON `files` (paths under `fixtures/json`) into
/// profile `id`, as the app does.
pub(crate) fn seed_json(vault: &Vault, id: Uuid, files: &[&str]) {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/json");
    let mut conn = vault.app_db(id);
    for file in files {
        let bytes = std::fs::read(root.join(file)).unwrap();
        let sha = crate::archive::sha256_hex(&bytes);
        let source = crate::import::save::SourceFile {
            sha256: &sha,
            source_name: "x.json",
            bytes: &bytes,
        };
        crate::import::save_json::save_json(&mut conn, &vault.home.path().join("archive"), &source)
            .unwrap();
    }
}

/// Builds one workout step with empty step notes.
pub(crate) fn workout_step(
    step_type: SavedWorkoutStepType,
    duration: SavedWorkoutDuration,
    target: SavedWorkoutTarget,
) -> SavedWorkoutStep {
    SavedWorkoutStep {
        step_type,
        notes: String::new(),
        duration,
        target,
    }
}

/// Builds a valid structured workout input for tests.
pub(crate) fn sample_workout(name: &str, sport: &str, notes: &str) -> SaveWorkoutTemplateInput {
    SaveWorkoutTemplateInput {
        id: None,
        name: name.to_owned(),
        sport: sport.to_owned(),
        notes: notes.to_owned(),
        blocks: vec![
            SavedWorkoutBlock::Step(workout_step(
                SavedWorkoutStepType::Warmup,
                SavedWorkoutDuration::Time { seconds: 600 },
                SavedWorkoutTarget::Open,
            )),
            SavedWorkoutBlock::Repeat {
                repeat_count: 4,
                steps: vec![
                    workout_step(
                        SavedWorkoutStepType::Active,
                        SavedWorkoutDuration::Distance { metres: 1000 },
                        SavedWorkoutTarget::HeartRateZone { zone: 4 },
                    ),
                    workout_step(
                        SavedWorkoutStepType::Recovery,
                        SavedWorkoutDuration::Time { seconds: 120 },
                        SavedWorkoutTarget::Open,
                    ),
                ],
            },
            SavedWorkoutBlock::Step(workout_step(
                SavedWorkoutStepType::Cooldown,
                SavedWorkoutDuration::Open,
                SavedWorkoutTarget::Open,
            )),
        ],
        route_id: None,
        clear_route: false,
    }
}
