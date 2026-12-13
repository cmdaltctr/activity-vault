//! A tiny local HTTP server for tests of the place search and routing clients. It answers
//! a fixed list of responses, one per connection, and records every request. No test
//! sends a request to a real service.

use std::io::{ErrorKind, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::thread;

/// A running fake server.
pub struct FakeServer {
    /// `http://127.0.0.1:<port>`.
    pub base: String,
    requests: Arc<Mutex<Vec<String>>>,
}

impl FakeServer {
    /// Serves `responses` (`status line`, `body`) in order, one per connection.
    pub fn start(responses: Vec<(&str, String)>) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let requests = Arc::new(Mutex::new(Vec::new()));
        let seen = Arc::clone(&requests);
        let responses: Vec<(String, String)> = responses
            .into_iter()
            .map(|(status, body)| (status.to_owned(), body))
            .collect();
        thread::spawn(move || {
            for (status, body) in responses {
                let Ok((mut stream, _)) = listener.accept() else {
                    return;
                };
                seen.lock().unwrap().push(read_request(&mut stream));
                let reply = format!(
                    "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(reply.as_bytes());
            }
        });
        Self { base, requests }
    }

    /// Every request received so far: request line, headers and body.
    pub fn requests(&self) -> Vec<String> {
        self.requests.lock().unwrap().clone()
    }
}

/// Reads one request: the head up to the blank line, then `Content-Length` body bytes.
fn read_request(stream: &mut TcpStream) -> String {
    let mut data = Vec::new();
    let mut buf = [0_u8; 4096];
    while let Ok(n) = stream.read(&mut buf) {
        if n == 0 {
            break;
        }
        data.extend_from_slice(&buf[..n]);
        let text = String::from_utf8_lossy(&data);
        if let Some(head_end) = text.find("\r\n\r\n") {
            let length = text[..head_end]
                .lines()
                .find_map(|line| {
                    let (name, value) = line.split_once(':')?;
                    name.eq_ignore_ascii_case("content-length")
                        .then(|| value.trim().parse::<usize>().ok())?
                })
                .unwrap_or(0);
            if data.len() >= head_end + 4 + length {
                break;
            }
        }
    }
    String::from_utf8_lossy(&data).into_owned()
}

/// A listener that never answers. With [`assert_no_connection`] it proves that a call
/// sent no request at all.
pub fn silent_listener() -> (TcpListener, String) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    (listener, base)
}

/// Panics when any client connected to `listener`.
pub fn assert_no_connection(listener: &TcpListener) {
    listener.set_nonblocking(true).unwrap();
    match listener.accept() {
        Err(err) if err.kind() == ErrorKind::WouldBlock => {}
        Ok(_) => panic!("a request was sent"),
        Err(err) => panic!("accept failed: {err}"),
    }
}

/// Encodes `(lat, lon)` pairs as a Valhalla `polyline6` string.
pub fn encode_polyline6(points: &[(f64, f64)]) -> String {
    let mut out = String::new();
    let (mut prev_lat, mut prev_lon) = (0_i64, 0_i64);
    for &(lat, lon) in points {
        let (lat, lon) = (to_e6(lat), to_e6(lon));
        for delta in [lat - prev_lat, lon - prev_lon] {
            let mut value = if delta < 0 { !(delta << 1) } else { delta << 1 };
            while value >= 0x20 {
                out.push(char::from(
                    u8::try_from((0x20 | (value & 0x1f)) + 63).unwrap(),
                ));
                value >>= 5;
            }
            out.push(char::from(u8::try_from(value + 63).unwrap()));
        }
        (prev_lat, prev_lon) = (lat, lon);
    }
    out
}

#[allow(clippy::cast_possible_truncation)] // Test coordinates are small, finite degrees.
fn to_e6(degrees: f64) -> i64 {
    (degrees * 1e6).round() as i64
}

/// A synthetic one-leg Valhalla `/route` reply through `points` (in a public park) with
/// `elevation` samples every 30 m.
pub fn valhalla_reply(points: &[(f64, f64)], elevation: &[Option<f64>]) -> String {
    serde_json::json!({
        "trip": {
            "legs": [{
                "shape": encode_polyline6(points),
                "elevation": elevation,
                "elevation_interval": 30.0,
                "summary": { "length": 0.3, "time": 240.0 }
            }],
            "status": 0
        }
    })
    .to_string()
}

/// Four points about 100 m apart along a synthetic park path.
pub const PARK_PATH: [(f64, f64); 4] = [
    (51.5070, -0.1660),
    (51.5079, -0.1660),
    (51.5088, -0.1660),
    (51.5097, -0.1660),
];
