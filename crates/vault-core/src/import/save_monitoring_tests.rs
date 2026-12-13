use std::collections::HashMap;

use super::*;
use crate::archive::{archive_path, sha256_hex};
use crate::domain::{
    ActivityEffort, HrZone, HrZoneSource, HrZones, MonitoringDayInput, MonitoringHrSample,
    MonitoringStepBucket, ParsedMonitoring,
};
use crate::import::rebuild::{
    RebuildCounts, begin_rebuild, commit_rebuild, insert_rebuilt, insert_rebuilt_monitoring,
};
use crate::import::save::{SaveOutcome, SourceFile, save_activity};
use crate::import::test_support::{outdoor_run, test_profile};
use crate::paths::VaultPaths;
use crate::profiles::ProfileStore;
use crate::queries::get_activity;

fn sample_monitoring(
    date: &str,
    steps: Option<u32>,
    resting_hr: Option<u8>,
    max_hr: Option<u8>,
) -> ParsedMonitoring {
    ParsedMonitoring {
        device_serial: 42,
        device_product: Some("fenix5s".into()),
        days: vec![MonitoringDayInput {
            local_date: date.into(),
            steps,
            distance_m: steps.map(|s| f64::from(s) * 0.75),
            resting_hr,
            min_hr: resting_hr.map(|r| r.saturating_sub(2)),
            max_hr,
        }],
        hr_samples: vec![
            MonitoringHrSample {
                local_date: date.into(),
                minute_of_day: 480,
                heart_rate: 62,
            },
            MonitoringHrSample {
                local_date: date.into(),
                minute_of_day: 720,
                heart_rate: 88,
            },
        ],
        step_buckets: vec![
            MonitoringStepBucket {
                local_date: date.into(),
                hour_of_day: 8,
                steps: 1_200,
            },
            MonitoringStepBucket {
                local_date: date.into(),
                hour_of_day: 12,
                steps: 2_300,
            },
        ],
    }
}

#[test]
fn save_monitoring_archives_merges_and_deduplicates_files() {
    let mut profile = test_profile();
    let bytes_a = b"monitoring-file-a";
    let sha_a = sha256_hex(bytes_a);
    let source_a = SourceFile {
        sha256: &sha_a,
        source_name: "MON_A.FIT",
        bytes: bytes_a,
    };
    let parsed_a = sample_monitoring("2026-12-01", Some(5_000), Some(54), Some(130));
    let out_a = save_monitoring(
        &mut profile.conn,
        &profile.archive_dir,
        &source_a,
        &parsed_a,
    )
    .unwrap();
    assert_eq!(out_a, SaveOutcome::Imported);
    assert!(
        archive_path(&profile.archive_dir, &sha_a)
            .unwrap()
            .is_file()
    );

    // Exact same file again is skipped.
    let dup = save_monitoring(
        &mut profile.conn,
        &profile.archive_dir,
        &source_a,
        &parsed_a,
    )
    .unwrap();
    assert_eq!(dup, SaveOutcome::DuplicateFile);

    // Second file for the same day merges MAX steps/distance/max_hr and MIN resting_hr/min_hr.
    let bytes_b = b"monitoring-file-b";
    let sha_b = sha256_hex(bytes_b);
    let source_b = SourceFile {
        sha256: &sha_b,
        source_name: "MON_B.FIT",
        bytes: bytes_b,
    };
    let mut parsed_b = sample_monitoring("2026-12-01", Some(8_500), Some(50), Some(120));
    parsed_b.step_buckets[0].steps = 900; // Lower than 1200 -> keep 1200.
    parsed_b.step_buckets[1].steps = 3_100; // Higher than 2300 -> take 3100.
    let out_b = save_monitoring(
        &mut profile.conn,
        &profile.archive_dir,
        &source_b,
        &parsed_b,
    )
    .unwrap();
    assert_eq!(out_b, SaveOutcome::Imported);

    let (steps, resting, max_hr): (u32, u8, u8) = profile
        .conn
        .query_row(
            "SELECT steps, resting_hr, max_hr FROM monitoring_days WHERE local_date = '2026-12-01'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap();
    assert_eq!((steps, resting, max_hr), (8_500, 50, 130));

    let (h8, h12): (u32, u32) = (
        profile
            .conn
            .query_row(
                "SELECT steps FROM monitoring_step_buckets WHERE local_date = '2026-12-01' AND hour_of_day = 8",
                [],
                |r| r.get(0),
            )
            .unwrap(),
        profile
            .conn
            .query_row(
                "SELECT steps FROM monitoring_step_buckets WHERE local_date = '2026-12-01' AND hour_of_day = 12",
                [],
                |r| r.get(0),
            )
            .unwrap(),
    );
    assert_eq!((h8, h12), (1_200, 3_100));
}

#[test]
fn save_monitoring_refuses_invalid_fields_without_writing_archive() {
    let mut profile = test_profile();
    let bytes = b"bad-monitoring";
    let sha = sha256_hex(bytes);
    let source = SourceFile {
        sha256: &sha,
        source_name: "BAD.FIT",
        bytes,
    };
    let mut bad_date = sample_monitoring("2026-02-30", Some(100), Some(55), Some(100));
    assert_eq!(
        save_monitoring(&mut profile.conn, &profile.archive_dir, &source, &bad_date)
            .unwrap_err()
            .kind(),
        "invalid_input"
    );
    bad_date = sample_monitoring("2026-12-01", Some(100), Some(10), Some(100));
    assert_eq!(
        save_monitoring(&mut profile.conn, &profile.archive_dir, &source, &bad_date)
            .unwrap_err()
            .kind(),
        "invalid_input"
    );
    assert!(!archive_path(&profile.archive_dir, &sha).unwrap().exists());
}

fn rich_outdoor_run() -> crate::domain::ParsedActivity {
    let mut run = outdoor_run(7, 1_700_000_000);
    run.hr_zones = Some(HrZones {
        source: HrZoneSource::Fit,
        max_heart_rate: Some(190),
        zones: vec![HrZone {
            zone: 2,
            min_bpm: 114,
            max_bpm: Some(133),
            seconds: 420.0,
        }],
    });
    run.best_efforts = vec![ActivityEffort {
        sport_group: "running".into(),
        category: "1k".into(),
        duration_s: Some(240.0),
        distance_m: Some(1_000.0),
        value: 240.0,
    }];
    run
}

#[test]
fn monitoring_and_rich_activity_metrics_survive_database_rebuild() {
    let dir = tempfile::tempdir().unwrap();
    let paths = VaultPaths::new(dir.path());
    let store = ProfileStore::new(paths.clone());
    let profile = store.create("Runner", "blue").unwrap();
    let archive_dir = paths.archive_dir(profile.id);
    let mut live = crate::db::open_app(&paths.database(profile.id)).unwrap();

    let act_bytes = b"rich-run-fit";
    let act_sha = sha256_hex(act_bytes);
    let run = rich_outdoor_run();
    save_activity(
        &mut live,
        &archive_dir,
        &SourceFile {
            sha256: &act_sha,
            source_name: "RUN.FIT",
            bytes: act_bytes,
        },
        std::slice::from_ref(&run),
    )
    .unwrap();

    let mon_bytes = b"wellness-day-fit";
    let mon_sha = sha256_hex(mon_bytes);
    let mon = sample_monitoring("2026-12-02", Some(10_400), Some(49), Some(155));
    save_monitoring(
        &mut live,
        &archive_dir,
        &SourceFile {
            sha256: &mon_sha,
            source_name: "MON.FIT",
            bytes: mon_bytes,
        },
        &mon,
    )
    .unwrap();
    drop(live);

    let mut session = begin_rebuild(&paths, profile.id).unwrap();
    let by_sha: HashMap<String, bool> = [(act_sha, true), (mon_sha, false)].into_iter().collect();
    for sha in session.hashes().to_vec() {
        if by_sha[&sha] {
            insert_rebuilt(&mut session, &sha, std::slice::from_ref(&run)).unwrap();
        } else {
            insert_rebuilt_monitoring(&mut session, &sha, &mon).unwrap();
        }
    }
    let counts = commit_rebuild(session).unwrap();
    assert_eq!(
        counts,
        RebuildCounts {
            files_read: 2,
            activity_files_stored: 1,
            activities_stored: 1,
            monitoring_stored: 1,
            ..RebuildCounts::default()
        }
    );

    let rebuilt = crate::db::open_app(&paths.database(profile.id)).unwrap();
    let act_id: i64 = rebuilt
        .query_row("SELECT id FROM activities", [], |r| r.get(0))
        .unwrap();
    let detail = get_activity(&rebuilt, act_id).unwrap();
    assert_eq!(detail.steps, Some(1650));
    assert_eq!(detail.hr_zones, run.hr_zones);
    let effort_val: f64 = rebuilt
        .query_row(
            "SELECT value FROM activity_efforts WHERE activity_id = ?1 AND category = '1k'",
            [act_id],
            |r| r.get(0),
        )
        .unwrap();
    assert!((effort_val - 240.0).abs() < 1e-6);

    let (steps, resting, max_hr): (u32, u8, u8) = rebuilt
        .query_row(
            "SELECT steps, resting_hr, max_hr FROM monitoring_days WHERE local_date = '2026-12-02'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap();
    assert_eq!((steps, resting, max_hr), (10_400, 49, 155));
}

#[test]
fn overlapping_heart_rate_samples_merge_the_same_in_either_import_order() {
    let mut a = sample_monitoring("2026-12-01", None, None, None);
    a.hr_samples[0].heart_rate = 70; // 08:00
    a.hr_samples[1].heart_rate = 88; // 12:00
    let mut b = sample_monitoring("2026-12-01", None, None, None);
    b.hr_samples[0].heart_rate = 65; // lower than A at 08:00
    b.hr_samples[1].heart_rate = 95; // higher than A at 12:00
    let files: [(&[u8], &ParsedMonitoring); 2] = [(b"hr-file-a", &a), (b"hr-file-b", &b)];

    let samples = |order: [usize; 2]| {
        let mut profile = test_profile();
        for i in order {
            let (bytes, parsed) = files[i];
            let sha = sha256_hex(bytes);
            let source = SourceFile {
                sha256: &sha,
                source_name: "MON.FIT",
                bytes,
            };
            save_monitoring(&mut profile.conn, &profile.archive_dir, &source, parsed).unwrap();
        }
        let mut stmt = profile
            .conn
            .prepare(
                "SELECT local_date, minute_of_day, heart_rate FROM monitoring_hr_samples \
                 ORDER BY local_date, minute_of_day",
            )
            .unwrap();
        stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .unwrap()
            .collect::<rusqlite::Result<Vec<(String, u16, u8)>>>()
            .unwrap()
    };

    let a_then_b = samples([0, 1]);
    assert_eq!(a_then_b, samples([1, 0]));
    // The higher sample of each minute is kept, like the daily maximum.
    assert_eq!(
        a_then_b,
        [
            ("2026-12-01".to_owned(), 480, 70),
            ("2026-12-01".to_owned(), 720, 95)
        ]
    );
}
