//! Serde types for the Siaga contracts.
//!
//! One type per schema in `contracts/schemas/`, with the same field names. Objects reject unknown
//! fields, nullable fields are `Option` and always serialised (as `null`), and optional request
//! fields are skipped when absent. `tests/fixtures.rs` round-trips every fixture in
//! `contracts/fixtures/` through these types, so a schema change without a matching change here
//! fails `cargo test -p siaga-contract`.

pub mod api;
pub mod common;
pub mod data;
pub mod shared;
pub mod sse;

pub use api::*;
pub use common::*;
pub use data::*;
pub use shared::*;
pub use sse::*;
