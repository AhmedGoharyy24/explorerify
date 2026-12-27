//! Local databases: a rebuildable file index, and the user's own collections.
pub mod index;
pub mod insights;
pub mod query;
pub mod user;
pub type Res<T> = Result<T, String>;
pub(crate) fn text(e: impl std::fmt::Display) -> String { e.to_string() }
pub(crate) fn now() -> i64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0) }
