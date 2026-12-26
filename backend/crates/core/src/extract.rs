//! LLM extraction and promotion. Outside the guarantee: the gate never waits on it.

use async_trait::async_trait;
use siaga_contract::{Extraction, ExtractionStatus, LlmMode, LlmState, Origin};
use uuid::Uuid;

use crate::agent::{AgentStep, Case, DraftAnswer, Review};

/// Why a message goes to the LLM.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum ExtractPurpose {
    /// Fill the structured fields of a card in the queue.
    Queue,
    /// A message below the line (nearly passed, or typed into the console): fill the fields and
    /// judge whether it is urgent enough to promote into the queue.
    Promotion,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ExtractRequest {
    pub run_id: Uuid,
    pub message_id: Uuid,
    pub text: String,
    pub purpose: ExtractPurpose,
    /// Whether a new LLM call may be made. `false` (a stopped run) serves cached answers only and
    /// reports `quota` otherwise, so nobody spends the day's quota on a run nobody watches.
    pub may_call: bool,
    /// A person typed the message: it may use the calls a run keeps back for the agent.
    pub typed: bool,
}

/// One question of the incident agent.
#[derive(Debug, Clone, PartialEq)]
pub struct AgentTurn {
    pub run_id: Uuid,
    pub case: Case,
    /// As in [`ExtractRequest::may_call`].
    pub may_call: bool,
}

/// What came back for an [`AgentTurn`]: a step of the writer, or a review.
#[derive(Debug, Clone, PartialEq)]
pub enum AgentReply<T = AgentStep> {
    Step {
        step: T,
        model: String,
        /// `live`, or `cache` when the same question was answered before.
        origin: Origin,
        usage: Option<LlmUsage>,
    },
    /// No model answered, with the status an extraction would get.
    Unavailable(ExtractionStatus),
    /// The server is stopping, as in [`ExtractOutcome::deferred`].
    Deferred,
}

/// Tokens and time one LLM call used, for the extractions table.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LlmUsage {
    pub prompt_tokens: u32,
    pub completion_tokens: u32,
    pub cost_usd: f64,
    pub latency_ms: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ExtractOutcome {
    /// Status `ok` with the fields, or `failed`, `quota` or `breaker` with the fields empty.
    pub extraction: Extraction,
    /// Promote the message into the queue. Only ever true for [`ExtractPurpose::Promotion`]; an
    /// extraction never removes a message from the queue.
    pub promote: bool,
    /// `None` when no model was called (cache hit, open breaker, quota exhausted).
    pub usage: Option<LlmUsage>,
    /// The extractor stopped before asking because the server is shutting down: the caller records
    /// nothing and hands the job back, so it runs again after the restart.
    pub deferred: bool,
}

/// Asks an LLM for structured fields. Calls never fail: every problem (timeout, invalid JSON,
/// open breaker, exhausted quota, simulated outage) comes back as an extraction status.
#[async_trait]
pub trait Extractor: Send + Sync {
    async fn extract(&self, request: &ExtractRequest) -> ExtractOutcome;

    /// Asks for the agent's next step in a case. Without a model every case goes to the rules.
    async fn agent_turn(&self, _turn: &AgentTurn) -> AgentReply {
        AgentReply::Unavailable(ExtractionStatus::Breaker)
    }

    /// Asks a second agent, with a question of its own, about a draft that passed the check.
    async fn review(&self, _turn: &AgentTurn, _draft: &DraftAnswer) -> AgentReply<Review> {
        AgentReply::Unavailable(ExtractionStatus::Breaker)
    }

    /// The LLM state a run sees: its mode, the breaker and the quota left.
    fn state(&self, run_id: Uuid) -> LlmState;

    /// Turns the LLM on for a run or simulates an outage; returns the new state.
    fn set_mode(&self, run_id: Uuid, mode: LlmMode) -> LlmState;

    /// Drops whatever the extractor keeps for a run (mode, counters) once the run is deleted.
    fn forget_run(&self, _run_id: Uuid) {}
}
