//! End-to-end test of `--mcp` mode (task 10.3, task 4.2): starts the real binary with a
//! temporary `HOME`, completes the MCP handshake over stdio, lists all 27 tools, checks read
//! queries, verifies opt-in workout and route writes take effect without a restart, and confirms
//! privacy-safe audit logs. Every line the server writes to stdout must be a JSON-RPC message.

// Helpers sit in a cfg(test) module so clippy's allow-unwrap-in-tests covers them.
#[cfg(test)]
mod stdio {
    use std::io::{BufRead, BufReader, Write};
    use std::path::PathBuf;
    use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    use serde_json::{Value, json};
    use vault_core::Uuid;
    use vault_core::db::open_app;
    use vault_core::domain::AgentAccess;
    use vault_core::paths::VaultPaths;
    use vault_core::profiles::ProfileStore;

    /// A temporary home folder, removed on drop. Never the real one.
    struct TempHome(PathBuf);

    impl TempHome {
        fn new() -> Self {
            let name = format!(
                "av-mcp-test-{}-{}",
                std::process::id(),
                vault_core::Uuid::new_v4()
            );
            let path = std::env::temp_dir().join(name);
            std::fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for TempHome {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// A shared profile with one 1,000 m ride in 2019, and a hidden one. Returns their IDs.
    fn seed(home: &TempHome) -> (Uuid, String, String) {
        let paths = VaultPaths::new(&home.0);
        let store = ProfileStore::with_zone_source(paths.clone(), || "Europe/London".to_owned());
        let shared = store.create("Shared", "blue").unwrap().id;
        store.set_agent_access(shared, AgentAccess::Stats).unwrap();
        let hidden = store.create("Hidden", "green").unwrap().id;
        let conn = open_app(&paths.database(shared)).unwrap();
        conn.execute_batch(&format!(
            "INSERT INTO devices (serial, product) VALUES (3, 'fenix3_hr');
             INSERT INTO files (sha256, source_name, size, status, seen_at)
               VALUES ('{sha}', 'a.fit', 10, 'imported', 0);
             INSERT INTO activities (file_sha256, session_index, device_serial, time_created, sport,
               start_time_utc, utc_offset_s, offset_estimated, distance)
               VALUES ('{sha}', 0, 3, 1, 'cycling', 1559376000, 3600, 0, 1000.0);",
            sha = "a".repeat(64)
        ))
        .unwrap();
        drop(open_app(&paths.database(hidden)).unwrap());
        (shared, shared.to_string(), hidden.to_string())
    }

    /// The server process and its pipes. The child is killed if a test step hangs.
    struct Server {
        child: Arc<Mutex<Child>>,
        stdin: Option<ChildStdin>,
        stdout: BufReader<ChildStdout>,
    }

    impl Server {
        fn start(home: &TempHome) -> Self {
            let mut child = Command::new(env!("CARGO_BIN_EXE_activity-vault"))
                .arg("--mcp")
                .env("HOME", &home.0)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .unwrap();
            let stdin = child.stdin.take();
            let stdout = BufReader::new(child.stdout.take().unwrap());
            let child = Arc::new(Mutex::new(child));
            let watchdog = Arc::clone(&child);
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(60));
                let _ = watchdog.lock().unwrap().kill();
            });
            Self {
                child,
                stdin,
                stdout,
            }
        }

        fn send(&mut self, message: &Value) {
            let stdin = self.stdin.as_mut().unwrap();
            writeln!(stdin, "{message}").unwrap();
            stdin.flush().unwrap();
        }

        /// Sends a request and returns the response with the same id. Every stdout line must
        /// be JSON.
        fn request(&mut self, id: u64, method: &str, params: Value) -> Value {
            self.send(&json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }));
            loop {
                let mut line = String::new();
                assert!(
                    self.stdout.read_line(&mut line).unwrap() > 0,
                    "server closed stdout"
                );
                let message: Value = serde_json::from_str(&line)
                    .unwrap_or_else(|e| panic!("stdout line is not JSON ({e}): {line}"));
                assert_eq!(message["jsonrpc"], "2.0", "{line}");
                if message["id"] == json!(id) {
                    return message;
                }
            }
        }

        /// Sends `initialize` and `notifications/initialized`, and checks the reply.
        fn handshake(&mut self) {
            let init = self.request(
                1,
                "initialize",
                json!({
                    "protocolVersion": "2025-11-25",
                    "capabilities": {},
                    "clientInfo": { "name": "test-client", "version": "0.0.1" }
                }),
            );
            assert_eq!(init["result"]["serverInfo"]["name"], "activity-vault");
            assert!(init["result"]["capabilities"]["tools"].is_object());
            self.send(&json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }));
        }

        /// Closes stdin, which ends the session, and waits for the server to exit.
        fn close(&mut self) -> std::process::ExitStatus {
            drop(self.stdin.take());
            loop {
                if let Some(status) = self.child.lock().unwrap().try_wait().unwrap() {
                    return status;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
        }

        /// Calls a tool and returns (is_error, text).
        fn call(&mut self, id: u64, tool: &str, arguments: Value) -> (bool, String) {
            let response = self.request(
                id,
                "tools/call",
                json!({ "name": tool, "arguments": arguments }),
            );
            let result = &response["result"];
            let text = result["content"][0]["text"]
                .as_str()
                .unwrap_or_default()
                .to_owned();
            (result["isError"] == json!(true), text)
        }
    }

    fn assert_tool_inventory(server: &mut Server) {
        let listed = server.request(2, "tools/list", json!({}));
        let mut names: Vec<&str> = listed["result"]["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["name"].as_str().unwrap())
            .collect();
        names.sort_unstable();
        assert_eq!(
            names,
            [
                "delete_route",
                "delete_workout",
                "get_activity",
                "get_activity_series",
                "get_app_logs",
                "get_fitness_library",
                "get_heart_rate_summary",
                "get_hydration_summary",
                "get_monthly_distance",
                "get_personal_records",
                "get_route",
                "get_sleep_summary",
                "get_steps_summary",
                "get_totals",
                "get_training_calendar",
                "get_training_fitness",
                "list_abnormal_hr_events",
                "list_activities",
                "list_profiles",
                "list_routes",
                "plan_route",
                "run_sql",
                "save_route",
                "save_workout",
                "schedule_workout",
                "search_places",
                "unschedule_workout",
            ]
        );
    }

    /// A single-session activity is one leg of its own file, with no multisport kind.
    fn assert_single_leg_detail(server: &mut Server, shared: &str) {
        let (is_error, text) = server.call(
            40,
            "get_activity",
            json!({ "profile_id": shared, "activity_id": 1 }),
        );
        assert!(!is_error, "{text}");
        let detail: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(detail["multisport"], Value::Null);
        assert_eq!(
            detail["legs"],
            json!([{ "id": 1, "sessionIndex": 0, "sport": "cycling" }])
        );
    }

    fn assert_read_tools(server: &mut Server, shared: &str, hidden: &str) {
        let (is_error, text) = server.call(3, "list_profiles", json!({}));
        assert!(!is_error, "{text}");
        let profiles: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(
            profiles,
            json!([{
                "id": shared,
                "name": "Shared",
                "access": "stats",
                "canWriteWorkouts": false,
                "canWriteRoutes": false
            }])
        );

        let (is_error, text) = server.call(
            4,
            "get_totals",
            json!({ "profile_id": shared, "year": 2019 }),
        );
        assert!(!is_error, "{text}");
        let totals: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(totals[0]["sport"], "cycling");
        assert_eq!(totals[0]["count"], 1);
        assert_eq!(totals[0]["distance"], 1000.0);

        let (is_error, text) = server.call(
            5,
            "run_sql",
            json!({ "profile_id": shared, "sql": "DELETE FROM activities" }),
        );
        assert!(is_error);
        assert!(text.contains("read-only"), "{text}");

        let (is_error, text) = server.call(
            6,
            "get_totals",
            json!({ "profile_id": hidden, "year": 2019 }),
        );
        assert!(is_error);
        assert_eq!(text, "profile not available");

        let (is_error, text) = server.call(
            7,
            "run_sql",
            json!({ "profile_id": shared, "sql": "SELECT count(id) AS n FROM activities" }),
        );
        assert!(!is_error, "{text}");
        assert_eq!(
            serde_json::from_str::<Value>(&text).unwrap()["rows"],
            json!([[1]])
        );

        let (is_error, text) = server.call(
            8,
            "get_monthly_distance",
            json!({ "profile_id": shared, "year": 2019 }),
        );
        assert!(!is_error, "{text}");
        let monthly: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(monthly[0]["sport"], "cycling");

        let (is_error, text) = server.call(
            9,
            "get_fitness_library",
            json!({ "profile_id": shared, "include": ["gear", "imported_workouts"] }),
        );
        assert!(!is_error, "{text}");
        let library: Value = serde_json::from_str(&text).unwrap();
        assert!(library["gear"].is_array());
        assert!(library["importedWorkouts"].is_array());
        assert!(library.get("trainingPlans").is_none());

        let (is_error, text) =
            server.call(10, "get_training_calendar", json!({ "profile_id": shared }));
        assert!(!is_error, "{text}");
        let cal: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(cal["templates"], json!([]));
        assert_eq!(cal["entries"], json!([]));
        assert!(cal.get("activities").is_none());
    }

    fn sample_workout(profile_id: &str) -> Value {
        json!({
            "profile_id": profile_id,
            "name": "Tempo Run",
            "sport": "running",
            "notes": "Private coach note",
            "blocks": [
                {
                    "kind": "step",
                    "stepType": "warmup",
                    "duration": { "kind": "time", "seconds": 600 },
                    "target": { "kind": "open" }
                },
                {
                    "kind": "step",
                    "stepType": "active",
                    "duration": { "kind": "distance", "metres": 5000 },
                    "target": { "kind": "heart_rate_zone", "zone": 3 }
                }
            ]
        })
    }

    fn assert_workout_write_flow(
        server: &mut Server,
        home: &TempHome,
        shared_id: Uuid,
        shared: &str,
    ) {
        let (is_error, text) = server.call(11, "save_workout", sample_workout(shared));
        assert!(is_error);
        assert!(
            text.contains("Workout and calendar writes are turned off"),
            "{text}"
        );

        // Enable workout writes on disk while the same --mcp server process keeps running.
        let store = ProfileStore::new(VaultPaths::new(&home.0));
        store.set_agent_write_workouts(shared_id, true).unwrap();

        let (is_error, text) = server.call(12, "list_profiles", json!({}));
        assert!(!is_error, "{text}");
        let profiles: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(profiles[0]["canWriteWorkouts"], json!(true));

        let (is_error, text) = server.call(13, "save_workout", sample_workout(shared));
        assert!(!is_error, "{text}");
        let saved: Value = serde_json::from_str(&text).unwrap();
        let template_id = saved["id"].as_str().unwrap().to_owned();
        assert_eq!(saved["name"], "Tempo Run");

        let (is_error, text) = server.call(
            14,
            "schedule_workout",
            json!({
                "profile_id": shared,
                "template_id": template_id,
                "dates": ["2026-07-01", "2026-07-03"]
            }),
        );
        assert!(!is_error, "{text}");
        let scheduled: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(scheduled.as_array().unwrap().len(), 2);
        let first_entry_id = scheduled[0]["id"].as_str().unwrap().to_owned();

        let (is_error, text) = server.call(
            15,
            "get_training_calendar",
            json!({ "profile_id": shared, "from": "2026-07-01", "to": "2026-07-31" }),
        );
        assert!(!is_error, "{text}");
        let cal: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(cal["templates"].as_array().unwrap().len(), 1);
        assert_eq!(cal["entries"].as_array().unwrap().len(), 2);

        let (is_error, text) = server.call(
            16,
            "unschedule_workout",
            json!({ "profile_id": shared, "entry_id": first_entry_id }),
        );
        assert!(!is_error, "{text}");
        let unscheduled: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(unscheduled["removedEntryCount"], 1);

        let (is_error, text) = server.call(
            17,
            "delete_workout",
            json!({ "profile_id": shared, "template_id": template_id }),
        );
        assert!(!is_error, "{text}");
        let deleted: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(deleted["deletedTemplateId"], template_id);
        assert_eq!(deleted["removedEntryCount"], 1);
    }

    fn two_points() -> Value {
        json!([{ "lat": 51.5, "lon": -0.16 }, { "lat": 51.501, "lon": -0.16 }])
    }

    #[test]
    fn route_writes_take_effect_without_restarting_the_server() {
        let home = TempHome::new();
        let (shared_id, shared, _) = seed(&home);
        let store = ProfileStore::new(VaultPaths::new(&home.0));
        store
            .set_agent_access(shared_id, AgentAccess::StatsRoutes)
            .unwrap();
        let mut server = Server::start(&home);
        server.handshake();

        let new_route = json!({
            "profile_id": shared, "name": "Lake Loop", "sport": "walking",
            "notes": "Near the lake", "points": two_points()
        });
        let (is_error, text) = server.call(2, "save_route", new_route.clone());
        assert!(is_error);
        assert!(
            text.contains("Route planning and writes are turned off"),
            "{text}"
        );

        // Turn route writes on disk while the same --mcp process keeps running.
        store.set_agent_write_routes(shared_id, true).unwrap();
        let (is_error, text) = server.call(3, "save_route", new_route);
        assert!(!is_error, "{text}");
        let saved: Value = serde_json::from_str(&text).unwrap();
        let route_id = saved["id"].as_str().unwrap().to_owned();

        let (is_error, text) = server.call(4, "list_routes", json!({ "profile_id": shared }));
        assert!(!is_error, "{text}");
        let listed: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(listed.as_array().unwrap().len(), 1);
        assert_eq!(listed[0]["id"], route_id);
        assert_eq!(listed[0]["name"], "Lake Loop");

        let (is_error, text) = server.call(
            5,
            "get_route",
            json!({ "profile_id": shared, "route_id": route_id }),
        );
        assert!(!is_error, "{text}");
        let route: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(route["id"], route_id);
        assert_eq!(route["name"], "Lake Loop");

        // A workout's default route is a workout write; new entries copy it (ADR-025).
        store.set_agent_write_workouts(shared_id, true).unwrap();
        let mut workout = sample_workout(&shared);
        workout["route_id"] = json!(route_id);
        let (is_error, text) = server.call(20, "save_workout", workout);
        assert!(!is_error, "{text}");
        let template: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(template["routeId"], route_id);
        let (is_error, text) = server.call(
            21,
            "schedule_workout",
            json!({ "profile_id": shared, "template_id": template["id"], "date": "2026-07-01" }),
        );
        assert!(!is_error, "{text}");
        let scheduled: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(scheduled[0]["routeId"], route_id);

        let (is_error, text) = server.call(
            6,
            "delete_route",
            json!({ "profile_id": shared, "route_id": route_id }),
        );
        assert!(!is_error, "{text}");
        let deleted: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(deleted["unlinkedEntryCount"], 1);
        let (is_error, text) = server.call(7, "list_routes", json!({ "profile_id": shared }));
        assert!(!is_error, "{text}");
        let listed: Value = serde_json::from_str(&text).unwrap();
        assert!(listed.as_array().unwrap().is_empty(), "{text}");
        let (is_error, text) =
            server.call(22, "get_training_calendar", json!({ "profile_id": shared }));
        assert!(!is_error, "{text}");
        assert!(!text.contains("routeId"), "{text}");

        let status = server.close();
        assert!(status.success(), "{status}");
    }

    fn assert_mcp_audit_logs(server: &mut Server, shared: &str) {
        let (is_error, text) =
            server.call(18, "get_app_logs", json!({ "target": "mcp", "limit": 20 }));
        assert!(!is_error, "{text}");
        let logs: Value = serde_json::from_str(&text).unwrap();
        let entries = logs["entries"].as_array().unwrap();
        assert!(logs.get("logPath").is_none());
        assert_eq!(
            entries.len(),
            4,
            "expected 4 mcp write audit entries: {text}"
        );
        for forbidden in [shared, "Tempo Run", "Private coach note", "2026-07-01"] {
            assert!(
                !text.contains(forbidden),
                "audit log leaked {forbidden}: {text}"
            );
        }
    }

    #[test]
    fn mcp_mode_handshakes_lists_every_tool_and_answers_calls() {
        let home = TempHome::new();
        let (shared_id, shared, hidden) = seed(&home);
        let mut server = Server::start(&home);

        server.handshake();
        assert_tool_inventory(&mut server);
        assert_read_tools(&mut server, &shared, &hidden);
        assert_single_leg_detail(&mut server, &shared);
        assert_workout_write_flow(&mut server, &home, shared_id, &shared);
        assert_mcp_audit_logs(&mut server, &shared);

        let status = server.close();
        assert!(status.success(), "{status}");
    }
}
