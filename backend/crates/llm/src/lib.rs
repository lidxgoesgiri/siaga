//! The LLM behind OpenAI-compatible chat completions (Adaption, Gemini, Groq and OpenRouter): the
//! extraction of one message ([`schema`]) and the steps of the incident agent ([`agent`]).
//!
//! Requests ask for a strict JSON schema and fall back to JSON mode; at most two retries; limits
//! per minute, per run, in flight and per day; answers cached by question, in memory and in an
//! [`AnswerStore`](store::AnswerStore) when one is given. Each provider with a key is a [`Route`],
//! asked in order: a rate limit or an error hands the request to the next one, and each provider
//! account has its own circuit breaker, so a spent daily quota, a refused key or an outage keeps
//! that provider out while the others answer. Without any key every extraction reports status
//! `breaker` with reason `auth`, and the gate is unaffected.
//!
//! The extractor never fails and never blocks the gate: every problem comes back as an
//! extraction status, and a message can only be promoted into the queue, never removed.

pub mod agent;
pub mod breaker;
pub mod clock;
mod http;
pub mod ledger;
pub mod limits;
pub mod schema;
pub mod store;

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use async_trait::async_trait;
use chrono::{DateTime, Utc};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use siaga_contract::{
    Breaker as BreakerStatus, BreakerReason, Extraction, ExtractionStatus, LlmMode, LlmState, Origin,
};
use siaga_core::agent::{DraftAnswer, Review, numbers_from};
use siaga_core::{
    AgentReply, AgentTurn, ExtractOutcome, ExtractPurpose, ExtractRequest, Extractor, LlmUsage,
};
use tokio::sync::Semaphore;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use crate::breaker::{Breaker, BreakerConfig, Rejected};
use crate::clock::{Clock, SystemClock, next_utc_midnight};
use crate::http::{CallError, ChatRequest, Mode, Question};
use crate::ledger::{QuotaLedger, Refused, Taken};
use crate::limits::{DailyQuota, MinuteWindow};
use crate::schema::{Answer, parse_answer};
use crate::store::AnswerStore;

/// OpenRouter's API base; requests go to `{base_url}/chat/completions`.
pub const OPENROUTER_BASE_URL: &str = "https://openrouter.ai/api/v1";
/// Adaption's OpenAI-compatible API base, for the open models it hosts.
pub const ADAPTION_BASE_URL: &str = "https://api.prod.adaptionlabs.ai/api/v1";
/// Gemini's OpenAI-compatible API base.
pub const GEMINI_BASE_URL: &str = "https://generativelanguage.googleapis.com/v1beta/openai";
/// Groq's OpenAI-compatible API base.
pub const GROQ_BASE_URL: &str = "https://api.groq.com/openai/v1";
/// Adaption's model unless `SIAGA_ADAPTION_MODEL` names another. AI Singapore trained it for
/// Southeast Asian languages. Of the three low-priced models tried on 20 made-up messages each
/// (Dec 22, 2026), only this one always answered with valid JSON; `gemma-4-26b-a4b-it` and
/// `qwen4-35b-a3b` sometimes repeated one need until the token limit cut them off.
pub const ADAPTION_DEFAULT_MODEL: &str = "nemotron-SEA-LION-v4.8-120b-a12b";
/// Gemini's model unless `SIAGA_GEMINI_MODEL` names another: the low-cost model Google recommends
/// for new projects, which thinks minimally by default.
pub const GEMINI_DEFAULT_MODEL: &str = "gemini-3.5-flash-lite";
/// Groq's model unless `SIAGA_GROQ_MODEL` names another: one with strict structured outputs there.
pub const GROQ_DEFAULT_MODEL: &str = "openai/gpt-oss-20b";

/// Answers kept in memory; older ones are dropped first and stay in the answer store, if any.
pub const CACHE_CAPACITY: usize = 4096;

/// Limits the extractor enforces. Values come from configuration, not from this crate.
#[derive(Debug, Clone, PartialEq)]
pub struct Limits {
    /// Requests started in any 60 seconds (OpenRouter allows 20 for free models, Adaption 25). One
    /// replay's share fits into it, so its agent never waits half a minute for the next step.
    pub per_minute: u32,
    /// Requests in flight at once.
    pub concurrent: u32,
    /// Requests per replay run.
    pub per_run: u32,
    /// Of those, the ones the extraction of replayed messages leaves for the incident agent and for
    /// messages a person types. A replay would otherwise spend them all in its first minute.
    pub agent_reserve: u32,
    /// Requests per UTC day (50 for free models, 1,000 after buying credits).
    pub per_day: u32,
    /// Further attempts after the first, across the primary and fallback models.
    pub max_retries: u32,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            per_minute: 20,
            concurrent: 4,
            per_run: 20,
            agent_reserve: 0,
            per_day: 50,
            max_retries: 2,
        }
    }
}

/// Whether requests ask the model not to reason before answering (`SIAGA_LLM_REASONING`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reasoning {
    /// Asks for the least reasoning each provider allows: OpenRouter's `reasoning.enabled` false,
    /// Adaption's `reasoning_effort` `none`, Gemini's `minimal`, Groq's `low`. Reasoning models
    /// otherwise can spend all of `max_tokens` on it, which leaves the answer empty.
    Off,
    /// Sends none of these, so the model's default applies. For models without the parameter: at
    /// OpenRouter, with `provider.require_parameters`, they would find no endpoint.
    Model,
}

/// Who serves a [`Route`]. All speak the chat completions API; they differ in a few request fields.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Provider {
    Adaption,
    Gemini,
    Groq,
    OpenRouter,
}

impl Provider {
    pub fn name(self) -> &'static str {
        match self {
            Provider::Adaption => "adaption",
            Provider::Gemini => "gemini",
            Provider::Groq => "groq",
            Provider::OpenRouter => "openrouter",
        }
    }

    /// When a provider whose daily quota or credit is spent is asked again. OpenRouter resets its
    /// free-model quota at 00:00 UTC. Adaption adds credits once a month, Gemini resets at midnight
    /// Pacific time and Groq refills over the day, so those three are asked again after an hour.
    fn quota_back(self, now: DateTime<Utc>) -> DateTime<Utc> {
        match self {
            Provider::OpenRouter => next_utc_midnight(now),
            Provider::Adaption | Provider::Gemini | Provider::Groq => now + chrono::Duration::hours(1),
        }
    }
}

/// One model at one provider. `Debug` prints `<set>` instead of the key.
#[derive(Clone, PartialEq)]
pub struct Route {
    pub provider: Provider,
    /// Base URL of the chat completions API; requests go to `{base_url}/chat/completions`.
    pub base_url: String,
    pub api_key: String,
    pub model: String,
}

impl std::fmt::Debug for Route {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Route")
            .field("provider", &self.provider)
            .field("base_url", &self.base_url)
            .field("api_key", &"<set>")
            .field("model", &self.model)
            .finish()
    }
}

/// Settings for [`LlmExtractor`].
#[derive(Debug, Clone, PartialEq)]
pub struct LlmConfig {
    /// Where to ask, in order of preference. Empty means the LLM is not configured.
    pub routes: Vec<Route>,
    pub limits: Limits,
    /// Time limit for one request.
    pub timeout: Duration,
    /// Optional attribution headers for OpenRouter (`HTTP-Referer`, `X-Title`).
    pub referer: Option<String>,
    pub title: Option<String>,
    pub breaker: BreakerConfig,
    /// First delay between retries; doubles each time, plus jitter.
    pub backoff: Duration,
    pub reasoning: Reasoning,
}

impl LlmConfig {
    /// Defaults for everything but the routes.
    pub fn new(routes: Vec<Route>) -> Self {
        Self {
            routes,
            limits: Limits::default(),
            timeout: Duration::from_secs(20),
            referer: None,
            title: Some("Siaga".to_string()),
            breaker: BreakerConfig::default(),
            backoff: Duration::from_millis(500),
            reasoning: Reasoning::Off,
        }
    }

    /// From the process environment; see [`Self::from_vars`].
    pub fn from_env() -> Self {
        Self::from_vars(|name| std::env::var(name).ok())
    }

    /// From variables read through `lookup`. Routes, in this order: Adaption with
    /// `ADAPTION_API_KEY` (model `SIAGA_ADAPTION_MODEL`, else [`ADAPTION_DEFAULT_MODEL`]); Gemini
    /// with `GEMINI_API_KEY` (`SIAGA_GEMINI_MODEL`, else [`GEMINI_DEFAULT_MODEL`]); Groq with
    /// `GROQ_API_KEY` (`SIAGA_GROQ_MODEL`, else [`GROQ_DEFAULT_MODEL`]); OpenRouter with `OPENROUTER_API_KEY` and
    /// `SIAGA_LLM_MODEL`, then its `SIAGA_LLM_FALLBACK_MODELS` (comma-separated), at
    /// `SIAGA_LLM_BASE_URL`. Limits: `SIAGA_LLM_PER_DAY`, `SIAGA_LLM_PER_RUN` (three fifths of it,
    /// at most 12, kept back for the agent), `SIAGA_LLM_PER_MINUTE`, `SIAGA_LLM_CONCURRENT`; also `SIAGA_LLM_REFERER` and
    /// `SIAGA_LLM_REASONING` (`off` or `model`). Unset or unparsable values keep the defaults; an
    /// empty value counts as unset.
    pub fn from_vars(lookup: impl Fn(&str) -> Option<String>) -> Self {
        let var = |name: &str| {
            lookup(name)
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty())
        };
        let num = |name: &str, default: u32| var(name).and_then(|v| v.parse().ok()).unwrap_or(default);
        let mut routes = Vec::new();
        for (provider, key, model, default_model, base_url) in [
            (
                Provider::Adaption,
                "ADAPTION_API_KEY",
                "SIAGA_ADAPTION_MODEL",
                ADAPTION_DEFAULT_MODEL,
                ADAPTION_BASE_URL,
            ),
            (
                Provider::Gemini,
                "GEMINI_API_KEY",
                "SIAGA_GEMINI_MODEL",
                GEMINI_DEFAULT_MODEL,
                GEMINI_BASE_URL,
            ),
            (
                Provider::Groq,
                "GROQ_API_KEY",
                "SIAGA_GROQ_MODEL",
                GROQ_DEFAULT_MODEL,
                GROQ_BASE_URL,
            ),
        ] {
            if let Some(api_key) = var(key) {
                routes.push(Route {
                    provider,
                    base_url: base_url.to_string(),
                    api_key,
                    model: var(model).unwrap_or_else(|| default_model.to_string()),
                });
            }
        }
        if let (Some(api_key), Some(model)) = (var("OPENROUTER_API_KEY"), var("SIAGA_LLM_MODEL")) {
            let base_url = var("SIAGA_LLM_BASE_URL").unwrap_or_else(|| OPENROUTER_BASE_URL.to_string());
            let mut models = vec![model];
            let fallbacks = var("SIAGA_LLM_FALLBACK_MODELS").unwrap_or_default();
            for m in fallbacks.split(',').map(str::trim).filter(|m| !m.is_empty()) {
                if !models.iter().any(|known| known == m) {
                    models.push(m.to_string());
                }
            }
            routes.extend(models.into_iter().map(|model| Route {
                provider: Provider::OpenRouter,
                base_url: base_url.clone(),
                api_key: api_key.clone(),
                model,
            }));
        }
        let mut c = Self::new(routes);
        c.limits.per_day = num("SIAGA_LLM_PER_DAY", c.limits.per_day);
        c.limits.per_run = num("SIAGA_LLM_PER_RUN", c.limits.per_run);
        c.limits.agent_reserve = (c.limits.per_run.saturating_mul(3) / 5).min(12);
        c.limits.per_minute = num("SIAGA_LLM_PER_MINUTE", c.limits.per_minute);
        c.limits.concurrent = num("SIAGA_LLM_CONCURRENT", c.limits.concurrent);
        c.referer = var("SIAGA_LLM_REFERER");
        c.reasoning = match var("SIAGA_LLM_REASONING")
            .map(|v| v.to_ascii_lowercase())
            .as_deref()
        {
            Some("model") => Reasoning::Model,
            Some("off") => Reasoning::Off,
            _ => c.reasoning,
        };
        c
    }

    fn configured(&self) -> bool {
        !self.routes.is_empty()
    }
}

/// Cache key for a message text: hex SHA-256 of the exact text. The server can use the same key
/// for its Postgres cache.
pub fn cache_key(text: &str) -> String {
    Sha256::digest(text.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// A cached answer and the model that gave it. The caches hold every kind of answer as JSON.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CachedAnswer<A = Answer> {
    pub answer: A,
    pub model: String,
}

impl CachedAnswer<Value> {
    /// The answer as the kind that was asked for; `None` when it is of another shape.
    fn read<A: DeserializeOwned>(self) -> Option<CachedAnswer<A>> {
        Some(CachedAnswer {
            answer: serde_json::from_value(self.answer).ok()?,
            model: self.model,
        })
    }
}

impl<A: Serialize> CachedAnswer<A> {
    fn to_json(&self) -> CachedAnswer<Value> {
        CachedAnswer {
            answer: serde_json::to_value(&self.answer).unwrap_or_default(),
            model: self.model.clone(),
        }
    }
}

#[derive(Debug, Clone, Copy)]
struct RunState {
    mode: LlmMode,
    used: u64,
    /// Requests in line for a minute slot (see [`InLine`]). They will spend quota, so they count
    /// against it for whoever comes after them.
    waiting: u64,
}

#[derive(Debug)]
struct Shared {
    /// Opens when this server's own daily count is spent, until the next 00:00 UTC.
    breaker: Breaker,
    /// One breaker per provider account (a provider and a key), indexed like
    /// [`LlmExtractor::account_of`]: its errors, its spent daily quota and its refused key keep that
    /// account's routes out while the others answer.
    accounts: Vec<Breaker>,
    minute: MinuteWindow,
    daily: DailyQuota,
    runs: HashMap<Uuid, RunState>,
    /// Routes (by index) that rejected strict structured outputs; they get JSON mode.
    json_mode: HashSet<usize>,
    cache: HashMap<String, CachedAnswer<Value>>,
    /// Cache keys, oldest first, so the cache stays within [`CACHE_CAPACITY`].
    cache_order: VecDeque<String>,
}

impl Shared {
    fn remember(&mut self, key: String, cached: CachedAnswer<Value>) {
        if self.cache.insert(key.clone(), cached).is_none() {
            self.cache_order.push_back(key);
        }
        while self.cache.len() > CACHE_CAPACITY {
            match self.cache_order.pop_front() {
                Some(oldest) => {
                    self.cache.remove(&oldest);
                }
                None => break,
            }
        }
    }

    /// The first route from `from` on, wrapping around, whose account lets a call through now (a
    /// probe is taken here). When none does: quota if every account is out of quota.
    fn take_route(&mut self, account_of: &[usize], from: usize, now: DateTime<Utc>) -> Result<usize, Stop> {
        let mut all_quota = true;
        for k in 0..account_of.len() {
            let route = (from + k) % account_of.len();
            match self.accounts[account_of[route]].allow(now) {
                Ok(()) => return Ok(route),
                Err(r) => all_quota &= r.reason == BreakerReason::Quota,
            }
        }
        Err(if all_quota { Stop::Quota } else { Stop::Breaker })
    }

    /// When every account is out for now, the one back first; `None` while one can answer.
    fn all_out(&self, now: DateTime<Utc>) -> Option<Rejected> {
        let mut first: Option<Rejected> = None;
        for account in &self.accounts {
            let out = account.peek(now)?;
            if first.is_none_or(|f| out.until < f.until) {
                first = Some(out);
            }
        }
        first
    }
}

/// What a breaker's reason means for one extraction.
fn stop_for(reason: BreakerReason) -> Stop {
    if reason == BreakerReason::Quota {
        Stop::Quota
    } else {
        Stop::Breaker
    }
}

/// Each route's account: routes with the same provider and key share one, since a quota or a
/// refused key belongs to the account, not to one model.
fn accounts(routes: &[Route]) -> Vec<usize> {
    let mut seen: Vec<(Provider, &str)> = Vec::new();
    routes
        .iter()
        .map(|r| {
            let id = (r.provider, r.api_key.as_str());
            seen.iter().position(|s| *s == id).unwrap_or_else(|| {
                seen.push(id);
                seen.len() - 1
            })
        })
        .collect()
}

/// [`Extractor`] backed by the configured [`Route`]s.
#[derive(Debug)]
pub struct LlmExtractor {
    config: LlmConfig,
    /// Each route's index in [`Shared::accounts`].
    account_of: Vec<usize>,
    http: reqwest::Client,
    clock: Arc<dyn Clock>,
    permits: Semaphore,
    shared: Mutex<Shared>,
    /// Where the daily and per-run counts live; `None` counts in memory.
    ledger: Option<Arc<dyn QuotaLedger>>,
    /// Where answers are kept across restarts; `None` keeps them in memory only.
    store: Option<Arc<dyn AnswerStore>>,
    /// One call per text at a time: a second extraction of the same text waits for the first and
    /// reads its answer instead of asking the provider again.
    inflight: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    /// Cancelled when the server stops: an extraction still waiting for a rate-limit slot gives up
    /// before it takes any quota, so the drain is not held up for a minute.
    shutdown: CancellationToken,
}

/// One request's place in the line for a minute slot, given up when it is dropped.
struct InLine<'a> {
    extractor: &'a LlmExtractor,
    run_id: Uuid,
}

impl Drop for InLine<'_> {
    fn drop(&mut self) {
        if let Some(run) = self.extractor.shared().runs.get_mut(&self.run_id) {
            run.waiting = run.waiting.saturating_sub(1);
        }
    }
}

/// How one question ended before a model answered.
enum Stop {
    Breaker,
    Quota,
    Failed,
    /// The server is stopping: nothing was asked, the question is for after the restart.
    Shutdown,
}

impl Stop {
    fn status(&self) -> ExtractionStatus {
        match self {
            Stop::Breaker => ExtractionStatus::Breaker,
            Stop::Quota => ExtractionStatus::Quota,
            Stop::Failed | Stop::Shutdown => ExtractionStatus::Failed,
        }
    }
}

/// Whose calls a question spends.
#[derive(Clone, Copy)]
struct Budget {
    run_id: Uuid,
    /// The question is refused once the run has used this many.
    per_run: u64,
}

impl LlmExtractor {
    pub fn new(config: LlmConfig) -> Self {
        Self::with_clock(config, Arc::new(SystemClock))
    }

    /// With another clock, for tests.
    pub fn with_clock(config: LlmConfig, clock: Arc<dyn Clock>) -> Self {
        let http = reqwest::Client::builder()
            .timeout(config.timeout)
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        let account_of = accounts(&config.routes);
        let shared = Shared {
            breaker: Breaker::new(config.breaker),
            accounts: (0..account_of.iter().max().map_or(0, |m| m + 1))
                .map(|_| Breaker::new(config.breaker))
                .collect(),
            minute: MinuteWindow::new(config.limits.per_minute),
            daily: DailyQuota::new(config.limits.per_day),
            runs: HashMap::new(),
            json_mode: HashSet::new(),
            cache: HashMap::new(),
            cache_order: VecDeque::new(),
        };
        Self {
            permits: Semaphore::new(config.limits.concurrent.max(1) as usize),
            config,
            account_of,
            http,
            clock,
            shared: Mutex::new(shared),
            ledger: None,
            store: None,
            inflight: Mutex::new(HashMap::new()),
            shutdown: CancellationToken::new(),
        }
    }

    /// Stops waiting for rate-limit slots and backoffs once `token` is cancelled.
    pub fn with_shutdown(mut self, token: CancellationToken) -> Self {
        self.shutdown = token;
        self
    }

    /// Starts the in-memory mirror of the counts from the ledger's numbers (today's requests and
    /// each live run's), so the state a run sees right after a restart is the real remainder
    /// rather than a fresh quota.
    pub fn restore_counts(&self, day_used: u64, runs: &[(Uuid, u64)]) {
        let now = self.clock.now();
        let mut s = self.shared();
        s.daily.set_used(now, day_used);
        for (run_id, used) in runs {
            let run = self.run(&s, *run_id);
            s.runs.insert(*run_id, RunState { used: *used, ..run });
        }
    }

    /// Keeps the daily and per-run counts in `ledger` instead of in memory, so they survive a
    /// restart and hold across instances.
    pub fn with_ledger(mut self, ledger: Arc<dyn QuotaLedger>) -> Self {
        self.ledger = Some(ledger);
        self
    }

    /// Keeps answers in `store` as well as in memory, so a restart does not ask the provider
    /// again for a text it has already answered.
    pub fn with_store(mut self, store: Arc<dyn AnswerStore>) -> Self {
        self.store = Some(store);
        self
    }

    fn shared(&self) -> MutexGuard<'_, Shared> {
        self.shared.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Stores an answer computed earlier (e.g. during the build for the demo events); it is served
    /// with origin `cache`.
    pub fn prime_cache(&self, text: &str, cached: CachedAnswer) {
        self.shared().remember(cache_key(text), cached.to_json());
    }

    /// Answers held in memory.
    pub fn cached_len(&self) -> usize {
        self.shared().cache.len()
    }

    /// The cached answer for a text, if any.
    pub fn cached(&self, text: &str) -> Option<CachedAnswer> {
        self.recall(&cache_key(text))
    }

    fn recall<A: DeserializeOwned>(&self, key: &str) -> Option<CachedAnswer<A>> {
        let found = self.shared().cache.get(key).cloned();
        found?.read()
    }

    /// The answer the store keeps for a key. A store that cannot be read counts as a miss.
    async fn stored(&self, key: &str) -> Option<CachedAnswer<Value>> {
        let store = self.store.as_ref()?;
        match store.get(key).await {
            Ok(found) => found,
            Err(error) => {
                tracing::warn!(%error, "LLM answer store unavailable; asking the model");
                None
            }
        }
    }

    /// Keeps a live answer in the store. A failure costs the next restart one request, no more.
    async fn keep(&self, key: &str, cached: &CachedAnswer<Value>) {
        let Some(store) = &self.store else { return };
        if let Err(error) = store.put(key, cached).await {
            tracing::warn!(%error, "LLM answer not kept in the store");
        }
    }

    /// Drops a run's mode and counters (when the run expires).
    pub fn forget_run(&self, run_id: Uuid) {
        self.shared().runs.remove(&run_id);
    }

    fn run(&self, shared: &Shared, run_id: Uuid) -> RunState {
        shared.runs.get(&run_id).copied().unwrap_or(RunState {
            mode: LlmMode::On,
            used: 0,
            waiting: 0,
        })
    }

    /// Takes the run's quota and the daily quota for one request.
    async fn admit(&self, budget: Budget) -> Result<(), Stop> {
        let Some(ledger) = self.ledger.clone() else {
            return self.admit_in_memory(budget);
        };
        let Budget { run_id, per_run } = budget;
        let now = self.clock.now();
        let per_day = u64::from(self.config.limits.per_day);
        {
            let mut s = self.shared();
            if self.run(&s, run_id).mode == LlmMode::SimulatedDown {
                return Err(Stop::Breaker);
            }
            if let Err(r) = s.breaker.allow(now) {
                return Err(stop_for(r.reason));
            }
        }
        let result = ledger.take(run_id, now.date_naive(), per_run, per_day).await;
        let mut s = self.shared();
        // The in-memory counts mirror the ledger, so state() reports what is left.
        let mirror = |s: &mut Shared, run_used: u64, day_used: u64| {
            let run = self.run(s, run_id);
            s.runs.insert(
                run_id,
                RunState {
                    used: run_used,
                    ..run
                },
            );
            s.daily.set_used(now, day_used);
        };
        match result {
            Ok(Ok(Taken { run_used, day_used })) => {
                mirror(&mut s, run_used, day_used);
                Ok(())
            }
            Ok(Err(Refused::Run)) => {
                // At least this many are used; a question with a larger share may still go on.
                let used = self.run(&s, run_id).used.max(per_run);
                let day_used = s.daily.used(now);
                mirror(&mut s, used, day_used);
                Err(Stop::Quota)
            }
            Ok(Err(Refused::Day)) => {
                s.daily.set_used(now, per_day);
                s.breaker.open_until(next_utc_midnight(now), BreakerReason::Quota);
                Err(Stop::Quota)
            }
            Err(error) => {
                // No count, no request: the gate is unaffected and the message shows "failed".
                tracing::warn!(%error, "LLM quota ledger unavailable; no request sent");
                Err(Stop::Failed)
            }
        }
    }

    /// [`Self::admit`] with the counts in memory.
    fn admit_in_memory(&self, Budget { run_id, per_run }: Budget) -> Result<(), Stop> {
        let now = self.clock.now();
        let mut s = self.shared();
        let run = self.run(&s, run_id);
        if run.mode == LlmMode::SimulatedDown {
            return Err(Stop::Breaker);
        }
        if run.used >= per_run {
            return Err(Stop::Quota);
        }
        if let Err(r) = s.breaker.allow(now) {
            return Err(stop_for(r.reason));
        }
        if let Err(reset) = s.daily.try_take(now) {
            s.breaker.open_until(reset, BreakerReason::Quota);
            return Err(Stop::Quota);
        }
        s.runs.insert(
            run_id,
            RunState {
                used: run.used + 1,
                ..run
            },
        );
        Ok(())
    }

    /// Puts a request in line for a minute slot, or refuses it when that needs no request: the
    /// run's or the day's count is used up, by requests sent or in line; the run simulates an
    /// outage; or every provider is out. So a refused extraction neither waits a minute nor takes a
    /// slot from one that would be sent, and the extractions behind it go on. The counts are the
    /// in-memory mirror of the ledger; [`Self::admit`] still has the last word.
    fn line_up(&self, Budget { run_id, per_run }: Budget) -> Result<InLine<'_>, Stop> {
        let now = self.clock.now();
        let mut s = self.shared();
        let run = self.run(&s, run_id);
        if run.mode == LlmMode::SimulatedDown {
            return Err(Stop::Breaker);
        }
        if run.used + run.waiting >= per_run {
            return Err(Stop::Quota);
        }
        let day_left = s.daily.left(now);
        if day_left == 0 {
            // As admit does when the day is spent: the breaker says so until the reset.
            s.breaker.open_until(next_utc_midnight(now), BreakerReason::Quota);
        }
        if s.runs.values().map(|r| r.waiting).sum::<u64>() >= day_left {
            return Err(Stop::Quota);
        }
        if let Some(r) = s.breaker.peek(now).or_else(|| s.all_out(now)) {
            return Err(stop_for(r.reason));
        }
        s.runs.insert(
            run_id,
            RunState {
                waiting: run.waiting + 1,
                ..run
            },
        );
        Ok(InLine {
            extractor: self,
            run_id,
        })
    }

    /// The route for the next request, with the quota taken for it: the first route from `from` on
    /// whose account lets a call through, or with `exact` route `from` alone (a repair goes to the
    /// model that answered). Refusals come before the wait for a minute slot.
    async fn take(&self, budget: Budget, from: usize, exact: bool) -> Result<usize, Stop> {
        if self.shutdown.is_cancelled() {
            return Err(Stop::Shutdown);
        }
        // Held until the quota is taken below, so the request is counted all along.
        let _place = self.line_up(budget)?;
        self.wait_for_minute_slot().await?;
        let route = {
            let now = self.clock.now();
            let mut s = self.shared();
            if exact {
                s.accounts[self.account_of[from]]
                    .allow(now)
                    .map(|()| from)
                    .map_err(|r| stop_for(r.reason))
            } else {
                s.take_route(&self.account_of, from, now)
            }
        }?;
        if let Err(stop) = self.admit(budget).await {
            // A probe taken above ends without a verdict.
            self.shared().accounts[self.account_of[route]].record_neutral();
            return Err(stop);
        }
        Ok(route)
    }

    /// Waits for a slot in the per-minute window. Called before [`Self::admit`], so a request that
    /// waits here has spent no quota, and a shutdown meanwhile ends the wait without spending any.
    async fn wait_for_minute_slot(&self) -> Result<(), Stop> {
        loop {
            let wait = {
                let now = self.clock.now();
                match self.shared().minute.try_acquire(now) {
                    Ok(()) => return Ok(()),
                    Err(wait) => wait,
                }
            };
            self.pause(wait).await?;
        }
    }

    async fn backoff(&self, attempt: u32) -> Result<(), Stop> {
        let base = self.config.backoff.saturating_mul(1 << attempt.min(6));
        let jitter_ms = jitter() % (self.config.backoff.as_millis().max(1) as u64 / 2 + 1);
        self.pause(base + Duration::from_millis(jitter_ms)).await
    }

    /// Sleeps, unless the server is stopping.
    async fn pause(&self, wait: Duration) -> Result<(), Stop> {
        tokio::select! {
            biased;
            () = self.shutdown.cancelled() => Err(Stop::Shutdown),
            () = self.clock.sleep(wait) => Ok(()),
        }
    }

    /// One request, inside the concurrency limit. The caller took the minute slot and the quota.
    async fn send(&self, route: &Route, request: &ChatRequest<'_>) -> Result<http::ChatAnswer, CallError> {
        let _permit = self
            .permits
            .acquire()
            .await
            .map_err(|_| CallError::Transport("shutting down".into()))?;
        metrics::counter!("siaga_llm_calls_total").increment(1);
        http::call(&self.http, &self.config, route, request).await
    }

    /// Asks the routes in turn until one gives an answer that `parse` accepts.
    async fn ask<A>(
        &self,
        budget: Budget,
        question: &Question,
        parse: impl Fn(&str) -> Result<A, String>,
    ) -> Result<(CachedAnswer<A>, LlmUsage), Stop> {
        let routes = &self.config.routes;
        // Where the search for the next route starts; failures move it on.
        let mut from = 0usize;
        let mut retries = 0u32;
        let mut same_route_retried = false;
        let mut usage = LlmUsage {
            prompt_tokens: 0,
            completion_tokens: 0,
            cost_usd: 0.0,
            latency_ms: 0.0,
        };
        let started = Instant::now();
        loop {
            let i = self.take(budget, from, false).await?;
            let route = &routes[i];
            let account = self.account_of[i];
            let (provider, model) = (route.provider.name(), &route.model);
            let mode = if self.shared().json_mode.contains(&i) {
                Mode::Json
            } else {
                Mode::Strict
            };
            let chat = ChatRequest {
                model,
                mode,
                question,
                repair: None,
            };
            let result = match self.send(route, &chat).await {
                // Refused in JSON mode too: no request of ours suits this route.
                Err(CallError::StrictUnsupported(message)) if mode == Mode::Json => {
                    Err(CallError::Rejected(400, message))
                }
                result => result,
            };
            let now = self.clock.now();
            match result {
                Ok(answer) => {
                    add_usage(&mut usage, &answer);
                    match parse(&answer.content) {
                        Ok(parsed) => {
                            self.shared().accounts[account].record_success();
                            usage.latency_ms = started.elapsed().as_secs_f64() * 1000.0;
                            return Ok((
                                CachedAnswer {
                                    answer: parsed,
                                    model: answer.model,
                                },
                                usage,
                            ));
                        }
                        Err(error) => {
                            // The endpoint answered, so a probe has its verdict; the answer
                            // itself gets one correction, from the same model, before it counts
                            // as a failure.
                            self.shared().accounts[account].record_neutral();
                            let why = unusable(&answer, question.max_tokens);
                            metrics::counter!("siaga_llm_corrections_total", "why" => why).increment(1);
                            tracing::warn!(provider, model, why, "LLM answer cannot be read");
                            self.take(budget, i, true).await?;
                            let repair = ChatRequest {
                                model,
                                mode,
                                question,
                                repair: Some((&answer.content, &error)),
                            };
                            let fixed = self.send(route, &repair).await;
                            if let Ok(fixed) = &fixed {
                                add_usage(&mut usage, fixed);
                            }
                            match fixed
                                .ok()
                                .and_then(|f| parse(&f.content).ok().map(|p| (p, f.model)))
                            {
                                Some((parsed, model)) => {
                                    self.shared().accounts[account].record_success();
                                    usage.latency_ms = started.elapsed().as_secs_f64() * 1000.0;
                                    return Ok((
                                        CachedAnswer {
                                            answer: parsed,
                                            model,
                                        },
                                        usage,
                                    ));
                                }
                                None => {
                                    tracing::warn!(provider, model, "LLM answer invalid after one repair");
                                    self.shared().accounts[account].record_failure(now);
                                    return Err(Stop::Failed);
                                }
                            }
                        }
                    }
                }
                Err(CallError::StrictUnsupported(message)) => {
                    self.shared().json_mode.insert(i);
                    self.shared().accounts[account].record_neutral();
                    tracing::info!(
                        provider,
                        model,
                        message,
                        "strict JSON schema not supported, switching to JSON mode"
                    );
                    // Not a retry: the same request in JSON mode.
                    from = i;
                }
                Err(CallError::DailyQuota) => {
                    let mut s = self.shared();
                    s.accounts[account].record_neutral();
                    let back = route.provider.quota_back(now);
                    s.accounts[account].open_until(back, BreakerReason::Quota);
                    tracing::warn!(provider, %back, "daily quota spent; the provider sits out");
                    // Not a retry: the next provider, if one is left, gets the request.
                    from = i + 1;
                    same_route_retried = false;
                }
                Err(CallError::Auth(status)) => {
                    let mut s = self.shared();
                    s.accounts[account].record_neutral();
                    s.accounts[account].open_auth(now);
                    tracing::error!(status, provider, "the provider refused the API key; it sits out");
                    from = i + 1;
                    same_route_retried = false;
                }
                Err(CallError::Rejected(status, message)) => {
                    tracing::warn!(status, message, provider, model, "LLM request rejected");
                    // Another provider gets another request; another model at this one would not.
                    let other = {
                        let mut s = self.shared();
                        s.accounts[account].record_neutral();
                        (1..routes.len()).map(|k| (i + k) % routes.len()).find(|j| {
                            routes[*j].provider != route.provider
                                && s.accounts[self.account_of[*j]].peek(now).is_none()
                        })
                    };
                    match other {
                        Some(j) if retries < self.config.limits.max_retries => {
                            retries += 1;
                            from = j;
                            same_route_retried = false;
                        }
                        _ => return Err(Stop::Failed),
                    }
                }
                Err(CallError::UpstreamRateLimited) => {
                    self.shared().accounts[account].record_failure(now);
                    if retries >= self.config.limits.max_retries {
                        return Err(Stop::Failed);
                    }
                    retries += 1;
                    from = i + 1;
                    same_route_retried = false;
                }
                Err(e @ (CallError::Server(_) | CallError::Transport(_) | CallError::BadResponse(_))) => {
                    tracing::warn!(provider, model, error = %e, "LLM request failed");
                    self.shared().accounts[account].record_failure(now);
                    if retries >= self.config.limits.max_retries {
                        return Err(Stop::Failed);
                    }
                    self.backoff(retries).await?;
                    retries += 1;
                    // Retry the same route once, then move to the next one.
                    if same_route_retried {
                        from = i + 1;
                        same_route_retried = false;
                    } else {
                        from = i;
                        same_route_retried = true;
                    }
                }
            }
        }
    }
}

/// An answer, where it came from and what it cost.
type Answered<A> = (CachedAnswer<A>, Origin, Option<LlmUsage>);

impl LlmExtractor {
    /// The answer to a question: from memory, from whoever is asking the same thing right now,
    /// from the store, or from a model when `may_call`.
    async fn answer<A: Serialize + DeserializeOwned>(
        &self,
        key: &str,
        budget: Budget,
        may_call: bool,
        question: &Question,
        parse: impl Fn(&str) -> Result<A, String>,
    ) -> Result<Answered<A>, Stop> {
        if self.run(&self.shared(), budget.run_id).mode == LlmMode::SimulatedDown || !self.config.configured()
        {
            return Err(Stop::Breaker);
        }
        if let Some(cached) = self.recall(key) {
            return Ok((cached, Origin::Cache, None));
        }
        let flight = {
            let mut inflight = self.inflight.lock().unwrap_or_else(|e| e.into_inner());
            inflight.entry(key.to_owned()).or_default().clone()
        };
        let answered = {
            let _turn = flight.lock().await;
            self.answer_alone(key, budget, may_call, question, parse).await
        };
        self.inflight
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(key);
        answered
    }

    /// [`Self::answer`] with this question's turn held: whoever had the turn before may have
    /// answered it already.
    async fn answer_alone<A: Serialize + DeserializeOwned>(
        &self,
        key: &str,
        budget: Budget,
        may_call: bool,
        question: &Question,
        parse: impl Fn(&str) -> Result<A, String>,
    ) -> Result<Answered<A>, Stop> {
        if let Some(cached) = self.recall(key) {
            return Ok((cached, Origin::Cache, None));
        }
        if let Some(stored) = self.stored(key).await
            && let Some(cached) = stored.clone().read()
        {
            self.shared().remember(key.to_owned(), stored);
            return Ok((cached, Origin::Cache, None));
        }
        if !may_call {
            return Err(Stop::Quota);
        }
        let (cached, usage) = self.ask(budget, question, parse).await?;
        let kept = cached.to_json();
        self.keep(key, &kept).await;
        self.shared().remember(key.to_owned(), kept);
        Ok((cached, Origin::Live, Some(usage)))
    }

    /// Asks one question of an agent and reads its answer with `read`.
    async fn ask_agent<T>(
        &self,
        turn: &AgentTurn,
        question: Question,
        read: fn(&str) -> Result<T, String>,
    ) -> AgentReply<T> {
        let budget = Budget {
            run_id: turn.run_id,
            per_run: u64::from(self.config.limits.per_run),
        };
        // The prompt is part of the key: a reworded one asks everything again.
        let key = cache_key(&format!("{}\n{}", question.system, question.user));
        // The cache keeps the model's own words, which are read the same way every time.
        let parse = |content: &str| read(content).map(|_| content.to_owned());
        match self.answer(&key, budget, turn.may_call, &question, parse).await {
            Ok((cached, origin, usage)) => match read(&cached.answer) {
                Ok(step) => AgentReply::Step {
                    step,
                    model: cached.model,
                    origin,
                    usage,
                },
                Err(_) => AgentReply::Unavailable(ExtractionStatus::Failed),
            },
            Err(Stop::Shutdown) => AgentReply::Deferred,
            Err(stop) => AgentReply::Unavailable(stop.status()),
        }
    }
}

/// Why an answer could not be read, without its text, which may be a person's.
fn unusable(answer: &http::ChatAnswer, max_tokens: u32) -> &'static str {
    if answer.completion_tokens < max_tokens {
        "invalid"
    } else if answer.content.trim_end().len() < max_tokens as usize {
        // Fewer bytes than tokens: the model wrote blanks until the limit stopped it.
        "blanks"
    } else {
        "cut"
    }
}

fn add_usage(usage: &mut LlmUsage, answer: &http::ChatAnswer) {
    usage.prompt_tokens += answer.prompt_tokens;
    usage.completion_tokens += answer.completion_tokens;
    usage.cost_usd += answer.cost_usd;
}

fn jitter() -> u64 {
    use std::hash::{BuildHasher, RandomState};
    RandomState::new().hash_one(Instant::now())
}

fn empty_extraction(status: ExtractionStatus) -> Extraction {
    Extraction {
        status,
        needs: Vec::new(),
        location: None,
        people: None,
        urgency: None,
        contact: None,
        summary: None,
        origin: Origin::Live,
        model: None,
    }
}

fn outcome_from(
    text: &str,
    cached: &CachedAnswer,
    origin: Origin,
    purpose: ExtractPurpose,
    usage: Option<LlmUsage>,
) -> ExtractOutcome {
    let a = &cached.answer;
    ExtractOutcome {
        extraction: Extraction {
            status: ExtractionStatus::Ok,
            needs: a.needs.clone(),
            location: a.location.clone(),
            people: a.people,
            urgency: Some(a.urgency),
            contact: Some(a.contact),
            // `minLength: 1` in the extraction schema: an empty summary is no summary. One with a
            // number that the message does not give, 50 for "50 k", is worse than none.
            summary: Some(a.summary.clone()).filter(|s| !s.is_empty() && numbers_from(text, s)),
            origin,
            model: Some(cached.model.clone()),
        },
        // Only a message below the line can be promoted; nothing is ever demoted.
        promote: purpose == ExtractPurpose::Promotion && a.emergency,
        usage,
        deferred: false,
    }
}

fn stopped(stop: Stop) -> ExtractOutcome {
    ExtractOutcome {
        extraction: empty_extraction(stop.status()),
        promote: false,
        usage: None,
        deferred: matches!(stop, Stop::Shutdown),
    }
}

#[async_trait]
impl Extractor for LlmExtractor {
    async fn extract(&self, request: &ExtractRequest) -> ExtractOutcome {
        let Limits {
            per_run,
            agent_reserve,
            ..
        } = self.config.limits;
        let budget = Budget {
            run_id: request.run_id,
            per_run: u64::from(if request.typed {
                per_run
            } else {
                per_run.saturating_sub(agent_reserve)
            }),
        };
        let key = cache_key(&request.text);
        let question = schema::question(&request.text);
        match self
            .answer(&key, budget, request.may_call, &question, parse_answer)
            .await
        {
            Ok((cached, origin, usage)) => {
                outcome_from(&request.text, &cached, origin, request.purpose, usage)
            }
            Err(stop) => stopped(stop),
        }
    }

    async fn agent_turn(&self, turn: &AgentTurn) -> AgentReply {
        self.ask_agent(turn, agent::question(&turn.case), agent::parse_step)
            .await
    }

    async fn review(&self, turn: &AgentTurn, draft: &DraftAnswer) -> AgentReply<Review> {
        let question = agent::review_question(&turn.case, draft);
        self.ask_agent(turn, question, agent::parse_review).await
    }

    fn state(&self, run_id: Uuid) -> LlmState {
        let now = self.clock.now();
        let mut s = self.shared();
        let run = self.run(&s, run_id);
        let run_left = u64::from(self.config.limits.per_run).saturating_sub(run.used);
        let day_left = s.daily.left(now);
        let quota_left = run_left.min(day_left);
        let open = |reason, resets_at: Option<DateTime<Utc>>| LlmState {
            mode: run.mode,
            breaker: BreakerStatus::Open,
            reason: Some(reason),
            quota_left: Some(quota_left),
            resets_at,
        };
        if run.mode == LlmMode::SimulatedDown {
            return open(BreakerReason::Simulated, None);
        }
        if !self.config.configured() {
            return open(BreakerReason::Auth, None);
        }
        // This server's own daily count, then every provider out at once: the first back reopens.
        if let Some(r) = s.breaker.peek(now).or_else(|| s.all_out(now)) {
            return open(r.reason, Some(r.until));
        }
        LlmState {
            mode: run.mode,
            breaker: BreakerStatus::Closed,
            reason: None,
            quota_left: Some(quota_left),
            resets_at: (day_left == 0).then(|| next_utc_midnight(now)),
        }
    }

    fn set_mode(&self, run_id: Uuid, mode: LlmMode) -> LlmState {
        {
            let mut s = self.shared();
            let run = self.run(&s, run_id);
            s.runs.insert(run_id, RunState { mode, ..run });
        }
        self.state(run_id)
    }

    fn forget_run(&self, run_id: Uuid) {
        LlmExtractor::forget_run(self, run_id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::schema::Answer;
    use siaga_contract::Urgency;

    fn answer(summary: &str) -> CachedAnswer {
        CachedAnswer {
            answer: Answer {
                needs: Vec::new(),
                location: None,
                people: None,
                urgency: Urgency::Low,
                contact: false,
                summary: summary.to_owned(),
                emergency: false,
            },
            model: "m".to_owned(),
        }
    }

    #[test]
    fn a_summary_that_is_empty_or_brings_its_own_number_is_left_out() {
        let summary = |text, summary| {
            outcome_from(text, &answer(summary), Origin::Cache, ExtractPurpose::Queue, None)
                .extraction
                .summary
        };
        assert_eq!(summary("On the roof", ""), None);
        assert_eq!(summary("On the roof", "Roof.").as_deref(), Some("Roof."));
        assert_eq!(summary("50 k food packets", "50 food packets."), None);
        assert_eq!(
            summary("50 k food packets", "50,000 food packets.").as_deref(),
            Some("50,000 food packets.")
        );
    }

    #[test]
    fn one_replay_alone_never_waits_for_the_minute() {
        let limits = Limits::default();
        assert!(limits.per_minute >= limits.per_run, "{limits:?}");
    }

    fn one_route() -> LlmConfig {
        LlmConfig::new(vec![Route {
            provider: Provider::OpenRouter,
            base_url: OPENROUTER_BASE_URL.into(),
            api_key: "k".into(),
            model: "m".into(),
        }])
    }

    #[test]
    fn the_memory_cache_keeps_the_newest_answers() {
        let x = LlmExtractor::new(one_route());
        for i in 0..CACHE_CAPACITY + 3 {
            x.prime_cache(&format!("text {i}"), answer("s"));
        }
        assert_eq!(x.cached_len(), CACHE_CAPACITY);
        assert!(x.cached("text 0").is_none());
        assert!(x.cached("text 2").is_none());
        assert!(x.cached("text 3").is_some());
        assert!(x.cached(&format!("text {}", CACHE_CAPACITY + 2)).is_some());
    }

    #[test]
    fn routes_follow_the_keys_in_order() {
        let from = |pairs: &[(&str, &str)]| {
            let vars: HashMap<String, String> = pairs
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect();
            LlmConfig::from_vars(move |name| vars.get(name).cloned())
        };
        let routes = |c: &LlmConfig| -> Vec<(Provider, String, String)> {
            c.routes
                .iter()
                .map(|r| (r.provider, r.api_key.clone(), r.model.clone()))
                .collect()
        };
        let s = |v: &str| v.to_string();
        let all = from(&[
            ("ADAPTION_API_KEY", "a"),
            ("GEMINI_API_KEY", "g"),
            ("GROQ_API_KEY", "q"),
            ("OPENROUTER_API_KEY", "o"),
            ("SIAGA_LLM_MODEL", "m:free"),
            ("SIAGA_LLM_FALLBACK_MODELS", "b:free, m:free ,"),
        ]);
        assert_eq!(
            routes(&all),
            vec![
                (Provider::Adaption, s("a"), s(ADAPTION_DEFAULT_MODEL)),
                (Provider::Gemini, s("g"), s(GEMINI_DEFAULT_MODEL)),
                (Provider::Groq, s("q"), s(GROQ_DEFAULT_MODEL)),
                (Provider::OpenRouter, s("o"), s("m:free")),
                (Provider::OpenRouter, s("o"), s("b:free")),
            ]
        );
        assert_eq!(all.routes[0].base_url, ADAPTION_BASE_URL);
        assert_eq!(all.routes[1].base_url, GEMINI_BASE_URL);
        assert_eq!(all.routes[2].base_url, GROQ_BASE_URL);
        assert_eq!(all.routes[3].base_url, OPENROUTER_BASE_URL);
        // A model variable picks another model; an empty key, or OpenRouter without a model, is
        // no route.
        let some = from(&[
            ("GEMINI_API_KEY", " "),
            ("GROQ_API_KEY", "q"),
            ("SIAGA_GROQ_MODEL", "openai/gpt-oss-120b"),
            ("OPENROUTER_API_KEY", "o"),
        ]);
        assert_eq!(
            routes(&some),
            vec![(Provider::Groq, s("q"), s("openai/gpt-oss-120b"))]
        );
        assert!(from(&[]).routes.is_empty());
    }

    #[test]
    fn restored_counts_show_in_the_state() {
        let mut config = one_route();
        config.limits.per_day = 50;
        config.limits.per_run = 20;
        let x = LlmExtractor::new(config);
        let run = Uuid::now_v7();
        x.restore_counts(45, &[(run, 3)]);
        assert_eq!(x.state(run).quota_left, Some(5));
        x.restore_counts(10, &[(run, 18)]);
        assert_eq!(x.state(run).quota_left, Some(2));
    }
}
