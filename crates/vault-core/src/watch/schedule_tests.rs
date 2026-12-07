use std::fs::{self, File};
use std::os::unix::fs::{PermissionsExt, symlink};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use tempfile::TempDir;

use super::*;
use crate::Error;

const FENIX_3_HR_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<Device xmlns="http://www.garmin.com/xmlschemas/GarminDevice/v2">
  <Model>
    <PartNumber>006-B2050-00</PartNumber>
    <SoftwareVersion>540</SoftwareVersion>
    <Description>fenix 3 HR</Description>
  </Model>
  <Id>3000000001</Id>
  <MassStorageMode>
    <DataType>
      <Name>FIT_TYPE_4</Name>
      <File>
        <Specification><Identifier>FIT</Identifier></Specification>
        <Location><Path>GARMIN/ACTIVITY</Path><FileExtension>FIT</FileExtension></Location>
        <TransferDirection>OutputFromUnit</TransferDirection>
      </File>
    </DataType>
    <DataType>
      <Name>FIT_TYPE_7</Name>
      <File>
        <Specification><Identifier>FIT</Identifier></Specification>
        <Location><Path>GARMIN/SCHEDULE</Path><FileExtension>FIT</FileExtension></Location>
        <TransferDirection>OutputFromUnit</TransferDirection>
      </File>
      <File>
        <Specification><Identifier>FIT</Identifier></Specification>
        <Location><Path>GARMIN/NEWFILES</Path><FileExtension>FIT</FileExtension></Location>
        <TransferDirection>InputToUnit</TransferDirection>
      </File>
    </DataType>
  </MassStorageMode>
</Device>
"#;

const NO_FIT_TYPE_7_XML: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<Device xmlns="http://www.garmin.com/xmlschemas/GarminDevice/v2">
  <MassStorageMode>
    <DataType>
      <Name>FIT_TYPE_5</Name>
      <File>
        <Location><Path>GARMIN/NEWFILES</Path><FileExtension>FIT</FileExtension></Location>
        <TransferDirection>InputToUnit</TransferDirection>
      </File>
    </DataType>
  </MassStorageMode>
</Device>
"#;

const FIT_TYPE_7_OUTPUT_ONLY_XML: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<Device xmlns="http://www.garmin.com/xmlschemas/GarminDevice/v2">
  <MassStorageMode>
    <DataType>
      <Name>FIT_TYPE_7</Name>
      <File>
        <Location><Path>GARMIN/SCHEDULE</Path><FileExtension>FIT</FileExtension></Location>
        <TransferDirection>OutputFromUnit</TransferDirection>
      </File>
    </DataType>
  </MassStorageMode>
</Device>
"#;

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

fn make_watch(xml: Option<&str>) -> (TempDir, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let vol = dir.path().join("GARMIN_VOL");
    fs::create_dir_all(vol.join("GARMIN")).unwrap();
    if let Some(content) = xml {
        fs::write(vol.join("GARMIN/GarminDevice.xml"), content).unwrap();
    }
    (dir, vol)
}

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
fn xml_supports_fit_type_7_accepts_garmin_layout_and_path_variants() {
    assert!(xml_supports_fit_type_7(FENIX_3_HR_XML));

    for (name, dir, path) in [
        ("fit_type_7", "inputtounit", "Garmin/NewFiles"),
        (" FIT_TYPE_7 ", " InputToUnit ", "/GARMIN/NEWFILES/"),
        ("FIT_TYPE_7", "INPUTTOUNIT", r"\GARMIN\NEWFILES\"),
        ("FIT_TYPE_7", "InputToUnit", r" Garmin\NewFiles "),
    ] {
        let xml = format!(
            r#"<Device><MassStorageMode><DataType>
                <Name>{name}</Name>
                <File>
                    <Location><Path>{path}</Path></Location>
                    <TransferDirection>{dir}</TransferDirection>
                </File>
            </DataType></MassStorageMode></Device>"#
        );
        assert!(
            xml_supports_fit_type_7(&xml),
            "should accept ({name:?}, {dir:?}, {path:?})"
        );
    }

    // Multiple FIT_TYPE_7 blocks: first output-only, second InputToUnit.
    let split = r#"<Device><MassStorageMode>
        <DataType>
            <Name>FIT_TYPE_7</Name>
            <File>
                <Location><Path>GARMIN/SCHEDULE</Path></Location>
                <TransferDirection>OutputFromUnit</TransferDirection>
            </File>
        </DataType>
        <DataType>
            <Name>FIT_TYPE_7</Name>
            <File>
                <Location><Path>GARMIN/NEWFILES</Path></Location>
                <TransferDirection>InputToUnit</TransferDirection>
            </File>
        </DataType>
    </MassStorageMode></Device>"#;
    assert!(xml_supports_fit_type_7(split));
}

#[test]
fn xml_supports_fit_type_7_rejects_missing_wrong_direction_or_wrong_path() {
    assert!(!xml_supports_fit_type_7(NO_FIT_TYPE_7_XML));
    assert!(!xml_supports_fit_type_7(FIT_TYPE_7_OUTPUT_ONLY_XML));
    assert!(!xml_supports_fit_type_7("<Device><Broken"));

    for bad_path in [
        "GARMIN/SCHEDULE",
        "GARMIN/NEWFILES/SUB",
        "NEWFILES",
        "GARMIN/NEWFILES2",
        "OTHER/GARMIN/NEWFILES",
        "GARMIN//NEWFILES",
        "",
    ] {
        let xml = format!(
            r#"<Device><MassStorageMode><DataType>
                <Name>FIT_TYPE_7</Name>
                <File>
                    <Location><Path>{bad_path}</Path></Location>
                    <TransferDirection>InputToUnit</TransferDirection>
                </File>
            </DataType></MassStorageMode></Device>"#
        );
        assert!(!xml_supports_fit_type_7(&xml), "must reject {bad_path:?}");
    }

    // Must not combine InputToUnit from one <File> with GARMIN/NEWFILES from another <File>.
    let mismatched_files = r#"<Device><MassStorageMode><DataType>
        <Name>FIT_TYPE_7</Name>
        <File>
            <Location><Path>GARMIN/SCHEDULE</Path></Location>
            <TransferDirection>InputToUnit</TransferDirection>
        </File>
        <File>
            <Location><Path>GARMIN/NEWFILES</Path></Location>
            <TransferDirection>OutputFromUnit</TransferDirection>
        </File>
    </DataType></MassStorageMode></Device>"#;
    assert!(!xml_supports_fit_type_7(mismatched_files));
}

#[test]
fn watch_schedule_support_detects_supported_watch_and_existing_schedule_ignoring_case() {
    let (_dir, vol) = make_watch(Some(FENIX_3_HR_XML));
    let without_schedule = watch_schedule_support(&vol).unwrap();
    assert_eq!(
        without_schedule,
        WatchScheduleSupport {
            supported: true,
            reason: None,
            has_existing_schedule: false,
        }
    );

    let dir2 = tempfile::tempdir().unwrap();
    let vol2 = dir2.path().join("VOL");
    fs::create_dir_all(vol2.join("garmin/Schedule")).unwrap();
    fs::write(vol2.join("garmin/garmindevice.XML"), FENIX_3_HR_XML).unwrap();
    fs::write(vol2.join("garmin/Schedule/schedule.fit"), b"fit-bytes").unwrap();

    let with_schedule = watch_schedule_support(&vol2).unwrap();
    assert_eq!(
        with_schedule,
        WatchScheduleSupport {
            supported: true,
            reason: None,
            has_existing_schedule: true,
        }
    );

    let json = serde_json::to_value(&with_schedule).unwrap();
    assert_eq!(json["supported"], true);
    assert_eq!(json["reason"], serde_json::Value::Null);
    assert_eq!(json["hasExistingSchedule"], true);
}

#[test]
fn watch_schedule_support_reports_plain_reasons_when_unsupported() {
    let dir = tempfile::tempdir().unwrap();

    // Missing volume.
    let missing_vol = watch_schedule_support(&dir.path().join("NO_WATCH")).unwrap();
    assert!(!missing_vol.supported);
    assert!(!missing_vol.has_existing_schedule);
    assert!(missing_vol.reason.is_some());

    // Volume without GARMIN folder.
    let no_garmin = dir.path().join("EMPTY_VOL");
    fs::create_dir_all(&no_garmin).unwrap();
    let res = watch_schedule_support(&no_garmin).unwrap();
    assert!(!res.supported);
    assert!(res.reason.as_deref().is_some_and(|r| r.contains("GARMIN")));

    // Missing GarminDevice.xml, with existing schedule still reported.
    let (_d1, vol_no_xml) = make_watch(None);
    fs::create_dir_all(vol_no_xml.join("GARMIN/SCHEDULE")).unwrap();
    fs::write(vol_no_xml.join("GARMIN/SCHEDULE/SCHEDULE.FIT"), b"sched").unwrap();
    let res = watch_schedule_support(&vol_no_xml).unwrap();
    assert!(!res.supported);
    assert!(res.has_existing_schedule);
    assert!(
        res.reason
            .as_deref()
            .is_some_and(|r| r.contains("GarminDevice.xml"))
    );

    // No FIT_TYPE_7 declaration.
    let (_d2, vol_no_ft7) = make_watch(Some(NO_FIT_TYPE_7_XML));
    let res = watch_schedule_support(&vol_no_ft7).unwrap();
    assert!(!res.supported);
    assert!(
        res.reason
            .as_deref()
            .is_some_and(|r| r.contains("FIT_TYPE_7"))
    );

    // FIT_TYPE_7 without InputToUnit -> GARMIN/NEWFILES.
    let (_d3, vol_out_only) = make_watch(Some(FIT_TYPE_7_OUTPUT_ONLY_XML));
    let res = watch_schedule_support(&vol_out_only).unwrap();
    assert!(!res.supported);
    assert!(
        res.reason
            .as_deref()
            .is_some_and(|r| r.contains("GARMIN/NEWFILES"))
    );

    // Malformed XML and invalid UTF-8.
    let (_d4, vol_bad_xml) = make_watch(Some("<Device><Broken"));
    let res = watch_schedule_support(&vol_bad_xml).unwrap();
    assert!(!res.supported);
    assert!(res.reason.is_some());

    let (_d5, vol_bad_utf8) = make_watch(None);
    fs::write(vol_bad_utf8.join("GARMIN/GarminDevice.xml"), [0xFF, 0xFE]).unwrap();
    let res = watch_schedule_support(&vol_bad_utf8).unwrap();
    assert!(!res.supported);
    assert!(res.reason.is_some());
}

#[test]
fn watch_schedule_support_and_read_refuse_symlinks() {
    let dir = tempfile::tempdir().unwrap();
    let outside = dir.path().join("outside");
    fs::create_dir_all(&outside).unwrap();
    let outside_file = outside.join("secret.fit");
    fs::write(&outside_file, b"secret").unwrap();

    // 1. Symlink volume.
    let (_d1, real_vol) = make_watch(Some(FENIX_3_HR_XML));
    let link_vol = dir.path().join("link_vol");
    symlink(&real_vol, &link_vol).unwrap();
    assert!(matches!(
        watch_schedule_support(&link_vol),
        Err(Error::InvalidInput(_))
    ));
    assert!(matches!(
        read_watch_schedule(&link_vol),
        Err(Error::InvalidInput(_))
    ));

    // 2. Symlink GARMIN folder.
    let vol_g = dir.path().join("vol_g");
    fs::create_dir_all(&vol_g).unwrap();
    symlink(&outside, vol_g.join("GARMIN")).unwrap();
    assert!(matches!(
        watch_schedule_support(&vol_g),
        Err(Error::InvalidInput(_))
    ));
    assert!(matches!(
        read_watch_schedule(&vol_g),
        Err(Error::InvalidInput(_))
    ));

    // 3. Symlink GarminDevice.xml.
    let (_d2, vol_xml) = make_watch(None);
    symlink(&outside_file, vol_xml.join("GARMIN/GarminDevice.xml")).unwrap();
    assert!(matches!(
        watch_schedule_support(&vol_xml),
        Err(Error::InvalidInput(_))
    ));

    // 4. Symlink SCHEDULE folder.
    let (_d3, vol_sched_dir) = make_watch(Some(FENIX_3_HR_XML));
    symlink(&outside, vol_sched_dir.join("GARMIN/SCHEDULE")).unwrap();
    assert!(matches!(
        watch_schedule_support(&vol_sched_dir),
        Err(Error::InvalidInput(_))
    ));
    assert!(matches!(
        read_watch_schedule(&vol_sched_dir),
        Err(Error::InvalidInput(_))
    ));

    // 5. Symlink SCHEDULE.FIT file.
    let (_d4, vol_sched_file) = make_watch(Some(FENIX_3_HR_XML));
    fs::create_dir_all(vol_sched_file.join("GARMIN/SCHEDULE")).unwrap();
    symlink(
        &outside_file,
        vol_sched_file.join("GARMIN/SCHEDULE/SCHEDULE.FIT"),
    )
    .unwrap();
    assert!(matches!(
        watch_schedule_support(&vol_sched_file),
        Err(Error::InvalidInput(_))
    ));
    assert!(matches!(
        read_watch_schedule(&vol_sched_file),
        Err(Error::InvalidInput(_))
    ));
}

#[test]
fn read_watch_schedule_reads_bytes_and_handles_missing_paths() {
    let dir = tempfile::tempdir().unwrap();
    assert_eq!(
        read_watch_schedule(&dir.path().join("MISSING")).unwrap(),
        None
    );

    let (_d1, vol_no_sched) = make_watch(Some(FENIX_3_HR_XML));
    assert_eq!(read_watch_schedule(&vol_no_sched).unwrap(), None);

    // SCHEDULE folder exists without SCHEDULE.FIT.
    fs::create_dir_all(vol_no_sched.join("GARMIN/SCHEDULE")).unwrap();
    assert_eq!(read_watch_schedule(&vol_no_sched).unwrap(), None);

    // Case-insensitive match returns exact bytes.
    let vol_case = dir.path().join("CASE_VOL");
    fs::create_dir_all(vol_case.join("garmin/Schedule")).unwrap();
    let payload = b"\x0e\x10.FIT-synthetic-schedule";
    fs::write(vol_case.join("garmin/Schedule/schedule.fit"), payload).unwrap();
    assert_eq!(
        read_watch_schedule(&vol_case).unwrap(),
        Some(payload.to_vec())
    );

    // Non-directory SCHEDULE or non-file SCHEDULE.FIT yields Ok(None).
    let (_d2, vol_file_dir) = make_watch(Some(FENIX_3_HR_XML));
    fs::write(vol_file_dir.join("GARMIN/SCHEDULE"), b"not a dir").unwrap();
    assert_eq!(read_watch_schedule(&vol_file_dir).unwrap(), None);

    let (_d3, vol_dir_file) = make_watch(Some(FENIX_3_HR_XML));
    fs::create_dir_all(vol_dir_file.join("GARMIN/SCHEDULE/SCHEDULE.FIT")).unwrap();
    assert_eq!(read_watch_schedule(&vol_dir_file).unwrap(), None);
}

#[test]
fn read_watch_schedule_enforces_maximum_size_cap() {
    assert_eq!(MAX_WATCH_SCHEDULE_BYTES, 16_777_216);
    let (_dir, vol) = make_watch(Some(FENIX_3_HR_XML));
    let path = vol.join("GARMIN/SCHEDULE/SCHEDULE.FIT");
    fs::create_dir_all(path.parent().unwrap()).unwrap();

    // Exact cap succeeds.
    let file = File::create(&path).unwrap();
    file.set_len(MAX_WATCH_SCHEDULE_BYTES).unwrap();
    drop(file);
    let exact = read_watch_schedule(&vol).unwrap().unwrap();
    assert_eq!(exact.len() as u64, MAX_WATCH_SCHEDULE_BYTES);

    // One byte over cap is refused.
    let file = File::create(&path).unwrap();
    file.set_len(MAX_WATCH_SCHEDULE_BYTES + 1).unwrap();
    drop(file);
    assert!(matches!(
        read_watch_schedule(&vol),
        Err(Error::InvalidInput(_))
    ));
}

#[test]
fn permission_errors_map_to_volume_access_denied() {
    // Unreadable parent directory makes symlink_metadata(volume) fail with PermissionDenied.
    let dir_parent = tempfile::tempdir().unwrap();
    let locked_parent = dir_parent.path().join("Volumes");
    fs::create_dir_all(locked_parent.join("GARMIN")).unwrap();
    let _lock_parent = Locked::new(locked_parent.clone());
    assert!(matches!(
        watch_schedule_support(&locked_parent.join("GARMIN")),
        Err(Error::VolumeAccessDenied)
    ));
    assert!(matches!(
        read_watch_schedule(&locked_parent.join("GARMIN")),
        Err(Error::VolumeAccessDenied)
    ));

    let (_d1, vol1) = make_watch(Some(FENIX_3_HR_XML));
    let _lock_xml = Locked::new(vol1.join("GARMIN/GarminDevice.xml"));
    assert!(matches!(
        watch_schedule_support(&vol1),
        Err(Error::VolumeAccessDenied)
    ));

    let (_d2, vol2) = make_watch(Some(FENIX_3_HR_XML));
    fs::create_dir_all(vol2.join("GARMIN/SCHEDULE")).unwrap();
    let sched = vol2.join("GARMIN/SCHEDULE/SCHEDULE.FIT");
    fs::write(&sched, b"bytes").unwrap();
    let _lock_sched = Locked::new(sched);
    assert!(matches!(
        read_watch_schedule(&vol2),
        Err(Error::VolumeAccessDenied)
    ));
}

#[test]
fn schedule_support_and_read_leave_volume_unchanged() {
    let (_dir, vol) = make_watch(Some(FENIX_3_HR_XML));
    fs::create_dir_all(vol.join("GARMIN/SCHEDULE")).unwrap();
    fs::write(vol.join("GARMIN/SCHEDULE/SCHEDULE.FIT"), b"existing-sched").unwrap();
    let before = snapshot(&vol);

    let support = watch_schedule_support(&vol).unwrap();
    assert!(support.supported);
    assert!(support.has_existing_schedule);
    assert_eq!(
        read_watch_schedule(&vol).unwrap(),
        Some(b"existing-sched".to_vec())
    );

    assert_eq!(snapshot(&vol), before);
}
