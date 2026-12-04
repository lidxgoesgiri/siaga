//! LLM extraction through OpenRouter (OpenAI-compatible chat completions).
//!
//! Requests ask for a strict JSON schema and fall back to JSON mode; at most two retries; a
//! circuit breaker; limits per minute, per run, in flight and per day; answers cached by text
//! hash. The API key comes from `OPENROUTER_API_KEY`. Without a key every extraction reports
//! status `breaker` with reason `auth`, and the gate is unaffected.

use async_trait::async_trait;
use siaga_contract::{LlmMode, LlmState};
use siaga_core::{ExtractOutcome, ExtractRequest, Extractor};
use uuid::Uuid;

/// Limits the extractor enforces. Values come from configuration, not from this crate.
#[derive(Debug, Clone, PartialEq)]
pub struct Limits {
    pub per_minute: u32,
    pub concurrent: u32,
    pub per_run: u32,
    pub per_day: u32,
    pub max_retries: u32,
}

/// Settings for [`OpenRouterExtractor`].
#[derive(Debug, Clone, PartialEq)]
pub struct OpenRouterConfig {
    /// Base URL of the chat completions API.
    pub base_url: String,
    /// Model id, e.g. a free model on OpenRouter.
    pub model: String,
    /// `None` when `OPENROUTER_API_KEY` is not set.
    pub api_key: Option<String>,
    pub limits: Limits,
}

/// [`Extractor`] backed by OpenRouter.
#[derive(Debug)]
pub struct OpenRouterExtractor {
    _private: (),
}

impl OpenRouterExtractor {
    pub fn new(config: OpenRouterConfig) -> Self {
        todo!("OpenRouterExtractor::new({})", config.model)
    }
}

#[async_trait]
impl Extractor for OpenRouterExtractor {
    async fn extract(&self, request: &ExtractRequest) -> ExtractOutcome {
        todo!("OpenRouterExtractor::extract({})", request.message_id)
    }

    fn state(&self, run_id: Uuid) -> LlmState {
        todo!("OpenRouterExtractor::state({run_id})")
    }

    fn set_mode(&self, run_id: Uuid, mode: LlmMode) -> LlmState {
        todo!("OpenRouterExtractor::set_mode({run_id}, {mode:?})")
    }
}
