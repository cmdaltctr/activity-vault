//! Import pipeline in Rust: source scanning (task 5.1), saving parsed activities (task 5.4)
//! the UI-driven import session (task 5.5) and the staged rebuild from the archive (task 5.7).

pub mod garmin_json;
pub mod json_names;
pub mod rebuild;
mod rebuild_files;
pub mod save;
pub mod save_json;
mod save_monitoring;
pub mod scan;
pub mod session;

#[cfg(test)]
pub(crate) mod test_support;
