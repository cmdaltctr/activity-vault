//! End-to-end test of `--mcp` mode (task 10.3): starts the real binary with a temporary
//! `HOME`, completes the MCP handshake over stdio, lists the tools and calls some of them.
//! Every line the server writes to stdout must be a JSON-RPC message.

// Helpers sit in a cfg(test) module so clippy's allow-unwrap-in-tests covers them.
#[cfg(test)]
mod stdio {
    use std::io::{BufRead, BufReader, Write};
    use std::path::PathBuf;
    use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    use serde_json::{Value, json};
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
    fn seed(home: &TempHome) -> (String, String) {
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
             INSERT INTO activities (file_sha256, device_serial, time_created, sport,
               start_time_utc, utc_offset_s, offset_estimated, distance)
               VALUES ('{sha}', 3, 1, 'cycling', 1559376000, 3600, 0, 1000.0);",
            sha = "a".repeat(64)
        ))
        .unwrap();
        drop(open_app(&paths.database(hidden)).unwrap());
        (shared.to_string(), hidden.to_string())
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

    #[test]
    fn mcp_mode_handshakes_lists_every_tool_and_answers_calls() {
        let home = TempHome::new();
        let (shared, hidden) = seed(&home);
        let mut server = Server::start(&home);

        server.handshake();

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
                "get_activity",
                "get_activity_series",
                "get_app_logs",
                "get_sleep_summary",
                "get_totals",
                "get_training_fitness",
                "list_activities",
                "list_profiles",
                "run_sql"
            ]
        );

        let (is_error, text) = server.call(3, "list_profiles", json!({}));
        assert!(!is_error, "{text}");
        let profiles: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(
            profiles,
            json!([{ "id": shared, "name": "Shared", "access": "stats" }])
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

        let (is_error, text) = server.call(8, "get_app_logs", json!({ "limit": 20 }));
        assert!(!is_error, "{text}");
        let logs: Value = serde_json::from_str(&text).unwrap();
        assert!(logs["entries"].is_array());
        assert!(logs.get("logPath").is_none());

        let status = server.close();
        assert!(status.success(), "{status}");
    }
}
