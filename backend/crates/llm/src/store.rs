//! Where answers are kept besides the process's memory.
//!
//! By default the extractor caches answers in memory, by the hash of what was asked, and the cache is empty again
//! after a restart (a free instance that sleeps would ask the provider for the same answers every
//! time it wakes, out of 50 requests a day). An [`AnswerStore`] keeps them elsewhere, e.g. in
//! Postgres (the server's), so a question is sent to the provider once.

use async_trait::async_trait;
use serde_json::Value;

use crate::CachedAnswer;

#[async_trait]
pub trait AnswerStore: Send + Sync + std::fmt::Debug {
    /// The answer kept under a [`cache_key`](crate::cache_key), if any. `Err` means the store
    /// could not be reached or the answer could not be read; the caller then asks the model.
    async fn get(&self, key: &str) -> Result<Option<CachedAnswer<Value>>, String>;

    /// Keeps an answer under its key, in place of an earlier one.
    async fn put(&self, key: &str, answer: &CachedAnswer<Value>) -> Result<(), String>;
}
