//! The test harness for the IPC tests: the real command list on Tauri's mock runtime, with
//! state in a temporary folder, plus synthetic data. Shared by `ipc_tests.rs` and
//! `ipc_import_tests.rs`.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};

use serde_json::{Value, json};
use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponseBody};
use tauri::test::{
    INVOKE_KEY, MockRuntime, get_ipc_response, mock_builder, mock_context, noop_assets,
};
use tauri::webview::InvokeRequest;
use tauri::{App, WebviewWindow, WebviewWindowBuilder};
use vault_core::Uuid;
use vault_core::archive::sha256_hex;
use vault_core::db::open_app;
use vault_core::domain::{Lap, ParsedActivity, Streams};
use vault_core::import::save::{SaveOutcome, SourceFile, save_activity};
use vault_core::paths::VaultPaths;
use vault_core::profiles::ProfileStore;

use crate::app::with_commands;
use crate::state::{AppState, SharedState};

/// A synthetic watch unit ID, above `i32::MAX` so the full `u32` range is used.
pub const UNIT: u32 = 3_900_000_001;
/// 2026-03-15 08:00 UTC, the start of the synthetic activity.
pub const START: i64 = 1_773_561_600;

/// The bytes [`Harness::insert_activity`] archives.
pub const ARCHIVED: &[u8] = b"synthetic FIT bytes for the IPC tests";

pub const NO_OPEN_PROFILE: &str = "Open a profile first.";
pub const BAD_ID: &str = "This profile ID is not valid.";

/// A temporary home folder, removed when the test ends (also when it fails).
pub struct TempHome(pub PathBuf);

impl TempHome {
    fn new() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "activity-vault-ipc-test-{}-{n}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
}

impl Drop for TempHome {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// Where [`fake_bin`] puts a deleted profile folder: `<data>/test-bin/<uuid>`.
pub fn binned(folder: &Path) -> PathBuf {
    let data = folder.parent().and_then(Path::parent).unwrap();
    data.join("test-bin").join(folder.file_name().unwrap())
}

/// Stands in for the macOS Bin, so the tests never touch the real one.
fn fake_bin(folder: &Path) -> vault_core::Result<()> {
    let target = binned(folder);
    fs::create_dir_all(target.parent().unwrap())?;
    fs::rename(folder, target)?;
    Ok(())
}

/// The real command list on the mock runtime, with state in a temporary folder.
pub struct Harness {
    webview: WebviewWindow<MockRuntime>,
    _app: App<MockRuntime>,
    pub paths: VaultPaths,
    /// The managed state, for tests that set up what no command can (a queued update).
    pub state: SharedState,
    // Last, so the folder goes after the app has closed its database connection.
    _home: TempHome,
}

impl Harness {
    pub fn new() -> Self {
        Self::with_setup(|_, _| {})
    }

    /// A harness whose state `setup` changes first (for example a fake import dialog). It
    /// gets the temporary home folder. Watches mount in `<home>/Volumes`.
    pub fn with_setup(setup: impl FnOnce(&mut AppState, &Path)) -> Self {
        let home = TempHome::new();
        let paths = VaultPaths::new(&home.0);
        let store = ProfileStore::with_zone_source(paths.clone(), || "UTC".into());
        let mut state = AppState::with_store(paths.clone(), store);
        state.bin = fake_bin;
        state.volumes_root = home.0.join("Volumes");
        setup(&mut state, &home.0);
        let state = Arc::new(state);
        let app = with_commands(mock_builder())
            .manage(Arc::clone(&state))
            .build(mock_context(noop_assets()))
            .unwrap();
        let webview = WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        Self {
            webview,
            _app: app,
            paths,
            state,
            _home: home,
        }
    }

    /// Invokes `cmd` with a JSON body, as `invoke(cmd, args)` does in the webview.
    pub fn call(&self, cmd: &str, args: Value) -> Result<Value, Value> {
        self.call_body(cmd, args)
            .map(|body| body.deserialize().unwrap())
    }

    /// Invokes a command that answers with raw bytes (`ipc::Response`).
    pub fn bytes(&self, cmd: &str, args: Value) -> Vec<u8> {
        match self.call_body(cmd, args) {
            Ok(InvokeResponseBody::Raw(bytes)) => bytes,
            Ok(InvokeResponseBody::Json(json)) => panic!("{cmd} sent JSON, not bytes: {json}"),
            Err(error) => panic!("{cmd} failed: {error}"),
        }
    }

    fn call_body(&self, cmd: &str, args: Value) -> Result<InvokeResponseBody, Value> {
        let request = InvokeRequest {
            cmd: cmd.into(),
            callback: CallbackFn(0),
            error: CallbackFn(1),
            url: "tauri://localhost".parse().unwrap(),
            body: InvokeBody::Json(args),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.to_owned(),
        };
        get_ipc_response(&self.webview, request)
    }

    pub fn ok(&self, cmd: &str, args: Value) -> Value {
        self.call(cmd, args)
            .unwrap_or_else(|error| panic!("{cmd} failed: {error}"))
    }

    pub fn err(&self, cmd: &str, args: Value) -> Value {
        match self.call(cmd, args) {
            Ok(value) => panic!("{cmd} succeeded with {value}, expected an error"),
            Err(error) => error,
        }
    }

    /// Creates a profile and returns its ID as the UI holds it (text).
    pub fn create(&self, name: &str) -> String {
        let profile = self.ok("create_profile", json!({ "name": name, "colour": "blue" }));
        profile["id"].as_str().unwrap().to_owned()
    }

    /// Stores [`sample_activity`] in a profile that is not open, as an import would.
    pub fn insert_activity(&self, profile: &str) {
        self.insert_legs(profile, &[sample_activity()]);
    }

    /// Stores the legs of one synthetic file in a profile that is not open, as an import
    /// would.
    pub fn insert_legs(&self, profile: &str, legs: &[ParsedActivity]) {
        let id = Uuid::parse_str(profile).unwrap();
        let mut conn = open_app(&self.paths.database(id)).unwrap();
        let bytes = ARCHIVED;
        let sha = sha256_hex(bytes);
        let source = SourceFile {
            sha256: &sha,
            source_name: "synthetic.fit",
            bytes,
        };
        let archive = self.paths.archive_dir(id);
        let outcome = save_activity(&mut conn, &archive, &source, legs).unwrap();
        assert_eq!(outcome, SaveOutcome::Imported);
    }
}

/// A 3-sample run of 5 km with one lap. Every value is synthetic.
pub fn sample_activity() -> ParsedActivity {
    let lap = Lap {
        start_time_utc: START,
        elapsed_time: Some(1500.0),
        moving_time: Some(1480.0),
        timer_time: Some(1490.0),
        distance: Some(5000.0),
        avg_speed: Some(3.4),
        max_speed: Some(4.0),
        avg_gap: None,
        avg_heart_rate: Some(150),
        max_heart_rate: Some(170),
        ascent: Some(20.0),
        descent: Some(18.0),
        calories: Some(300),
        avg_power: None,
        avg_cadence: Some(172),
    };
    let some = |values: [f64; 3]| values.map(Some).to_vec();
    let streams = Streams {
        time: vec![0.0, 1.0, 2.0],
        distance: some([0.0, 2500.0, 5000.0]),
        lat: some([1.0, 1.001, 1.002]),
        lon: some([2.0, 2.001, 2.002]),
        altitude: some([10.0, 15.0, 12.0]),
        heart_rate: some([140.0, 150.0, 160.0]),
        speed: some([3.0, 3.4, 3.8]),
        cadence: some([80.0, 82.0, 84.0]),
        temperature: some([20.0, 20.0, 21.0]),
    };
    ParsedActivity {
        device_serial: UNIT,
        device_product: Some("test_watch".into()),
        time_created: START,
        session_index: 0,
        multisport: None,
        sport: "running".into(),
        sub_sport: None,
        start_time_utc: START,
        utc_offset_s: 0,
        offset_estimated: false,
        distance: Some(5000.0),
        elapsed_time: Some(1500.0),
        moving_time: Some(1480.0),
        timer_time: Some(1490.0),
        ascent: Some(20.0),
        descent: Some(18.0),
        min_altitude: Some(10.0),
        max_altitude: Some(15.0),
        avg_heart_rate: Some(150),
        max_heart_rate: Some(170),
        calories: Some(300),
        avg_speed: Some(3.4),
        max_speed: Some(4.0),
        avg_cadence: Some(172),
        max_cadence: Some(184),
        steps: Some(4300),
        avg_power: None,
        max_power: None,
        aerobic_training_effect: None,
        anaerobic_training_effect: None,
        hr_zones: None,
        best_efforts: Vec::new(),
        pool_length: None,
        num_lengths: None,
        laps: vec![lap],
        streams,
    }
}

pub fn assert_error(error: &Value, kind: &str, message: &str) {
    assert_eq!(error, &json!({ "kind": kind, "message": message }));
}
