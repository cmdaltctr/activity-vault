use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use tempfile::TempDir;

use super::*;
use crate::Error;
use crate::archive::sha256_hex;
use crate::domain::FileStatus;
use crate::import::save::{SourceFile, record_skipped, save_activity};
use crate::import::test_support::{outdoor_run, test_profile};

/// Made-up unit ID (the same synthetic value the profile tests use).
const UNIT_ID: u32 = 3_000_000_001;

/// A synthetic `GarminDevice.xml` in the real layout. The decoy `<Id>` and `<Description>`
/// come first and sit deeper, so only the right elements may be read.
fn device_xml(id: &str, model: &str) -> String {
    format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<Device xmlns="http://www.garmin.com/xmlschemas/GarminDevice/v2">
  <Extensions><Id>1</Id><Description>decoy</Description></Extensions>
  <Model>
    <PartNumber>006-B0000-00</PartNumber>
    <SoftwareVersion>100</SoftwareVersion>
    <Description>{model}</Description>
  </Model>
  <Id>{id}</Id>
  <DisplayName>Test watch</DisplayName>
  <MassStorageMode>
    <DataType>
      <Name>FIT_TYPE_4</Name>
      <File><Location><Path>GARMIN/ACTIVITY</Path></Location></File>
    </DataType>
  </MassStorageMode>
</Device>
"#
    )
}

/// A folder that stands in for `/Volumes`.
struct Volumes {
    dir: TempDir,
}

impl Volumes {
    fn new() -> Self {
        Self {
            dir: tempfile::tempdir().unwrap(),
        }
    }
    fn root(&self) -> &Path {
        self.dir.path()
    }
    /// A volume with `GARMIN/GarminDevice.xml` and `GARMIN/ACTIVITY/` in the given case.
    fn watch(
        &self,
        volume: &str,
        garmin: &str,
        xml_name: &str,
        activity: &str,
        xml: &str,
    ) -> PathBuf {
        let garmin_dir = self.root().join(volume).join(garmin);
        fs::create_dir_all(garmin_dir.join(activity)).unwrap();
        fs::write(garmin_dir.join(xml_name), xml).unwrap();
        self.root().join(volume)
    }
    fn standard(&self, volume: &str) -> PathBuf {
        self.watch(
            volume,
            "GARMIN",
            "GarminDevice.xml",
            "ACTIVITY",
            &device_xml(&UNIT_ID.to_string(), "fenix 3 HR"),
        )
    }
}

#[test]
fn finds_a_watch_and_reads_its_model_and_unit_id() {
    let volumes = Volumes::new();
    let volume = volumes.standard("GARMIN");
    fs::create_dir_all(volumes.root().join("Macintosh HD/Users")).unwrap();
    // A volume with a GARMIN folder but no GarminDevice.xml is not a watch.
    fs::create_dir_all(volumes.root().join("USB/GARMIN/ACTIVITY")).unwrap();
    fs::write(volumes.root().join("a-file"), b"not a volume").unwrap();

    let watches = find_watches(volumes.root()).unwrap();

    assert_eq!(
        watches,
        [MountedWatch {
            volume: volume.clone(),
            unit_id: UNIT_ID,
            model: "fenix 3 HR".into(),
            firmware: Some("100".into()),
            activity_dir: volume.join("GARMIN/ACTIVITY"),
        }]
    );
}

#[test]
fn folder_and_file_names_are_matched_ignoring_case() {
    let volumes = Volumes::new();
    let volume = volumes.watch(
        "W",
        "garmin",
        "garmindevice.XML",
        "Activity",
        &device_xml(" 42 ", " fenix 5S "),
    );

    let watches = find_watches(volumes.root()).unwrap();

    assert_eq!(watches.len(), 1);
    assert_eq!(watches[0].unit_id, 42);
    assert_eq!(watches[0].model, "fenix 5S");
    assert_eq!(watches[0].activity_dir, volume.join("garmin/Activity"));
}

#[test]
fn several_watches_are_listed_by_volume_name() {
    let volumes = Volumes::new();
    volumes.standard("GARMIN 1");
    volumes.standard("GARMIN");
    let watches = find_watches(volumes.root()).unwrap();
    let names: Vec<_> = watches
        .iter()
        .map(|w| w.volume.file_name().unwrap().to_owned())
        .collect();
    assert_eq!(names, ["GARMIN", "GARMIN 1"]);
}

#[test]
fn volumes_without_a_readable_device_file_are_skipped() {
    let volumes = Volumes::new();
    let xml = |id: &str, model: &str| device_xml(id, model);
    volumes.watch(
        "bad-xml",
        "GARMIN",
        "GarminDevice.xml",
        "ACTIVITY",
        "<Device><Id>",
    );
    volumes.watch(
        "text-id",
        "GARMIN",
        "GarminDevice.xml",
        "ACTIVITY",
        &xml("abc", "m"),
    );
    volumes.watch(
        "big-id",
        "GARMIN",
        "GarminDevice.xml",
        "ACTIVITY",
        &xml("4294967296", "m"),
    );
    volumes.watch(
        "no-model",
        "GARMIN",
        "GarminDevice.xml",
        "ACTIVITY",
        &xml("7", " "),
    );
    volumes.watch(
        "no-id",
        "GARMIN",
        "GarminDevice.xml",
        "ACTIVITY",
        "<Device><Model><Description>m</Description></Model></Device>",
    );
    // GarminDevice.xml but no ACTIVITY folder (an ACTIVITY file does not count).
    let no_activity = volumes.root().join("no-activity/GARMIN");
    fs::create_dir_all(&no_activity).unwrap();
    fs::write(no_activity.join("GarminDevice.xml"), xml("7", "m")).unwrap();
    fs::write(no_activity.join("ACTIVITY"), b"a file").unwrap();

    assert!(find_watches(volumes.root()).unwrap().is_empty());
}

#[test]
fn a_missing_volumes_folder_means_no_watch() {
    let volumes = Volumes::new();
    assert!(
        find_watches(&volumes.root().join("missing"))
            .unwrap()
            .is_empty()
    );
}

/// Makes a folder unreadable for the life of the guard.
struct Locked(PathBuf);

impl Locked {
    fn new(path: PathBuf) -> Self {
        fs::set_permissions(&path, fs::Permissions::from_mode(0o000)).unwrap();
        Self(path)
    }
}

impl Drop for Locked {
    fn drop(&mut self) {
        let mode = if self.0.is_dir() { 0o755 } else { 0o644 };
        fs::set_permissions(&self.0, fs::Permissions::from_mode(mode)).unwrap();
    }
}

#[test]
fn an_unreadable_volumes_folder_gives_the_removable_volumes_error() {
    let volumes = Volumes::new();
    let root = volumes.root().join("Volumes");
    fs::create_dir_all(&root).unwrap();
    let _locked = Locked::new(root.clone());
    let result = find_watches(&root);
    assert!(
        matches!(result, Err(Error::VolumeAccessDenied)),
        "{result:?}"
    );
}

#[test]
fn access_denied_gives_the_removable_volumes_error() {
    let volumes = Volumes::new();
    let volume = volumes.standard("GARMIN");
    let _locked = Locked::new(volume);
    let result = find_watches(volumes.root());
    assert!(
        matches!(result, Err(Error::VolumeAccessDenied)),
        "{result:?}"
    );
}

#[test]
fn a_denied_volume_not_named_garmin_is_skipped() {
    let volumes = Volumes::new();
    let watch = volumes.standard("GARMIN");
    let stick = volumes.root().join("USB STICK");
    fs::create_dir_all(stick.join("photos")).unwrap();
    let _locked = Locked::new(stick);

    let watches = find_watches(volumes.root()).unwrap();

    assert_eq!(watches.len(), 1);
    assert_eq!(watches[0].volume, watch);
}

#[test]
fn a_denied_volume_named_garmin_in_any_case_gives_the_error() {
    let volumes = Volumes::new();
    let volume = volumes.standard("garmin");
    let _locked = Locked::new(volume.join("GARMIN"));
    let result = find_watches(volumes.root());
    assert!(
        matches!(result, Err(Error::VolumeAccessDenied)),
        "{result:?}"
    );
}

#[test]
fn a_denied_activity_folder_on_a_garmin_volume_gives_the_error() {
    let volumes = Volumes::new();
    volumes.standard("GARMIN");
    let dir = volumes.root().join("GARMIN/GARMIN/ACTIVITY");
    let _locked = Locked::new(dir);
    let watches = find_watches(volumes.root()).unwrap();
    let result = activity_files(&watches[0].activity_dir);
    assert!(
        matches!(result, Err(Error::VolumeAccessDenied)),
        "{result:?}"
    );
}

#[test]
fn activity_files_ignores_apple_double_files() {
    let volumes = Volumes::new();
    let dir = volumes.standard("GARMIN").join("GARMIN/ACTIVITY");
    fs::write(dir.join("X.FIT"), b"x").unwrap();
    fs::write(dir.join("._X.FIT"), b"apple double").unwrap();
    assert_eq!(activity_files(&dir).unwrap(), [dir.join("X.FIT")]);
}

#[test]
fn activity_files_lists_fit_files_in_any_case() {
    let volumes = Volumes::new();
    let dir = volumes.standard("GARMIN").join("GARMIN/ACTIVITY");
    for name in ["B.FIT", "a.fit", "c.Fit", "notes.txt"] {
        fs::write(dir.join(name), name).unwrap();
    }
    fs::create_dir_all(dir.join("SUB.FIT")).unwrap();

    let files = activity_files(&dir).unwrap();

    assert_eq!(
        files,
        [dir.join("B.FIT"), dir.join("a.fit"), dir.join("c.Fit")]
    );
}

#[test]
fn activity_files_access_denied_gives_the_removable_volumes_error() {
    let volumes = Volumes::new();
    let dir = volumes.standard("GARMIN").join("GARMIN/ACTIVITY");
    let _locked = Locked::new(dir.clone());
    assert!(matches!(
        activity_files(&dir),
        Err(Error::VolumeAccessDenied)
    ));
}

/// Three activity files with different bytes.
fn three_files(dir: &Path) -> Vec<PathBuf> {
    ["A1.FIT", "A2.FIT", "A3.FIT"]
        .iter()
        .map(|name| {
            let path = dir.join(name);
            fs::write(&path, format!("synthetic {name}")).unwrap();
            path
        })
        .collect()
}

fn sha_of(path: &Path) -> String {
    sha256_hex(&fs::read(path).unwrap())
}

#[test]
fn a_file_counts_as_new_until_the_profile_has_seen_it_with_any_status() {
    let mut profile = test_profile();
    let volumes = Volumes::new();
    let files = three_files(&volumes.standard("GARMIN").join("GARMIN/ACTIVITY"));
    assert_eq!(count_new(&profile.conn, &files).unwrap(), 3);

    let skipped = sha_of(&files[0]);
    record_skipped(
        &profile.conn,
        &skipped,
        "A1.FIT",
        1,
        FileStatus::DuplicateActivity,
    )
    .unwrap();
    assert_eq!(count_new(&profile.conn, &files).unwrap(), 2);

    let other = sha_of(&files[1]);
    record_skipped(&profile.conn, &other, "A2.FIT", 1, FileStatus::NotActivity).unwrap();
    assert_eq!(count_new(&profile.conn, &files).unwrap(), 1);

    let bytes = fs::read(&files[2]).unwrap();
    let source = SourceFile {
        sha256: &sha_of(&files[2]),
        source_name: "A3.FIT",
        bytes: &bytes,
    };
    let parsed = outdoor_run(UNIT_ID, 1_000_000_000);
    save_activity(&mut profile.conn, &profile.archive_dir, &source, &[parsed]).unwrap();
    assert_eq!(count_new(&profile.conn, &files).unwrap(), 0);
}

#[test]
fn an_unreadable_file_gives_the_removable_volumes_error() {
    let profile = test_profile();
    let volumes = Volumes::new();
    let files = three_files(&volumes.standard("GARMIN").join("GARMIN/ACTIVITY"));
    let _locked = Locked::new(files[1].clone());
    let result = count_new(&profile.conn, &files);
    assert!(
        matches!(result, Err(Error::VolumeAccessDenied)),
        "{result:?}"
    );
}

/// Every file and folder under `root`: relative path, size, modified time and content.
fn snapshot(root: &Path) -> Vec<(PathBuf, u64, SystemTime, Vec<u8>)> {
    let mut items = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(path) = stack.pop() {
        let meta = fs::symlink_metadata(&path).unwrap();
        let content = if meta.is_file() {
            fs::read(&path).unwrap()
        } else {
            for entry in fs::read_dir(&path).unwrap() {
                stack.push(entry.unwrap().path());
            }
            Vec::new()
        };
        let relative = path.strip_prefix(root).unwrap().to_path_buf();
        items.push((relative, meta.len(), meta.modified().unwrap(), content));
    }
    items.sort();
    items
}

#[test]
fn detection_and_counting_leave_the_volume_unchanged() {
    let profile = test_profile();
    let volumes = Volumes::new();
    let volume = volumes.standard("GARMIN");
    let files = three_files(&volume.join("GARMIN/ACTIVITY"));
    let skipped = sha_of(&files[0]);
    record_skipped(
        &profile.conn,
        &skipped,
        "A1.FIT",
        1,
        FileStatus::DuplicateActivity,
    )
    .unwrap();
    let before = snapshot(volumes.root());

    let watches = find_watches(volumes.root()).unwrap();
    let listed = activity_files(&watches[0].activity_dir).unwrap();
    assert_eq!(count_new(&profile.conn, &listed).unwrap(), 2);

    assert_eq!(snapshot(volumes.root()), before);
}

#[test]
fn watch_error_turns_only_a_refused_read_into_the_removable_volumes_error() {
    let denied = Error::Io(std::io::Error::from(std::io::ErrorKind::PermissionDenied));
    assert!(matches!(watch_error(denied), Error::VolumeAccessDenied));
    let gone = Error::Io(std::io::Error::from(std::io::ErrorKind::NotFound));
    assert!(matches!(watch_error(gone), Error::Io(_)));
    let other = Error::InvalidInput("x".into());
    assert!(matches!(watch_error(other), Error::InvalidInput(_)));
}

#[test]
fn watch_fit_files_includes_activity_and_monitor_folders_case_insensitively() {
    let volumes = Volumes::new();
    let volume = volumes.standard("GARMIN");
    let activity = volume.join("GARMIN/ACTIVITY");
    let monitor = volume.join("GARMIN/Monitor");
    fs::create_dir_all(&monitor).unwrap();
    fs::write(activity.join("A1.FIT"), b"activity").unwrap();
    fs::write(monitor.join("M1.FIT"), b"wellness").unwrap();
    fs::write(monitor.join("._M1.FIT"), b"appledouble").unwrap();

    let found = watch_fit_files(&activity).unwrap();
    assert_eq!(found, [activity.join("A1.FIT"), monitor.join("M1.FIT")]);
}
