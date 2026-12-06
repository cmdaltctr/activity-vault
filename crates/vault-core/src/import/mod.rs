//! Import pipeline in Rust: source scanning (task 5.1), saving parsed activities (task 5.4)
//! and the staged rebuild from the archive (task 5.7).

pub mod rebuild;
pub mod save;
pub mod scan;

#[cfg(test)]
pub(crate) mod test_support;
