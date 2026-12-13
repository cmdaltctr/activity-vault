use std::fs;
use std::time::Duration;

use tempfile::TempDir;

use super::*;
use crate::archive::{
    ArchiveKind, read_archived, read_archived_kind, sha256_hex, write_archive, write_archive_kind,
};
use crate::domain::AgentAccess;
use crate::profiles::{Profile, ProfileStore, Watch};
use crate::watch::snapshot::{list_snapshots, take_snapshot};

fn mk_paths(root: &std::path::Path) -> VaultPaths {
    VaultPaths::new(root)
}

/// Syncs with a store of its own; these tests run nothing alongside the sync.
fn sync(paths: &VaultPaths) -> Result<IcloudSyncOutcome> {
    let store = ProfileStore::with_zone_source(paths.clone(), || "Europe/London".into());
    sync_with_icloud(&store, |_| {})
}

fn seed_snapshot(vol_root: &std::path::Path, backups_dir: &Path, content: &[u8]) {
    fs::create_dir_all(vol_root.join("GARMIN/ACTIVITY")).unwrap();
    fs::write(
        vol_root.join("GARMIN/GarminDevice.xml"),
        b"<Device><Id>42</Id><Model><Description>fenix 3 HR</Description></Model></Device>",
    )
    .unwrap();
    fs::write(vol_root.join("GARMIN/ACTIVITY/RUN.FIT"), content).unwrap();
    take_snapshot(vol_root, backups_dir, Duration::ZERO).unwrap();
}

#[test]
fn missing_icloud_drive_reports_unavailable_and_sync_errors() {
    let dir = TempDir::new().unwrap();
    let paths = mk_paths(dir.path());

    let status = icloud_status(&paths).unwrap();
    assert!(!status.available);
    assert!(!status.has_backup_folder);

    let err = sync(&paths).unwrap_err();
    assert_eq!(err.kind(), "not_found");
}

#[test]
fn two_way_sync_merges_profiles_archives_and_snapshots_and_skips_databases() {
    let dir_a = TempDir::new().unwrap();
    let dir_b = TempDir::new().unwrap();
    let shared_icloud = TempDir::new().unwrap();

    let paths_a = mk_paths(dir_a.path());
    fs::create_dir_all(paths_a.icloud_drive_dir()).unwrap();

    let store_a = ProfileStore::with_zone_source(paths_a.clone(), || "Europe/London".into());
    let mut prof_a = store_a.create("Runner A", "blue").unwrap();
    prof_a = store_a
        .set_agent_access(prof_a.id, AgentAccess::Stats)
        .unwrap();
    prof_a = store_a.link_watch(prof_a.id, 42, "fenix 3 HR").unwrap();

    let fit_a = b"fit-activity-from-mac-a";
    let sha_a = sha256_hex(fit_a);
    write_archive(&paths_a.archive_dir(prof_a.id), &sha_a, fit_a).unwrap();

    let vol_a = shared_icloud.path().join("vol_a");
    seed_snapshot(
        &vol_a,
        &paths_a.watch_unit_backups_dir(prof_a.id, 42),
        fit_a,
    );

    // Sync Mac A -> iCloud
    let first = sync(&paths_a).unwrap();
    assert_eq!(first.profiles_pushed, 1);
    assert_eq!(first.archives_pushed, 1);
    assert_eq!(first.snapshots_pushed, 1);
    assert!(first.profiles_needing_rebuild.is_empty());

    // Live DB files never appear in iCloud Drive.
    assert!(
        !paths_a
            .icloud_vault_dir()
            .join("profiles")
            .join(prof_a.id.hyphenated().to_string())
            .join("activities.db")
            .exists()
    );

    // Repeat sync on Mac A is a 0/0 no-op.
    let repeat = sync(&paths_a).unwrap();
    assert_eq!(repeat.profiles_pushed, 0);
    assert_eq!(repeat.archives_pushed, 0);
    assert_eq!(repeat.snapshots_pushed, 0);

    // Copy iCloud Drive to Mac B and sync into an empty local store.
    let paths_b = mk_paths(dir_b.path());
    super::copy_dir_all(&paths_a.icloud_drive_dir(), &paths_b.icloud_drive_dir()).unwrap();

    let status_b = icloud_status(&paths_b).unwrap();
    assert!(status_b.available);
    assert!(status_b.has_backup_folder);
    assert_eq!(status_b.remote_profiles, 1);
    assert_eq!(status_b.remote_archive_files, 1);
    assert_eq!(status_b.remote_snapshots, 1);

    let pulled_b = sync(&paths_b).unwrap();
    assert_eq!(pulled_b.profiles_pulled, 1);
    assert_eq!(pulled_b.archives_pulled, 1);
    assert_eq!(pulled_b.snapshots_pulled, 1);
    assert_eq!(
        pulled_b.profiles_needing_rebuild,
        vec![prof_a.id.hyphenated().to_string()]
    );

    // Pulled profile keeps MCP agent access OFF by default and carries its watch.
    let store_b = ProfileStore::with_zone_source(paths_b.clone(), || "Europe/London".into());
    let got_b = store_b.get(prof_a.id).unwrap();
    assert_eq!(got_b.agent_access, AgentAccess::Off);
    assert_eq!(
        got_b.watches,
        vec![Watch {
            unit_id: 42,
            model: "fenix 3 HR".into(),
            auto_backup: false,
        }]
    );
    assert_eq!(
        read_archived(&paths_b.archive_dir(prof_a.id), &sha_a).unwrap(),
        fit_a
    );
    assert_eq!(
        list_snapshots(&paths_b.watch_unit_backups_dir(prof_a.id, 42))
            .unwrap()
            .len(),
        1
    );
    // Still no SQLite DB created by sync itself.
    assert!(!paths_b.database(prof_a.id).exists());
}

#[test]
fn icloud_sync_resets_agent_permissions_on_push_and_pull() {
    let dir_a = TempDir::new().unwrap();
    let paths_a = mk_paths(dir_a.path());
    fs::create_dir_all(paths_a.icloud_drive_dir()).unwrap();
    let store_a = ProfileStore::with_zone_source(paths_a.clone(), || "Europe/London".into());
    let prof_a = store_a.create("Runner A", "blue").unwrap();
    store_a
        .set_agent_access(prof_a.id, AgentAccess::StatsRoutes)
        .unwrap();
    store_a.set_agent_write_workouts(prof_a.id, true).unwrap();
    store_a.set_agent_write_routes(prof_a.id, true).unwrap();

    sync(&paths_a).unwrap();
    let remote = store::load(&paths_a.icloud_vault_dir().join("profiles.json")).unwrap();
    assert_eq!(remote[0].agent_access, AgentAccess::Off);
    assert!(!remote[0].agent_write_workouts);
    assert!(!remote[0].agent_write_routes);
    // The local profile keeps its own permissions.
    assert!(store_a.get(prof_a.id).unwrap().agent_write_routes);

    // Pulling a remote profile with every flag enabled resets them all locally.
    let dir_b = TempDir::new().unwrap();
    let paths_b = mk_paths(dir_b.path());
    fs::create_dir_all(paths_b.icloud_drive_dir()).unwrap();
    let remote_id = Uuid::new_v4();
    let remote_enabled = Profile {
        id: remote_id,
        name: "Remote".into(),
        colour: "green".into(),
        time_zone: "Europe/London".into(),
        agent_access: AgentAccess::Stats,
        agent_write_workouts: true,
        agent_write_routes: true,
        sex: None,
        birth_year: None,
        watches: vec![],
    };
    store::save(
        &paths_b.icloud_vault_dir().join("profiles.json"),
        &[remote_enabled],
    )
    .unwrap();

    sync(&paths_b).unwrap();
    let store_b = ProfileStore::with_zone_source(paths_b, || "Europe/London".into());
    let pulled = store_b.get(remote_id).unwrap();
    assert_eq!(pulled.agent_access, AgentAccess::Off);
    assert!(!pulled.agent_write_workouts);
    assert!(!pulled.agent_write_routes);
}

#[test]
fn corrupt_remote_archive_is_rejected_without_saving_locally() {
    let dir = TempDir::new().unwrap();
    let paths = mk_paths(dir.path());
    fs::create_dir_all(paths.icloud_drive_dir()).unwrap();

    let id = Uuid::new_v4();
    let profile = Profile {
        id,
        name: "Test".into(),
        colour: "blue".into(),
        time_zone: "Europe/London".into(),
        agent_access: AgentAccess::Off,
        agent_write_workouts: false,
        agent_write_routes: false,
        sex: None,
        birth_year: None,
        watches: vec![],
    };
    store::save(&paths.icloud_vault_dir().join("profiles.json"), &[profile]).unwrap();

    let good_sha = sha256_hex(b"expected");
    let bad_bucket = paths
        .icloud_vault_dir()
        .join("profiles")
        .join(id.hyphenated().to_string())
        .join("archive")
        .join(&good_sha[..2]);
    fs::create_dir_all(&bad_bucket).unwrap();
    fs::write(bad_bucket.join(format!("{good_sha}.fit")), b"tampered").unwrap();

    let outcome = sync(&paths).unwrap();
    assert_eq!(outcome.archives_pulled, 0);
    assert!(outcome.profiles_needing_rebuild.is_empty());
    assert!(!paths.archive_dir(id).join(&good_sha[..2]).exists());
}

/// A profile in the iCloud Drive `profiles.json` only, so a sync pulls it.
fn remote_profile(paths: &VaultPaths) -> Uuid {
    let id = Uuid::new_v4();
    let profile = Profile {
        id,
        name: "Test".into(),
        colour: "blue".into(),
        time_zone: "Europe/London".into(),
        agent_access: AgentAccess::Off,
        agent_write_workouts: false,
        agent_write_routes: false,
        sex: None,
        birth_year: None,
        watches: vec![],
    };
    store::save(&paths.icloud_vault_dir().join("profiles.json"), &[profile]).unwrap();
    id
}

fn remote_archive(paths: &VaultPaths, id: Uuid) -> PathBuf {
    paths
        .icloud_vault_dir()
        .join("profiles")
        .join(id.hyphenated().to_string())
        .join("archive")
}

#[test]
fn json_archive_files_push_count_and_pull_with_their_extension() {
    let dir_a = TempDir::new().unwrap();
    let dir_b = TempDir::new().unwrap();
    let paths_a = mk_paths(dir_a.path());
    fs::create_dir_all(paths_a.icloud_drive_dir()).unwrap();
    let store_a = ProfileStore::with_zone_source(paths_a.clone(), || "Europe/London".into());
    let prof = store_a.create("Runner A", "blue").unwrap();
    let json = br#"[{"calendarDate":"2024-03-02","deepSleepSeconds":5400}]"#;
    let sha_json = sha256_hex(json);
    let fit = b"fit-bytes-next-to-json";
    let sha_fit = sha256_hex(fit);
    let archive_a = paths_a.archive_dir(prof.id);
    write_archive_kind(&archive_a, &sha_json, ArchiveKind::Json, json).unwrap();
    write_archive(&archive_a, &sha_fit, fit).unwrap();

    let pushed = sync(&paths_a).unwrap();
    assert_eq!(pushed.archives_pushed, 2);
    let remote = remote_archive(&paths_a, prof.id);
    assert!(
        remote
            .join(&sha_json[..2])
            .join(format!("{sha_json}.json"))
            .is_file()
    );
    assert!(
        !remote
            .join(&sha_json[..2])
            .join(format!("{sha_json}.fit"))
            .exists()
    );

    let paths_b = mk_paths(dir_b.path());
    super::copy_dir_all(&paths_a.icloud_drive_dir(), &paths_b.icloud_drive_dir()).unwrap();
    assert_eq!(icloud_status(&paths_b).unwrap().remote_archive_files, 2);
    let pulled = sync(&paths_b).unwrap();
    assert_eq!(pulled.archives_pulled, 2);
    assert_eq!(
        pulled.profiles_needing_rebuild,
        vec![prof.id.hyphenated().to_string()]
    );
    let archive_b = paths_b.archive_dir(prof.id);
    assert_eq!(
        read_archived_kind(&archive_b, &sha_json, ArchiveKind::Json).unwrap(),
        json
    );
    assert_eq!(read_archived(&archive_b, &sha_fit).unwrap(), fit);

    // A repeat sync copies nothing in either direction.
    let repeat = sync(&paths_b).unwrap();
    assert_eq!((repeat.archives_pushed, repeat.archives_pulled), (0, 0));
}

#[test]
fn corrupt_remote_json_archive_is_rejected_without_saving_locally() {
    let dir = TempDir::new().unwrap();
    let paths = mk_paths(dir.path());
    fs::create_dir_all(paths.icloud_drive_dir()).unwrap();
    let id = remote_profile(&paths);
    let good_sha = sha256_hex(b"[]");
    let bucket = remote_archive(&paths, id).join(&good_sha[..2]);
    fs::create_dir_all(&bucket).unwrap();
    fs::write(bucket.join(format!("{good_sha}.json")), b"[1]").unwrap();

    let outcome = sync(&paths).unwrap();
    assert_eq!(outcome.archives_pulled, 0);
    assert!(outcome.profiles_needing_rebuild.is_empty());
    assert!(!paths.archive_dir(id).join(&good_sha[..2]).exists());
}

#[test]
fn unknown_and_temporary_archive_files_are_not_synced() {
    let dir = TempDir::new().unwrap();
    let paths = mk_paths(dir.path());
    fs::create_dir_all(paths.icloud_drive_dir()).unwrap();
    let id = remote_profile(&paths);
    let sha = sha256_hex(b"[]");
    let bucket = remote_archive(&paths, id).join(&sha[..2]);
    fs::create_dir_all(&bucket).unwrap();
    fs::write(bucket.join(format!("{sha}.json.tmp")), b"[]").unwrap();
    fs::write(bucket.join(format!("{sha}.zip")), b"[]").unwrap();

    assert_eq!(icloud_status(&paths).unwrap().remote_archive_files, 0);
    let outcome = sync(&paths).unwrap();
    assert_eq!(outcome.archives_pulled, 0);
    assert!(outcome.profiles_needing_rebuild.is_empty());
}

#[test]
fn icloud_sync_defaults_to_enabled_with_auto_sync_and_respects_disable() {
    use crate::icloud::{IcloudSyncSettings, load_icloud_settings, save_icloud_settings};

    let dir = TempDir::new().unwrap();
    let paths = mk_paths(dir.path());
    fs::create_dir_all(paths.icloud_drive_dir()).unwrap();

    let default_status = icloud_status(&paths).unwrap();
    assert!(default_status.available);
    assert!(default_status.enabled);
    assert!(default_status.auto_sync);

    // Disabling sync blocks sync_with_icloud without creating the backup folder.
    save_icloud_settings(
        &paths,
        IcloudSyncSettings {
            enabled: false,
            auto_sync: true,
        },
    )
    .unwrap();
    let disabled = icloud_status(&paths).unwrap();
    assert!(!disabled.enabled);
    assert!(disabled.auto_sync);
    let err = sync(&paths).unwrap_err();
    assert_eq!(err.kind(), "invalid_input");
    assert!(!paths.icloud_vault_dir().exists());

    // Enabling sync with auto_sync disabled persists and still allows manual sync.
    save_icloud_settings(
        &paths,
        IcloudSyncSettings {
            enabled: true,
            auto_sync: false,
        },
    )
    .unwrap();
    assert_eq!(
        load_icloud_settings(&paths).unwrap(),
        IcloudSyncSettings {
            enabled: true,
            auto_sync: false,
        }
    );
    let outcome = sync(&paths).unwrap();
    assert_eq!(outcome.profiles_pushed, 0);
    assert!(paths.icloud_vault_dir().is_dir());
}
