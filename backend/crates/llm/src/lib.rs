//! LLM extraction through OpenRouter (OpenAI-compatible chat completions).
//!
//! Requests ask for a strict JSON schema and fall back to JSON mode; at most two retries; a
//! circuit breaker; limits per minute, per run, in flight and per day; answers cached by text
//! hash, in memory and in an [`AnswerStore`](store::AnswerStore) when one is given. The API key
//! comes from `OPENROUTER_API_KEY`. Without a key every extraction reports
//! status `breaker` with reason `auth`, and the gate is unaffected.
//!
//! The extractor never fails and never blocks the gate: every problem comes back as an
//! extraction status, and a message can only be promoted into the queue, never removed.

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
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use siaga_contract::{
    Breaker as BreakerStatus, BreakerReason, Extraction, ExtractionStatus, LlmMode, LlmState, Origin,
};
use siaga_core::{ExtractOutcome, ExtractPurpose, ExtractRequest, Extractor, LlmUsage};
use tokio::sync::Semaphore;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use crate::breaker::{Breaker, BreakerConfig, Rejected};
use crate::clock::{Clock, SystemClock, next_utc_midnight};
use crate::http::{CallError, ChatRequest, Mode};
use crate::ledger::{QuotaLedger, Refused, Taken};
use crate::limits::{DailyQuota, MinuteWindow};
use crate::schema::{Answer, parse_answer};
use crate::store::AnswerStore;

/// OpenRouter's API base; requests go to `{base_url}/chat/completions`.
pub const OPENROUTER_BASE_URL: &str = "https://openrouter.ai/api/v1";

/// Answers kept in memory; older ones are dropped first and stay in the answer store, if any.
pub const CACHE_CAPACITY: usize = 4096;

/// Limits the extractor enforces. Values come from configuration, not from this crate.
#[derive(Debug, Clone, PartialEq)]
pub struct Limits {
    /// Requests started in any 60 seconds (OpenRouter allows 20 for free models).
    pub per_minute: u32,
    /// Requests in flight at once.
    pub concurrent: u32,
    /// Requests per replay run.
    pub per_run: u32,
    /// Requests per UTC day (50 for free models, 1,000 after buying credits).
    pub per_day: u32,
    /// Further attempts after the first, across the primary and fallback models.
    pub max_retries: u32,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            per_minute: 15,
            concurrent: 4,
            per_run: 20,
            per_day: 50,
            max_retries: 2,
        }
    }
}

/// Whether requests ask the model not to reason before answering (`SIAGA_LLM_REASONING`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reasoning {
    /// Sends `"reasoning": {"enabled": false}`. The free models with structured outputs reason by
    /// default and can spend all of `max_tokens` on it, which leaves the answer empty.
    Off,
    /// Sends no `reasoning` field, so the model's default applies. For models without the
    /// `reasoning` parameter: with `provider.require_parameters` they would find no endpoint.
    Model,
}

/// Settings for [`OpenRouterExtractor`]. `Debug` prints `<set>` instead of the key.
#[derive(Clone, PartialEq)]
pub struct OpenRouterConfig {
    /// Base URL of the chat completions API.
    pub base_url: String,
    /// Model id, e.g. a free model on OpenRouter. Empty means not configured.
    pub model: String,
    /// `None` when `OPENROUTER_API_KEY` is not set.
    pub api_key: Option<String>,
    pub limits: Limits,
    /// Models to try, in order, after the primary one fails or is rate-limited upstream.
    pub fallback_models: Vec<String>,
    /// Time limit for one request.
    pub timeout: Duration,
    /// Optional attribution headers (`HTTP-Referer`, `X-Title`).
    pub referer: Option<String>,
    pub title: Option<String>,
    pub breaker: BreakerConfig,
    /// First delay between retries; doubles each time, plus jitter.
    pub backoff: Duration,
    pub reasoning: Reasoning,
}

impl std::fmt::Debug for OpenRouterConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("OpenRouterConfig")
            .field("base_url", &self.base_url)
            .field("model", &self.model)
            .field("api_key", &self.api_key.as_ref().map(|_| "<set>"))
            .field("limits", &self.limits)
            .field("fallback_models", &self.fallback_models)
            .field("timeout", &self.timeout)
            .field("referer", &self.referer)
            .field("title", &self.title)
            .field("breaker", &self.breaker)
            .field("backoff", &self.backoff)
            .field("reasoning", &self.reasoning)
            .finish()
    }
}

impl OpenRouterConfig {
    /// Defaults for everything but the model and the key.
    pub fn new(model: impl Into<String>, api_key: Option<String>) -> Self {
        Self {
            base_url: OPENROUTER_BASE_URL.to_string(),
            model: model.into(),
            api_key,
            limits: Limits::default(),
            fallback_models: Vec::new(),
            timeout: Duration::from_secs(20),
            referer: None,
            title: Some("Siaga".to_string()),
            breaker: BreakerConfig::default(),
            backoff: Duration::from_millis(500),
            reasoning: Reasoning::Off,
        }
    }

    /// From the environment: `OPENROUTER_API_KEY`, `SIAGA_LLM_MODEL`, `SIAGA_LLM_FALLBACK_MODELS`
    /// (comma-separated), `SIAGA_LLM_BASE_URL`, `SIAGA_LLM_PER_DAY`, `SIAGA_LLM_PER_RUN`,
    /// `SIAGA_LLM_PER_MINUTE`, `SIAGA_LLM_CONCURRENT`, `SIAGA_LLM_REFERER`, `SIAGA_LLM_REASONING`
    /// (`off` or `model`). Unset or unparsable values keep the defaults; an empty key counts as no
    /// key.
    pub fn from_env() -> Self {
        let var = |name: &str| {
            std::env::var(name)
                .ok()
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty())
        };
        let num = |name: &str, default: u32| var(name).and_then(|v| v.parse().ok()).unwrap_or(default);
        let mut c = Self::new(
            var("SIAGA_LLM_MODEL").unwrap_or_default(),
            var("OPENROUTER_API_KEY"),
        );
        if let Some(url) = var("SIAGA_LLM_BASE_URL") {
            c.base_url = url;
        }
        c.fallback_models = var("SIAGA_LLM_FALLBACK_MODELS")
            .map(|v| {
                v.split(',')
                    .map(|m| m.trim().to_string())
                    .filter(|m| !m.is_empty())
                    .collect()
            })
            .unwrap_or_default();
        c.limits.per_day = num("SIAGA_LLM_PER_DAY", c.limits.per_day);
        c.limits.per_run = num("SIAGA_LLM_PER_RUN", c.limits.per_run);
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
        self.api_key.is_some() && !self.model.is_empty()
    }

    fn models(&self) -> Vec<String> {
        let mut models = vec![self.model.clone()];
        for m in &self.fallback_models {
            if !models.contains(m) {
                models.push(m.clone());
            }
        }
        models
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

/// A cached answer and the model that gave it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CachedAnswer {
    pub answer: Answer,
    pub model: String,
}

#[derive(Debug, Clone, Copy)]
struct RunState {
    mode: LlmMode,
    used: u64,
}

#[derive(Debug)]
struct Shared {
    breaker: Breaker,
    minute: MinuteWindow,
    daily: DailyQuota,
    runs: HashMap<Uuid, RunState>,
    /// Models that rejected strict structured outputs; they get JSON mode.
    json_mode: HashSet<String>,
    cache: HashMap<String, CachedAnswer>,
    /// Cache keys, oldest first, so the cache stays within [`CACHE_CAPACITY`].
    cache_order: VecDeque<String>,
}

impl Shared {
    fn remember(&mut self, key: String, cached: CachedAnswer) {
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
}

/// [`Extractor`] backed by OpenRouter.
#[derive(Debug)]
pub struct OpenRouterExtractor {
    config: OpenRouterConfig,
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

/// How one extraction ended before a model answered.
enum Stop {
    Breaker,
    Quota,
    Failed,
    /// The server is stopping: nothing was asked, the extraction is for after the restart.
    Shutdown,
}

impl OpenRouterExtractor {
    pub fn new(config: OpenRouterConfig) -> Self {
        Self::with_clock(config, Arc::new(SystemClock))
    }

    /// With another clock, for tests.
    pub fn with_clock(config: OpenRouterConfig, clock: Arc<dyn Clock>) -> Self {
        let http = reqwest::Client::builder()
            .timeout(config.timeout)
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        let shared = Shared {
            breaker: Breaker::new(config.breaker),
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
        self.shared().remember(cache_key(text), cached);
    }

    /// Answers held in memory.
    pub fn cached_len(&self) -> usize {
        self.shared().cache.len()
    }

    /// The cached answer for a text, if any.
    pub fn cached(&self, text: &str) -> Option<CachedAnswer> {
        self.shared().cache.get(&cache_key(text)).cloned()
    }

    /// The answer the store keeps for a key. A store that cannot be read counts as a miss.
    async fn stored(&self, key: &str) -> Option<CachedAnswer> {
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
    async fn keep(&self, key: &str, cached: &CachedAnswer) {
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
        })
    }

    /// Takes the breaker, the run's quota and the daily quota for one request.
    async fn admit(&self, run_id: Uuid) -> Result<(), Stop> {
        let Some(ledger) = self.ledger.clone() else {
            return self.admit_in_memory(run_id);
        };
        let now = self.clock.now();
        let per_run = u64::from(self.config.limits.per_run);
        let per_day = u64::from(self.config.limits.per_day);
        {
            let mut s = self.shared();
            if self.run(&s, run_id).mode == LlmMode::SimulatedDown {
                return Err(Stop::Breaker);
            }
            if let Err(Rejected { reason, .. }) = s.breaker.allow(now) {
                return Err(if reason == BreakerReason::Quota {
                    Stop::Quota
                } else {
                    Stop::Breaker
                });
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
                s.breaker.record_neutral();
                let day_used = s.daily.used(now);
                mirror(&mut s, per_run, day_used);
                Err(Stop::Quota)
            }
            Ok(Err(Refused::Day)) => {
                s.breaker.record_neutral();
                s.daily.set_used(now, per_day);
                s.breaker.open_until(next_utc_midnight(now), BreakerReason::Quota);
                Err(Stop::Quota)
            }
            Err(error) => {
                // No count, no request: the gate is unaffected and the message shows "failed".
                tracing::warn!(%error, "LLM quota ledger unavailable; no request sent");
                s.breaker.record_neutral();
                Err(Stop::Failed)
            }
        }
    }

    /// [`Self::admit`] with the counts in memory.
    fn admit_in_memory(&self, run_id: Uuid) -> Result<(), Stop> {
        let now = self.clock.now();
        let per_run = u64::from(self.config.limits.per_run);
        let mut s = self.shared();
        let run = self.run(&s, run_id);
        if run.mode == LlmMode::SimulatedDown {
            return Err(Stop::Breaker);
        }
        if run.used >= per_run {
            return Err(Stop::Quota);
        }
        if let Err(Rejected { reason, .. }) = s.breaker.allow(now) {
            return Err(if reason == BreakerReason::Quota {
                Stop::Quota
            } else {
                Stop::Breaker
            });
        }
        if let Err(reset) = s.daily.try_take(now) {
            s.breaker.record_neutral();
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

    /// A refusal that needs no request: the run's or the day's count is used up, the run simulates
    /// an outage, or the breaker is open. Checked before waiting for a minute slot, so a refused
    /// extraction neither waits a minute nor takes a slot from one that would be sent. The counts
    /// are the in-memory mirror of the ledger; [`Self::admit`] still has the last word.
    fn refused_now(&self, run_id: Uuid) -> Option<Stop> {
        let now = self.clock.now();
        let mut s = self.shared();
        let run = self.run(&s, run_id);
        if run.mode == LlmMode::SimulatedDown {
            return Some(Stop::Breaker);
        }
        if run.used >= u64::from(self.config.limits.per_run) {
            return Some(Stop::Quota);
        }
        if s.daily.left(now) == 0 {
            // As admit does when the day is spent: the breaker says so until the reset.
            s.breaker.record_neutral();
            s.breaker.open_until(next_utc_midnight(now), BreakerReason::Quota);
            return Some(Stop::Quota);
        }
        s.breaker.peek(now).map(|r| {
            if r.reason == BreakerReason::Quota {
                Stop::Quota
            } else {
                Stop::Breaker
            }
        })
    }

    /// Waits for a slot in the per-minute window. Called before [`Self::admit`], so a request that
    /// waits here holds no quota, and a shutdown meanwhile ends the wait without spending any.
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
    async fn send(&self, request: &ChatRequest<'_>) -> Result<http::ChatAnswer, CallError> {
        let _permit = self
            .permits
            .acquire()
            .await
            .map_err(|_| CallError::Transport("shutting down".into()))?;
        http::call(&self.http, &self.config, request).await
    }

    async fn run_extraction(&self, request: &ExtractRequest) -> Result<(CachedAnswer, LlmUsage), Stop> {
        let models = self.config.models();
        let mut model_index = 0usize;
        let mut retries = 0u32;
        let mut same_model_retried = false;
        let mut usage = LlmUsage {
            prompt_tokens: 0,
            completion_tokens: 0,
            cost_usd: 0.0,
            latency_ms: 0.0,
        };
        let started = Instant::now();
        loop {
            let model = &models[model_index % models.len()];
            let mode = if self.shared().json_mode.contains(model) {
                Mode::Json
            } else {
                Mode::Strict
            };
            if let Some(stop) = self.refused_now(request.run_id) {
                return Err(stop);
            }
            self.wait_for_minute_slot().await?;
            self.admit(request.run_id).await?;
            let chat = ChatRequest {
                model,
                mode,
                text: &request.text,
                repair: None,
            };
            let result = self.send(&chat).await;
            let now = self.clock.now();
            match result {
                Ok(answer) => {
                    add_usage(&mut usage, &answer);
                    match parse_answer(&answer.content) {
                        Ok(parsed) => {
                            self.shared().breaker.record_success();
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
                            // itself gets one correction before it counts as a failure.
                            self.shared().breaker.record_neutral();
                            if let Some(stop) = self.refused_now(request.run_id) {
                                return Err(stop);
                            }
                            self.wait_for_minute_slot().await?;
                            self.admit(request.run_id).await?;
                            let repair = ChatRequest {
                                model,
                                mode,
                                text: &request.text,
                                repair: Some((&answer.content, &error)),
                            };
                            let fixed = self.send(&repair).await;
                            if let Ok(fixed) = &fixed {
                                add_usage(&mut usage, fixed);
                            }
                            match fixed
                                .ok()
                                .and_then(|f| parse_answer(&f.content).ok().map(|p| (p, f.model)))
                            {
                                Some((parsed, model)) => {
                                    self.shared().breaker.record_success();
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
                                    tracing::warn!(model, "LLM answer invalid after one repair");
                                    self.shared().breaker.record_failure(now);
                                    return Err(Stop::Failed);
                                }
                            }
                        }
                    }
                }
                Err(CallError::StrictUnsupported(message)) => {
                    let first_time = self.shared().json_mode.insert(model.clone());
                    self.shared().breaker.record_neutral();
                    tracing::info!(
                        model,
                        message,
                        "strict JSON schema not supported, switching to JSON mode"
                    );
                    if !first_time {
                        return Err(Stop::Failed);
                    }
                    // Not a retry: the same request in JSON mode.
                    continue;
                }
                Err(CallError::DailyQuota) => {
                    let mut s = self.shared();
                    s.breaker.record_neutral();
                    s.breaker.open_until(next_utc_midnight(now), BreakerReason::Quota);
                    tracing::warn!("OpenRouter daily quota exhausted; breaker open until 00:00 UTC");
                    return Err(Stop::Quota);
                }
                Err(CallError::Auth(status)) => {
                    let mut s = self.shared();
                    s.breaker.record_neutral();
                    s.breaker.open_auth(now);
                    tracing::error!(status, "OpenRouter refused the API key; breaker open");
                    return Err(Stop::Breaker);
                }
                Err(CallError::Rejected(status, message)) => {
                    self.shared().breaker.record_neutral();
                    tracing::warn!(status, message, model, "LLM request rejected, not retried");
                    return Err(Stop::Failed);
                }
                Err(CallError::UpstreamRateLimited) => {
                    self.shared().breaker.record_failure(now);
                    if retries >= self.config.limits.max_retries {
                        return Err(Stop::Failed);
                    }
                    retries += 1;
                    model_index += 1;
                    same_model_retried = false;
                }
                Err(e @ (CallError::Server(_) | CallError::Transport(_) | CallError::BadResponse(_))) => {
                    tracing::warn!(model, error = %e, "LLM request failed");
                    self.shared().breaker.record_failure(now);
                    if retries >= self.config.limits.max_retries {
                        return Err(Stop::Failed);
                    }
                    self.backoff(retries).await?;
                    retries += 1;
                    // Retry the same model once, then move to the next one.
                    if same_model_retried {
                        model_index += 1;
                        same_model_retried = false;
                    } else {
                        same_model_retried = true;
                    }
                }
            }
        }
    }
}

impl OpenRouterExtractor {
    /// The extraction proper, with this text's turn held: whoever had the turn before may have
    /// answered it already.
    async fn extract_alone(&self, request: &ExtractRequest, key: &str) -> ExtractOutcome {
        if let Some(cached) = self.cached(&request.text) {
            return outcome_from(&cached, Origin::Cache, request.purpose, None);
        }
        if let Some(cached) = self.stored(key).await {
            self.shared().remember(key.to_owned(), cached.clone());
            return outcome_from(&cached, Origin::Cache, request.purpose, None);
        }
        if !request.may_call {
            return stopped(Stop::Quota);
        }
        match self.run_extraction(request).await {
            Ok((cached, usage)) => {
                self.keep(key, &cached).await;
                self.shared().remember(key.to_owned(), cached.clone());
                outcome_from(&cached, Origin::Live, request.purpose, Some(usage))
            }
            Err(stop) => stopped(stop),
        }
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
            // `minLength: 1` in the extraction schema: an empty summary is no summary.
            summary: Some(a.summary.clone()).filter(|s| !s.is_empty()),
            origin,
            model: Some(cached.model.clone()),
        },
        // Only a doubt-band message can be promoted; nothing is ever demoted.
        promote: purpose == ExtractPurpose::Promotion && a.emergency,
        usage,
        deferred: false,
    }
}

fn stopped(stop: Stop) -> ExtractOutcome {
    let status = match stop {
        Stop::Breaker => ExtractionStatus::Breaker,
        Stop::Quota => ExtractionStatus::Quota,
        Stop::Failed | Stop::Shutdown => ExtractionStatus::Failed,
    };
    ExtractOutcome {
        extraction: empty_extraction(status),
        promote: false,
        usage: None,
        deferred: matches!(stop, Stop::Shutdown),
    }
}

#[async_trait]
impl Extractor for OpenRouterExtractor {
    async fn extract(&self, request: &ExtractRequest) -> ExtractOutcome {
        if self.run(&self.shared(), request.run_id).mode == LlmMode::SimulatedDown
            || !self.config.configured()
        {
            return stopped(Stop::Breaker);
        }
        if let Some(cached) = self.cached(&request.text) {
            return outcome_from(&cached, Origin::Cache, request.purpose, None);
        }
        let key = cache_key(&request.text);
        let flight = {
            let mut inflight = self.inflight.lock().unwrap_or_else(|e| e.into_inner());
            inflight.entry(key.clone()).or_default().clone()
        };
        let outcome = {
            let _turn = flight.lock().await;
            self.extract_alone(request, &key).await
        };
        self.inflight
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&key);
        outcome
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
        if let Some(r) = s.breaker.peek(now) {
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
        OpenRouterExtractor::forget_run(self, run_id);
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
    fn an_empty_summary_is_left_out() {
        let empty = outcome_from(&answer(""), Origin::Cache, ExtractPurpose::Queue, None);
        assert_eq!(empty.extraction.summary, None);
        let some = outcome_from(&answer("Roof."), Origin::Cache, ExtractPurpose::Queue, None);
        assert_eq!(some.extraction.summary.as_deref(), Some("Roof."));
    }

    #[test]
    fn the_memory_cache_keeps_the_newest_answers() {
        let x = OpenRouterExtractor::new(OpenRouterConfig::new("m", Some("k".into())));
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
    fn restored_counts_show_in_the_state() {
        let mut config = OpenRouterConfig::new("m", Some("k".into()));
        config.limits.per_day = 50;
        config.limits.per_run = 20;
        let x = OpenRouterExtractor::new(config);
        let run = Uuid::now_v7();
        x.restore_counts(45, &[(run, 3)]);
        assert_eq!(x.state(run).quota_left, Some(5));
        x.restore_counts(10, &[(run, 18)]);
        assert_eq!(x.state(run).quota_left, Some(2));
    }
}
