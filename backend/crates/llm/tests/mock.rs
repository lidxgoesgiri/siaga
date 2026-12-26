//! The OpenRouter client against a local mock server: strict schema and JSON-mode fallback,
//! retries, breaker, limits, quotas, cache and promotion.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::Router;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::routing::post;
use metrics_exporter_prometheus::PrometheusBuilder;
use serde_json::{Value, json};
use siaga_contract::{Breaker, BreakerReason, DemoRole, ExtractionStatus, LlmMode, Need, Origin};
use siaga_core::agent::{AgentStep, Case, Citation, DraftAnswer, Found, Objection, Report, Review};
use siaga_core::{AgentReply, AgentTurn, ExtractPurpose, ExtractRequest, Extractor};
use siaga_llm::clock::{Clock, ManualClock};
use siaga_llm::{Limits, LlmConfig, LlmExtractor, Provider, Route};
use uuid::Uuid;

/// One scripted reply.
#[derive(Clone)]
struct Reply {
    status: u16,
    body: Value,
    delay: Duration,
}

fn ok_content(content: &str) -> Reply {
    Reply {
        status: 200,
        body: json!({
            "id": "gen-1",
            "model": "mock/model:free",
            "choices": [{ "message": { "role": "assistant", "content": content } }],
            "usage": { "prompt_tokens": 120, "completion_tokens": 40, "cost": 0 }
        }),
        delay: Duration::ZERO,
    }
}

const GOOD: &str = r#"{"needs":["rescue","water"],"location":"Rockport","people":4,"urgency":"high","contact":true,"summary":"Family of four trapped by water.","emergency":true}"#;
const CALM: &str = r#"{"needs":[],"location":null,"people":null,"urgency":"low","contact":false,"summary":"Weather update.","emergency":false}"#;

fn ok() -> Reply {
    ok_content(GOOD)
}

fn error(status: u16, message: &str) -> Reply {
    Reply {
        status,
        body: json!({ "error": { "code": status, "message": message } }),
        delay: Duration::ZERO,
    }
}

#[derive(Default)]
struct Mock {
    script: Mutex<VecDeque<Reply>>,
    requests: Mutex<Vec<(HeaderMap, Value)>>,
    in_flight: AtomicUsize,
    max_in_flight: AtomicUsize,
    default_delay: Mutex<Duration>,
}

impl Mock {
    fn push(&self, replies: impl IntoIterator<Item = Reply>) {
        self.script.lock().expect("lock").extend(replies);
    }

    fn count(&self) -> usize {
        self.requests.lock().expect("lock").len()
    }

    fn body(&self, i: usize) -> Value {
        self.requests.lock().expect("lock")[i].1.clone()
    }

    fn header(&self, i: usize, name: &str) -> Option<String> {
        self.requests.lock().expect("lock")[i]
            .0
            .get(name)
            .and_then(|v| v.to_str().ok())
            .map(String::from)
    }
}

async fn handle(State(mock): State<Arc<Mock>>, headers: HeaderMap, body: String) -> (StatusCode, String) {
    let body: Value = serde_json::from_str(&body).expect("client sends JSON");
    mock.requests.lock().expect("lock").push((headers, body));
    let now = mock.in_flight.fetch_add(1, Ordering::SeqCst) + 1;
    mock.max_in_flight.fetch_max(now, Ordering::SeqCst);
    let reply = mock.script.lock().expect("lock").pop_front().unwrap_or_else(ok);
    let delay = reply.delay.max(*mock.default_delay.lock().expect("lock"));
    tokio::time::sleep(delay).await;
    mock.in_flight.fetch_sub(1, Ordering::SeqCst);
    (
        StatusCode::from_u16(reply.status).expect("status"),
        reply.body.to_string(),
    )
}

async fn serve() -> (Arc<Mock>, String) {
    let mock = Arc::new(Mock::default());
    let app = Router::new()
        .route("/api/v1/chat/completions", post(handle))
        .with_state(mock.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.expect("bind");
    let addr = listener.local_addr().expect("addr");
    tokio::spawn(async move { axum::serve(listener, app).await.expect("serve") });
    (mock, format!("http://{addr}/api/v1"))
}

fn route(provider: Provider, base_url: &str, key: &str, model: &str) -> Route {
    Route {
        provider,
        base_url: base_url.to_string(),
        api_key: key.to_string(),
        model: model.to_string(),
    }
}

/// OpenRouter at the mock server: a primary and a fallback model on one key.
fn config(base_url: &str) -> LlmConfig {
    let mut c = LlmConfig::new(vec![
        route(Provider::OpenRouter, base_url, "sk-test", "mock/model:free"),
        route(Provider::OpenRouter, base_url, "sk-test", "mock/backup:free"),
    ]);
    c.backoff = Duration::from_millis(10);
    c.timeout = Duration::from_millis(500);
    c.referer = Some("https://siaga.invalid".into());
    c
}

fn clock() -> ManualClock {
    ManualClock::new("2026-12-05T10:00:00Z".parse().expect("time"))
}

async fn setup(limits: Option<Limits>) -> (Arc<Mock>, Arc<LlmExtractor>, ManualClock) {
    let (mock, url) = serve().await;
    let mut c = config(&url);
    if let Some(l) = limits {
        c.limits = l;
    }
    let clock = clock();
    let e = LlmExtractor::with_clock(c, Arc::new(clock.clone()));
    (mock, Arc::new(e), clock)
}

fn request(run: Uuid, text: &str, purpose: ExtractPurpose) -> ExtractRequest {
    ExtractRequest {
        run_id: run,
        message_id: Uuid::now_v7(),
        text: text.into(),
        purpose,
        may_call: true,
        typed: false,
    }
}

fn queue(run: Uuid, text: &str) -> ExtractRequest {
    request(run, text, ExtractPurpose::Queue)
}

#[tokio::test]
async fn strict_schema_request_and_answer() {
    let (mock, e, _) = setup(None).await;
    let out = e
        .extract(&queue(Uuid::now_v7(), "Family trapped on roof in Rockport"))
        .await;
    assert_eq!(out.extraction.status, ExtractionStatus::Ok);
    assert_eq!(out.extraction.needs, vec![Need::Rescue, Need::Water]);
    assert_eq!(out.extraction.location.as_deref(), Some("Rockport"));
    assert_eq!(out.extraction.people, Some(4));
    assert_eq!(out.extraction.origin, Origin::Live);
    assert_eq!(out.extraction.model.as_deref(), Some("mock/model:free"));
    assert!(!out.promote, "a queue extraction never promotes");
    let usage = out.usage.expect("usage");
    assert_eq!((usage.prompt_tokens, usage.completion_tokens), (120, 40));

    let body = mock.body(0);
    assert_eq!(body["model"], "mock/model:free");
    assert_eq!(body["response_format"]["type"], "json_schema");
    assert_eq!(body["response_format"]["json_schema"]["strict"], true);
    assert_eq!(body["provider"]["require_parameters"], true);
    assert_eq!(body["max_tokens"], 512);
    assert_eq!(body["reasoning"]["enabled"], false);
    assert!(
        body["messages"][1]["content"]
            .as_str()
            .expect("user turn")
            .contains("<message>")
    );
    assert_eq!(mock.header(0, "authorization").as_deref(), Some("Bearer sk-test"));
    assert_eq!(
        mock.header(0, "http-referer").as_deref(),
        Some("https://siaga.invalid")
    );
    assert_eq!(mock.header(0, "x-title").as_deref(), Some("Siaga"));
}

#[tokio::test]
async fn promotion_only_upward() {
    let (mock, e, _) = setup(None).await;
    let run = Uuid::now_v7();
    let out = e
        .extract(&request(run, "trapped, need boat", ExtractPurpose::Promotion))
        .await;
    assert!(out.promote);
    mock.push([ok_content(CALM)]);
    let out = e
        .extract(&request(run, "nice weather", ExtractPurpose::Promotion))
        .await;
    assert_eq!(out.extraction.status, ExtractionStatus::Ok);
    assert!(!out.promote);
}

#[tokio::test]
async fn answers_are_cached_by_text() {
    let (mock, e, _) = setup(None).await;
    let run = Uuid::now_v7();
    let first = e.extract(&queue(run, "same text")).await;
    let second = e.extract(&queue(Uuid::now_v7(), "same text")).await;
    assert_eq!(mock.count(), 1);
    assert_eq!(second.extraction.origin, Origin::Cache);
    assert_eq!(second.usage, None);
    assert_eq!(second.extraction.needs, first.extraction.needs);
    // A cached promotion verdict still only applies to promotion requests.
    assert!(
        e.extract(&request(run, "same text", ExtractPurpose::Promotion))
            .await
            .promote
    );
    assert!(e.cached("same text").is_some());
    assert_eq!(siaga_llm::cache_key("same text").len(), 64);
}

#[tokio::test]
async fn falls_back_to_json_mode_when_strict_is_unsupported() {
    let (mock, e, _) = setup(None).await;
    mock.push([error(
        404,
        "No endpoints found that can handle the requested parameters.",
    )]);
    let out = e.extract(&queue(Uuid::now_v7(), "help")).await;
    assert_eq!(out.extraction.status, ExtractionStatus::Ok);
    assert_eq!(mock.count(), 2);
    assert_eq!(mock.body(1)["response_format"]["type"], "json_object");
    assert_eq!(mock.body(1)["model"], "mock/model:free");
    // The model stays in JSON mode.
    e.extract(&queue(Uuid::now_v7(), "other text")).await;
    assert_eq!(mock.body(2)["response_format"]["type"], "json_object");
}

#[tokio::test]
async fn two_texts_refused_in_strict_mode_at_once_both_go_on_in_json_mode() {
    let (mock, e, _) = setup(None).await;
    *mock.default_delay.lock().expect("lock") = Duration::from_millis(50);
    let refused = error(
        404,
        "No endpoints found that can handle the requested parameters.",
    );
    mock.push([refused.clone(), refused]);
    let run = Uuid::now_v7();
    let (a, b) = (queue(run, "a"), queue(run, "b"));
    let (a, b) = tokio::join!(e.extract(&a), e.extract(&b));
    assert_eq!(a.extraction.status, ExtractionStatus::Ok);
    assert_eq!(b.extraction.status, ExtractionStatus::Ok);
    assert_eq!(mock.count(), 4);
}

#[tokio::test]
async fn invalid_json_gets_one_repair() {
    let (mock, e, _) = setup(None).await;
    mock.push([ok_content("{\"needs\": oops"), ok_content(GOOD)]);
    let out = e.extract(&queue(Uuid::now_v7(), "a")).await;
    assert_eq!(out.extraction.status, ExtractionStatus::Ok);
    assert_eq!(mock.count(), 2);
    let repair = mock.body(1);
    assert_eq!(repair["messages"].as_array().map(Vec::len), Some(4));
    assert_eq!(repair["messages"][2]["role"], "assistant");
    assert_eq!(out.usage.expect("usage").prompt_tokens, 240);

    mock.push([ok_content("nope"), ok_content("still nope")]);
    let out = e.extract(&queue(Uuid::now_v7(), "b")).await;
    assert_eq!(out.extraction.status, ExtractionStatus::Failed);
    assert_eq!(mock.count(), 4, "one repair only");
    assert!(e.cached("b").is_none(), "failures are not cached");
}

#[tokio::test]
async fn server_errors_retry_at_most_twice_then_use_the_fallback() {
    let (mock, e, _) = setup(None).await;
    mock.push([
        error(502, "bad gateway"),
        error(503, "unavailable"),
        error(500, "boom"),
    ]);
    let out = e.extract(&queue(Uuid::now_v7(), "x")).await;
    assert_eq!(out.extraction.status, ExtractionStatus::Failed);
    assert_eq!(mock.count(), 3, "first try plus two retries");
    assert_eq!(mock.body(0)["model"], "mock/model:free");
    assert_eq!(mock.body(1)["model"], "mock/model:free");
    assert_eq!(mock.body(2)["model"], "mock/backup:free");

    mock.push([error(503, "unavailable")]);
    let out = e.extract(&queue(Uuid::now_v7(), "y")).await;
    assert_eq!(out.extraction.status, ExtractionStatus::Ok);
}

#[tokio::test]
async fn timeouts_are_retried() {
    let (mock, e, _) = setup(None).await;
    mock.push([Reply {
        delay: Duration::from_secs(2),
        ..ok()
    }]);
    let out = e.extract(&queue(Uuid::now_v7(), "slow")).await;
    assert_eq!(out.extraction.status, ExtractionStatus::Ok);
    assert_eq!(mock.count(), 2);
}

#[tokio::test]
async fn upstream_rate_limit_moves_to_the_fallback_model() {
    let (mock, e, _) = setup(None).await;
    mock.push([error(
        429,
        "Provider returned error: temporarily rate-limited upstream",
    )]);
    let out = e.extract(&queue(Uuid::now_v7(), "x")).await;
    assert_eq!(out.extraction.status, ExtractionStatus::Ok);
    assert_eq!(mock.body(1)["model"], "mock/backup:free");
}

#[tokio::test]
async fn bad_requests_are_not_retried() {
    let (mock, e, _) = setup(None).await;
    mock.push([error(400, "messages is required")]);
    let out = e.extract(&queue(Uuid::now_v7(), "x")).await;
    assert_eq!(out.extraction.status, ExtractionStatus::Failed);
    assert_eq!(mock.count(), 1);
}

#[tokio::test]
async fn daily_quota_429_opens_the_breaker_until_midnight_utc() {
    let (mock, e, clock) = setup(None).await;
    let run = Uuid::now_v7();
    mock.push([error(
        429,
        "Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day",
    )]);
    let out = e.extract(&queue(run, "x")).await;
    assert_eq!(out.extraction.status, ExtractionStatus::Quota);
    let state = e.state(run);
    assert_eq!(
        (state.breaker, state.reason),
        (Breaker::Open, Some(BreakerReason::Quota))
    );
    assert_eq!(
        state.resets_at,
        Some("2026-12-06T00:00:00Z".parse().expect("time"))
    );
    assert_eq!(
        e.extract(&queue(run, "y")).await.extraction.status,
        ExtractionStatus::Quota
    );
    assert_eq!(mock.count(), 1, "no calls while the quota is out");
    clock.advance(Duration::from_secs(14 * 3600 + 1));
    assert_eq!(
        e.extract(&queue(run, "z")).await.extraction.status,
        ExtractionStatus::Ok
    );
    assert_eq!(e.state(run).breaker, Breaker::Closed);
}

#[tokio::test]
async fn auth_errors_open_the_breaker_without_retry() {
    let (mock, e, _) = setup(None).await;
    let run = Uuid::now_v7();
    mock.push([error(401, "No auth credentials found")]);
    let out = e.extract(&queue(run, "x")).await;
    assert_eq!(out.extraction.status, ExtractionStatus::Breaker);
    assert_eq!(mock.count(), 1);
    assert_eq!(e.state(run).reason, Some(BreakerReason::Auth));
    assert_eq!(
        e.extract(&queue(run, "y")).await.extraction.status,
        ExtractionStatus::Breaker
    );
    assert_eq!(mock.count(), 1);
}

#[tokio::test]
async fn breaker_opens_after_five_failures_and_probes_after_thirty_seconds() {
    let limits = Limits {
        max_retries: 0,
        per_run: 100,
        ..Limits::default()
    };
    let (mock, e, clock) = setup(Some(limits)).await;
    let run = Uuid::now_v7();
    mock.push((0..5).map(|_| error(503, "down")));
    for i in 0..5 {
        let out = e.extract(&queue(run, &format!("m{i}"))).await;
        assert_eq!(out.extraction.status, ExtractionStatus::Failed);
    }
    let state = e.state(run);
    assert_eq!(
        (state.breaker, state.reason),
        (Breaker::Open, Some(BreakerReason::Errors))
    );
    assert_eq!(
        e.extract(&queue(run, "blocked")).await.extraction.status,
        ExtractionStatus::Breaker
    );
    assert_eq!(mock.count(), 5);

    clock.advance(Duration::from_secs(31));
    assert_eq!(
        e.extract(&queue(run, "probe")).await.extraction.status,
        ExtractionStatus::Ok
    );
    assert_eq!(mock.count(), 6);
    assert_eq!(e.state(run).breaker, Breaker::Closed);
}

#[tokio::test]
async fn per_minute_limit_waits_for_a_slot() {
    let limits = Limits {
        per_minute: 3,
        per_run: 100,
        ..Limits::default()
    };
    let (mock, e, clock) = setup(Some(limits)).await;
    let start = clock.now();
    let run = Uuid::now_v7();
    for i in 0..4 {
        assert_eq!(
            e.extract(&queue(run, &format!("m{i}"))).await.extraction.status,
            ExtractionStatus::Ok
        );
    }
    assert_eq!(mock.count(), 4);
    // The fourth request had to wait for the first slot to free.
    assert!(clock.now() - start >= chrono::Duration::seconds(60));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn at_most_four_requests_in_flight() {
    let limits = Limits {
        per_run: 100,
        per_minute: 100,
        ..Limits::default()
    };
    let (mock, e, _) = setup(Some(limits)).await;
    *mock.default_delay.lock().expect("lock") = Duration::from_millis(100);
    let run = Uuid::now_v7();
    let tasks: Vec<_> = (0..12)
        .map(|i| {
            let e = e.clone();
            tokio::spawn(async move { e.extract(&queue(run, &format!("t{i}"))).await })
        })
        .collect();
    for t in tasks {
        assert_eq!(t.await.expect("join").extraction.status, ExtractionStatus::Ok);
    }
    assert_eq!(mock.count(), 12);
    let max = mock.max_in_flight.load(Ordering::SeqCst);
    assert!((2..=4).contains(&max), "max in flight {max}");
}

#[tokio::test]
async fn per_run_quota() {
    let limits = Limits {
        per_run: 20,
        ..Limits::default()
    };
    let (mock, e, clock) = setup(Some(limits)).await;
    let run = Uuid::now_v7();
    for i in 0..20 {
        assert_eq!(
            e.extract(&queue(run, &format!("m{i}"))).await.extraction.status,
            ExtractionStatus::Ok
        );
        clock.advance(Duration::from_secs(5));
    }
    assert_eq!(e.state(run).quota_left, Some(0));
    assert_eq!(
        e.extract(&queue(run, "m20")).await.extraction.status,
        ExtractionStatus::Quota
    );
    assert_eq!(mock.count(), 20);
    // Another run has its own quota (the daily quota of 50 still has room).
    let other = Uuid::now_v7();
    assert_eq!(
        e.extract(&queue(other, "m21")).await.extraction.status,
        ExtractionStatus::Ok
    );
    assert_eq!(e.state(other).quota_left, Some(19));
}

#[tokio::test]
async fn daily_quota_counts_failed_requests_and_resets() {
    let limits = Limits {
        per_day: 3,
        per_run: 100,
        max_retries: 2,
        ..Limits::default()
    };
    let (mock, e, clock) = setup(Some(limits)).await;
    let run = Uuid::now_v7();
    mock.push([error(503, "x"), error(503, "x")]);
    assert_eq!(
        e.extract(&queue(run, "a")).await.extraction.status,
        ExtractionStatus::Ok
    );
    assert_eq!(mock.count(), 3);
    let out = e.extract(&queue(run, "b")).await;
    assert_eq!(out.extraction.status, ExtractionStatus::Quota);
    assert_eq!(mock.count(), 3);
    assert_eq!(e.state(run).reason, Some(BreakerReason::Quota));
    clock.advance(Duration::from_secs(14 * 3600));
    assert_eq!(
        e.extract(&queue(run, "b")).await.extraction.status,
        ExtractionStatus::Ok
    );
}

#[tokio::test]
async fn simulated_outage_and_missing_key() {
    let (mock, e, _) = setup(None).await;
    let run = Uuid::now_v7();
    let state = e.set_mode(run, LlmMode::SimulatedDown);
    assert_eq!(
        (state.breaker, state.reason),
        (Breaker::Open, Some(BreakerReason::Simulated))
    );
    let out = e
        .extract(&request(run, "trapped", ExtractPurpose::Promotion))
        .await;
    assert_eq!(out.extraction.status, ExtractionStatus::Breaker);
    assert!(!out.promote);
    assert_eq!(mock.count(), 0);
    // Other runs are not affected.
    assert_eq!(
        e.extract(&queue(Uuid::now_v7(), "x")).await.extraction.status,
        ExtractionStatus::Ok
    );
    assert_eq!(e.set_mode(run, LlmMode::On).breaker, Breaker::Closed);

    let (mock, url) = serve().await;
    let mut c = config(&url);
    c.routes.clear();
    let e = LlmExtractor::new(c);
    let out = e.extract(&queue(run, "x")).await;
    assert_eq!(out.extraction.status, ExtractionStatus::Breaker);
    assert_eq!(e.state(run).reason, Some(BreakerReason::Auth));
    assert_eq!(mock.count(), 0);
}

#[tokio::test]
async fn an_invalid_answer_to_the_probe_can_still_be_repaired() {
    let limits = Limits {
        max_retries: 0,
        per_run: 100,
        ..Limits::default()
    };
    let (mock, e, clock) = setup(Some(limits)).await;
    let run = Uuid::now_v7();
    mock.push((0..5).map(|_| error(503, "down")));
    for i in 0..5 {
        e.extract(&queue(run, &format!("m{i}"))).await;
    }
    clock.advance(Duration::from_secs(31));
    mock.push([ok_content("not json"), ok()]);
    assert_eq!(
        e.extract(&queue(run, "probe")).await.extraction.status,
        ExtractionStatus::Ok
    );
    assert_eq!(e.state(run).breaker, Breaker::Closed);
}

#[tokio::test]
async fn forgetting_a_run_through_the_trait_resets_its_mode() {
    let (_mock, e, _) = setup(None).await;
    let run = Uuid::now_v7();
    e.set_mode(run, LlmMode::SimulatedDown);
    let extractor: &dyn siaga_core::Extractor = e.as_ref();
    extractor.forget_run(run);
    assert_eq!(e.state(run).mode, LlmMode::On);
}

#[test]
fn debug_output_hides_the_key() {
    let config = LlmConfig::new(vec![route(
        Provider::Gemini,
        "https://example.invalid",
        "sk-or-secret-value",
        "some/model",
    )]);
    let printed = format!("{config:?}");
    assert!(!printed.contains("sk-or-secret-value"), "{printed}");
    assert!(printed.contains("<set>"));
}

/// A ledger that answers what it was told, and counts the calls.
#[derive(Debug)]
struct FakeLedger {
    answer: Result<Result<siaga_llm::ledger::Taken, siaga_llm::ledger::Refused>, String>,
    calls: AtomicUsize,
}

#[async_trait::async_trait]
impl siaga_llm::ledger::QuotaLedger for FakeLedger {
    async fn take(
        &self,
        _run_id: Uuid,
        _day: chrono::NaiveDate,
        _per_run: u64,
        _per_day: u64,
    ) -> Result<Result<siaga_llm::ledger::Taken, siaga_llm::ledger::Refused>, String> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        self.answer.clone()
    }
}

async fn with_ledger(
    answer: Result<Result<siaga_llm::ledger::Taken, siaga_llm::ledger::Refused>, String>,
) -> (Arc<Mock>, LlmExtractor, Arc<FakeLedger>) {
    let (mock, url) = serve().await;
    let ledger = Arc::new(FakeLedger {
        answer,
        calls: AtomicUsize::new(0),
    });
    let e = LlmExtractor::with_clock(config(&url), Arc::new(clock())).with_ledger(ledger.clone());
    (mock, e, ledger)
}

#[tokio::test]
async fn a_ledger_grant_is_mirrored_in_the_state() {
    use siaga_llm::ledger::Taken;
    let (mock, e, ledger) = with_ledger(Ok(Ok(Taken {
        run_used: 7,
        day_used: 30,
    })))
    .await;
    let run = Uuid::now_v7();
    assert_eq!(
        e.extract(&queue(run, "water rising")).await.extraction.status,
        ExtractionStatus::Ok
    );
    assert_eq!(mock.count(), 1);
    assert_eq!(ledger.calls.load(Ordering::SeqCst), 1);
    // Defaults: 20 per run, 50 per day. min(20 - 7, 50 - 30) = 13.
    assert_eq!(e.state(run).quota_left, Some(13));
}

#[tokio::test]
async fn ledger_refusals_send_nothing() {
    use siaga_llm::ledger::Refused;
    for refused in [Refused::Run, Refused::Day] {
        let (mock, e, _) = with_ledger(Ok(Err(refused))).await;
        let run = Uuid::now_v7();
        let out = e.extract(&queue(run, "trapped on a roof")).await;
        assert_eq!(out.extraction.status, ExtractionStatus::Quota, "{refused:?}");
        assert_eq!(mock.count(), 0);
        assert_eq!(e.state(run).quota_left, Some(0), "{refused:?}");
        if refused == Refused::Day {
            assert_eq!(e.state(run).reason, Some(BreakerReason::Quota));
        }
    }
}

#[tokio::test]
async fn an_unreachable_ledger_sends_nothing() {
    let (mock, e, _) = with_ledger(Err("connection refused".into())).await;
    let out = e.extract(&queue(Uuid::now_v7(), "need water")).await;
    assert_eq!(out.extraction.status, ExtractionStatus::Failed);
    assert_eq!(mock.count(), 0);
}

/// An answer store in memory; `fail` makes it unreachable.
#[derive(Debug, Default)]
struct MemoryStore {
    answers: Mutex<std::collections::HashMap<String, siaga_llm::CachedAnswer<Value>>>,
    fail: std::sync::atomic::AtomicBool,
}

#[async_trait::async_trait]
impl siaga_llm::store::AnswerStore for MemoryStore {
    async fn get(&self, key: &str) -> Result<Option<siaga_llm::CachedAnswer<Value>>, String> {
        if self.fail.load(Ordering::SeqCst) {
            return Err("connection refused".into());
        }
        Ok(self.answers.lock().expect("lock").get(key).cloned())
    }

    async fn put(&self, key: &str, answer: &siaga_llm::CachedAnswer<Value>) -> Result<(), String> {
        if self.fail.load(Ordering::SeqCst) {
            return Err("connection refused".into());
        }
        let mut answers = self.answers.lock().expect("lock");
        answers.insert(key.to_string(), answer.clone());
        Ok(())
    }
}

fn with_store(url: &str, store: Arc<MemoryStore>) -> LlmExtractor {
    LlmExtractor::with_clock(config(url), Arc::new(clock())).with_store(store)
}

#[tokio::test]
async fn a_stored_answer_survives_a_restart() {
    let (mock, url) = serve().await;
    let store = Arc::new(MemoryStore::default());
    let text = "two adults on a roof";
    let first = with_store(&url, store.clone());
    let live = first.extract(&queue(Uuid::now_v7(), text)).await;
    assert_eq!(live.extraction.origin, Origin::Live);

    // A new process: empty memory, the same store.
    let second = with_store(&url, store.clone());
    let run = Uuid::now_v7();
    let again = request(run, text, ExtractPurpose::Promotion);
    let cached = second.extract(&again).await;
    assert_eq!(mock.count(), 1, "the second process sends nothing");
    assert_eq!(cached.extraction.origin, Origin::Cache);
    assert_eq!(cached.extraction.summary, live.extraction.summary);
    assert_eq!(cached.usage, None);
    assert!(cached.promote, "the emergency verdict is kept");

    // A simulated outage is not answered from the store.
    second.set_mode(run, LlmMode::SimulatedDown);
    let down = second.extract(&again).await;
    assert_eq!(down.extraction.status, ExtractionStatus::Breaker);
}

#[tokio::test]
async fn an_unreachable_store_still_asks_the_model() {
    let (mock, url) = serve().await;
    let store = Arc::new(MemoryStore::default());
    store.fail.store(true, Ordering::SeqCst);
    let e = with_store(&url, store);
    let out = e.extract(&queue(Uuid::now_v7(), "need water")).await;
    assert_eq!(out.extraction.status, ExtractionStatus::Ok);
    assert_eq!(out.extraction.origin, Origin::Live);
    assert_eq!(mock.count(), 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_same_text_at_once_is_asked_once() {
    let (mock, e, _) = setup(None).await;
    *mock.default_delay.lock().expect("lock") = Duration::from_millis(150);
    let run = Uuid::now_v7();
    let tasks: Vec<_> = (0..3)
        .map(|_| {
            let e = e.clone();
            tokio::spawn(async move { e.extract(&queue(run, "Same words, three workers")).await })
        })
        .collect();
    let mut origins = Vec::new();
    for t in tasks {
        let out = t.await.expect("join");
        assert_eq!(out.extraction.status, ExtractionStatus::Ok);
        origins.push(out.extraction.origin);
    }
    assert_eq!(mock.count(), 1);
    assert_eq!(origins.iter().filter(|o| **o == Origin::Live).count(), 1);
    assert_eq!(origins.iter().filter(|o| **o == Origin::Cache).count(), 2);
}

#[tokio::test]
async fn a_request_that_may_not_call_serves_the_cache_only() {
    let (mock, e, _) = setup(None).await;
    let run = Uuid::now_v7();
    let mut stopped = queue(run, "Water rising at the school");
    stopped.may_call = false;
    let out = e.extract(&stopped).await;
    assert_eq!(out.extraction.status, ExtractionStatus::Quota);
    assert_eq!(mock.count(), 0);
    // Once answered for a live run, the same text is served to the stopped one from the cache.
    assert_eq!(
        e.extract(&queue(Uuid::now_v7(), "Water rising at the school"))
            .await
            .extraction
            .status,
        ExtractionStatus::Ok
    );
    let out = e.extract(&stopped).await;
    assert_eq!(out.extraction.status, ExtractionStatus::Ok);
    assert_eq!(out.extraction.origin, Origin::Cache);
    assert_eq!(mock.count(), 1);
}

#[tokio::test]
async fn a_shutdown_ends_the_wait_for_a_slot_before_any_quota_is_taken() {
    let (mock, url) = serve().await;
    let mut c = config(&url);
    c.limits = Limits {
        per_minute: 1,
        per_run: 10,
        ..Limits::default()
    };
    let token = tokio_util::sync::CancellationToken::new();
    let e = LlmExtractor::with_clock(c, Arc::new(clock())).with_shutdown(token.clone());
    let run = Uuid::now_v7();
    assert_eq!(
        e.extract(&queue(run, "first")).await.extraction.status,
        ExtractionStatus::Ok
    );
    assert_eq!(e.state(run).quota_left, Some(9));
    token.cancel();
    // The minute window is full: the second request would wait, but the server is stopping. It is
    // deferred, not failed: the job runs again after the restart.
    let out = e.extract(&queue(run, "second")).await;
    assert!(out.deferred);
    assert_eq!(mock.count(), 1);
    assert_eq!(e.state(run).quota_left, Some(9));
}

#[tokio::test]
async fn a_stopping_server_starts_no_new_call() {
    let (mock, url) = serve().await;
    let token = tokio_util::sync::CancellationToken::new();
    let e = LlmExtractor::with_clock(config(&url), Arc::new(clock())).with_shutdown(token.clone());
    let run = Uuid::now_v7();
    let left = e.state(run).quota_left;
    token.cancel();
    // Its next steps would keep the server from stopping, and one cut off is paid for twice.
    let out = e.extract(&queue(run, "family trapped on the roof")).await;
    assert!(out.deferred);
    let reply = e.agent_turn(&turn(run, &["family trapped on the roof"])).await;
    assert!(matches!(reply, AgentReply::Deferred), "{reply:?}");
    assert_eq!((mock.count(), e.state(run).quota_left), (0, left));
}

#[tokio::test]
async fn a_spent_quota_is_refused_at_once_without_waiting_for_a_slot() {
    let limits = Limits {
        per_minute: 1,
        per_run: 1,
        ..Limits::default()
    };
    let (mock, e, clock) = setup(Some(limits)).await;
    let run = Uuid::now_v7();
    assert_eq!(
        e.extract(&queue(run, "first")).await.extraction.status,
        ExtractionStatus::Ok
    );
    let before = clock.now();
    // The run's one request is spent and the minute window is full: refused now, no slot taken.
    let out = e.extract(&queue(run, "second")).await;
    assert_eq!(out.extraction.status, ExtractionStatus::Quota);
    assert_eq!(clock.now(), before, "a refusal must not wait for a minute slot");
    // Another run still gets the next slot as soon as it frees.
    assert_eq!(
        e.extract(&queue(Uuid::now_v7(), "third")).await.extraction.status,
        ExtractionStatus::Ok
    );
    assert_eq!(mock.count(), 2);
}

/// A clock whose sleepers wait until the test moves the time on, so a request can be watched while
/// it waits for its minute slot.
#[derive(Debug, Clone)]
struct HeldClock {
    time: ManualClock,
    asleep: Arc<AtomicUsize>,
    wake: Arc<tokio::sync::Notify>,
}

#[async_trait::async_trait]
impl Clock for HeldClock {
    fn now(&self) -> chrono::DateTime<chrono::Utc> {
        self.time.now()
    }

    async fn sleep(&self, _duration: Duration) {
        let woken = self.wake.notified();
        self.asleep.fetch_add(1, Ordering::SeqCst);
        woken.await;
    }
}

#[tokio::test]
async fn a_request_waiting_for_a_slot_has_its_quota_spoken_for() {
    let (run, other) = (Uuid::now_v7(), Uuid::now_v7());
    // Two slots a minute, and three requests for the run, then for the day.
    for (per_run, per_day, fourth) in [(3, 50, run), (50, 3, other)] {
        let (mock, url) = serve().await;
        let mut c = config(&url);
        c.limits = Limits {
            per_minute: 2,
            per_run,
            per_day,
            ..Limits::default()
        };
        let clock = HeldClock {
            time: clock(),
            asleep: Arc::default(),
            wake: Arc::default(),
        };
        let e = Arc::new(LlmExtractor::with_clock(c, Arc::new(clock.clone())));
        for text in ["first", "second"] {
            assert_eq!(
                e.extract(&queue(run, text)).await.extraction.status,
                ExtractionStatus::Ok
            );
        }
        let third = tokio::spawn({
            let e = e.clone();
            async move { e.extract(&queue(run, "third")).await }
        });
        tokio::time::timeout(Duration::from_secs(5), async {
            while clock.asleep.load(Ordering::SeqCst) == 0 {
                tokio::task::yield_now().await;
            }
        })
        .await
        .expect("the third waits for the next minute");
        // The third will spend the last request, so the fourth hears "quota" now, not in a minute.
        let refused = tokio::time::timeout(Duration::from_secs(1), e.extract(&queue(fourth, "fourth")))
            .await
            .expect("the fourth is refused without waiting");
        assert_eq!(refused.extraction.status, ExtractionStatus::Quota);
        // Nothing is spent yet: the breaker stays closed until the day's last request is sent.
        assert_eq!(e.state(run).quota_left, Some(1));
        assert_eq!(e.state(run).breaker, Breaker::Closed);

        clock.time.advance(Duration::from_secs(60));
        clock.wake.notify_waiters();
        assert_eq!(third.await.expect("join").extraction.status, ExtractionStatus::Ok);
        assert_eq!(mock.count(), 3);
        assert_eq!(e.state(run).quota_left, Some(0));
    }
}

/// Gemini first, then Groq, both played by one mock server.
async fn two_providers(limits: Option<Limits>) -> (Arc<Mock>, LlmExtractor, ManualClock) {
    let (mock, url) = serve().await;
    let mut c = config(&url);
    c.routes = vec![
        route(Provider::Gemini, &url, "gemini-key", "gemini-mock"),
        route(Provider::Groq, &url, "groq-key", "groq-mock"),
    ];
    if let Some(l) = limits {
        c.limits = l;
    }
    let clock = clock();
    let e = LlmExtractor::with_clock(c, Arc::new(clock.clone()));
    (mock, e, clock)
}

/// Adaption's 402 for an account without credits.
fn no_credits() -> Reply {
    error(402, "Insufficient credits")
}

/// Gemini's 429 for a spent daily quota: the window is in the violated quota's id.
fn gemini_daily() -> Reply {
    Reply {
        status: 429,
        body: json!([{ "error": {
            "code": 429,
            "message": "You exceeded your current quota, please check your plan and billing details.",
            "status": "RESOURCE_EXHAUSTED",
            "details": [{
                "@type": "type.googleapis.com/google.rpc.QuotaFailure",
                "violations": [{ "quotaId": "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }]
            }]
        }}]),
        delay: Duration::ZERO,
    }
}

fn groq_daily() -> Reply {
    error(
        429,
        "Rate limit reached for model `groq-mock` in organization `org_1` service tier `on_demand` \
         on requests per day (RPD): Limit 1000, Used 1000, Requested 1.",
    )
}

#[tokio::test]
async fn a_rate_limited_provider_hands_the_request_to_the_next() {
    let (mock, e, _) = two_providers(None).await;
    mock.push([error(429, "Resource has been exhausted (e.g. check quota).")]);
    let out = e.extract(&queue(Uuid::now_v7(), "x")).await;
    assert_eq!(out.extraction.status, ExtractionStatus::Ok);
    assert_eq!(mock.body(0)["model"], "gemini-mock");
    assert_eq!(mock.body(1)["model"], "groq-mock");
    assert_eq!(
        mock.header(0, "authorization").as_deref(),
        Some("Bearer gemini-key")
    );
    assert_eq!(
        mock.header(1, "authorization").as_deref(),
        Some("Bearer groq-key")
    );
    assert_eq!(mock.body(0)["reasoning_effort"], "minimal");
    assert_eq!(mock.body(1)["reasoning_effort"], "low");
    // OpenRouter's attribution headers go to OpenRouter only.
    assert_eq!(mock.header(0, "x-title"), None);
    assert_eq!(mock.header(1, "http-referer"), None);
    // The next message starts at Gemini again.
    e.extract(&queue(Uuid::now_v7(), "y")).await;
    assert_eq!(mock.body(2)["model"], "gemini-mock");
}

#[tokio::test]
async fn a_provider_out_of_daily_quota_sits_out_while_the_next_answers() {
    let (mock, e, clock) = two_providers(None).await;
    let run = Uuid::now_v7();
    mock.push([gemini_daily()]);
    assert_eq!(
        e.extract(&queue(run, "a")).await.extraction.status,
        ExtractionStatus::Ok
    );
    assert_eq!(mock.body(1)["model"], "groq-mock");
    assert_eq!(e.state(run).breaker, Breaker::Closed, "Groq still answers");
    assert_eq!(
        e.extract(&queue(run, "b")).await.extraction.status,
        ExtractionStatus::Ok
    );
    assert_eq!(mock.body(2)["model"], "groq-mock", "Gemini sits out");
    clock.advance(Duration::from_secs(3601));
    assert_eq!(
        e.extract(&queue(run, "c")).await.extraction.status,
        ExtractionStatus::Ok
    );
    assert_eq!(mock.body(3)["model"], "gemini-mock", "asked again after an hour");
}

#[tokio::test]
async fn a_provider_out_of_credits_sits_out_while_the_next_answers() {
    let (mock, url) = serve().await;
    let mut c = config(&url);
    c.routes = vec![
        route(Provider::Adaption, &url, "adaption-key", "adaption-mock"),
        route(Provider::Gemini, &url, "gemini-key", "gemini-mock"),
    ];
    let clock = clock();
    let e = LlmExtractor::with_clock(c, Arc::new(clock.clone()));
    let run = Uuid::now_v7();
    mock.push([no_credits()]);
    assert_eq!(
        e.extract(&queue(run, "a")).await.extraction.status,
        ExtractionStatus::Ok
    );
    assert_eq!(mock.body(0)["model"], "adaption-mock");
    assert_eq!(
        mock.header(0, "authorization").as_deref(),
        Some("Bearer adaption-key")
    );
    assert_eq!(mock.body(1)["model"], "gemini-mock");
    e.extract(&queue(run, "b")).await;
    assert_eq!(mock.count(), 3, "one request, not a second try without credits");
    assert_eq!(mock.body(2)["model"], "gemini-mock");
    clock.advance(Duration::from_secs(3601));
    e.extract(&queue(run, "c")).await;
    assert_eq!(
        mock.body(3)["model"],
        "adaption-mock",
        "asked again after an hour"
    );
}

#[tokio::test]
async fn when_every_provider_is_out_of_quota_nothing_more_is_sent() {
    let (mock, e, _) = two_providers(None).await;
    let run = Uuid::now_v7();
    mock.push([gemini_daily(), groq_daily()]);
    assert_eq!(
        e.extract(&queue(run, "a")).await.extraction.status,
        ExtractionStatus::Quota
    );
    let state = e.state(run);
    assert_eq!(
        (state.breaker, state.reason),
        (Breaker::Open, Some(BreakerReason::Quota))
    );
    assert_eq!(
        state.resets_at,
        Some("2026-12-05T11:00:00Z".parse().expect("time"))
    );
    assert_eq!(
        e.extract(&queue(run, "b")).await.extraction.status,
        ExtractionStatus::Quota
    );
    assert_eq!(mock.count(), 2);
}

#[tokio::test]
async fn a_refused_key_sits_its_provider_out_and_the_next_answers() {
    let (mock, e, clock) = two_providers(None).await;
    let run = Uuid::now_v7();
    mock.push([error(401, "API key not valid. Please pass a valid API key.")]);
    assert_eq!(
        e.extract(&queue(run, "a")).await.extraction.status,
        ExtractionStatus::Ok
    );
    assert_eq!(e.state(run).breaker, Breaker::Closed);
    e.extract(&queue(run, "b")).await;
    assert_eq!(mock.body(2)["model"], "groq-mock");
    clock.advance(Duration::from_secs(601));
    e.extract(&queue(run, "c")).await;
    assert_eq!(
        mock.body(3)["model"],
        "gemini-mock",
        "asked again after the cooldown"
    );
}

#[tokio::test]
async fn a_failing_provider_opens_its_own_breaker_and_the_next_keeps_answering() {
    let limits = Limits {
        per_run: 100,
        ..Limits::default()
    };
    let (mock, e, _) = two_providers(Some(limits)).await;
    let run = Uuid::now_v7();
    // Gemini fails a try and a retry per message while Groq answers; its fifth failure in a row,
    // in the third message, opens Gemini's breaker.
    let down = || error(503, "down");
    mock.push([down(), down(), ok(), down(), down(), ok(), down(), ok()]);
    for text in ["a", "b", "c"] {
        assert_eq!(
            e.extract(&queue(run, text)).await.extraction.status,
            ExtractionStatus::Ok
        );
    }
    assert_eq!(mock.count(), 8);
    assert_eq!(e.state(run).breaker, Breaker::Closed, "Groq still answers");
    assert_eq!(
        e.extract(&queue(run, "d")).await.extraction.status,
        ExtractionStatus::Ok
    );
    assert_eq!(mock.count(), 9);
    assert_eq!(mock.body(8)["model"], "groq-mock", "Gemini's breaker is open");
}

#[tokio::test]
async fn a_rejected_request_goes_to_another_provider() {
    let (mock, e, _) = two_providers(None).await;
    mock.push([error(400, "Invalid value at 'reasoning_effort'")]);
    let out = e.extract(&queue(Uuid::now_v7(), "x")).await;
    assert_eq!(out.extraction.status, ExtractionStatus::Ok);
    assert_eq!(mock.count(), 2);
    assert_eq!(mock.body(1)["model"], "groq-mock");
}

#[tokio::test]
async fn a_provider_that_refuses_json_mode_too_hands_every_text_to_the_next() {
    let (mock, e, _) = two_providers(None).await;
    let refused = error(400, "response_format is not supported by this model");
    mock.push([refused.clone(), refused.clone(), ok(), refused]);
    let run = Uuid::now_v7();
    let first = e.extract(&queue(run, "x")).await;
    assert_eq!(first.extraction.status, ExtractionStatus::Ok);
    assert_eq!(mock.body(2)["model"], "groq-mock");
    let second = e.extract(&queue(run, "y")).await;
    assert_eq!(second.extraction.status, ExtractionStatus::Ok);
    assert_eq!(mock.body(3)["model"], "gemini-mock");
    assert_eq!(mock.body(4)["model"], "groq-mock");
}

const SEARCH: &str = r#"{"about":"Aluva is also written Alwaye.","action":"search","evidence":[],"needs":[],"people":null,"place":"","summary":"","team":"none","words":["Alwaye","Kadungalloor"]}"#;
const DRAFT: &str = r#"{"about":"A family on a roof.","action":"draft","evidence":[{"report":1,"quote":"family trapped on the roof"}],"needs":["rescue"],"people":null,"place":"Aluva","summary":"Boat rescue for a family on a roof in Aluva.","team":"sar","words":[]}"#;

fn turn(run: Uuid, texts: &[&str]) -> AgentTurn {
    AgentTurn {
        run_id: run,
        case: Case {
            place: "Aluva".into(),
            reports: texts
                .iter()
                .map(|text| Report {
                    message_id: Uuid::now_v7(),
                    text: (*text).to_owned(),
                    urgent: true,
                    found: Found::Incident,
                })
                .collect(),
            searches_left: 2,
            sent_back: None,
        },
        may_call: true,
    }
}

#[tokio::test]
async fn the_agent_asks_its_own_question() {
    let (mock, e, _) = setup(None).await;
    mock.push([ok_content(SEARCH), ok_content(DRAFT)]);
    let run = Uuid::now_v7();
    let reply = e.agent_turn(&turn(run, &["family trapped on the roof"])).await;
    let AgentReply::Step {
        step,
        model,
        origin,
        usage,
    } = reply
    else {
        panic!("{reply:?}");
    };
    assert_eq!(
        step,
        AgentStep::Search {
            why: "Aluva is also written Alwaye.".into(),
            words: vec!["Alwaye".into(), "Kadungalloor".into()],
        }
    );
    assert_eq!((model.as_str(), origin), ("mock/model:free", Origin::Live));
    assert_eq!(usage.map(|u| u.prompt_tokens), Some(120));

    let body = mock.body(0);
    assert_eq!(body["response_format"]["json_schema"]["name"], "incident_step");
    assert_eq!(body["response_format"]["json_schema"]["strict"], true);
    assert_eq!(body["max_tokens"], 1024);
    let asked = body["messages"][1]["content"].as_str().expect("user turn");
    assert!(
        asked.contains("Aluva") && asked.contains("family trapped on the roof"),
        "{asked}"
    );

    let next = e
        .agent_turn(&turn(run, &["family trapped on the roof", "Alwaye: 9 on a roof"]))
        .await;
    let AgentReply::Step {
        step: AgentStep::Draft(draft),
        ..
    } = next
    else {
        panic!("{next:?}");
    };
    assert_eq!(draft.summary, "Boat rescue for a family on a roof in Aluva.");
}

#[tokio::test]
async fn the_agents_answers_are_cached_by_question() {
    let (mock, url) = serve().await;
    mock.push([ok_content(DRAFT), ok_content(SEARCH)]);
    let store = Arc::new(MemoryStore::default());
    let first = with_store(&url, store.clone());
    let origin = |reply| match reply {
        AgentReply::Step { origin, step, .. } => (origin, matches!(step, AgentStep::Draft(_))),
        other => panic!("{other:?}"),
    };
    let texts = ["family trapped on the roof"];
    assert_eq!(
        origin(first.agent_turn(&turn(Uuid::now_v7(), &texts)).await),
        (Origin::Live, true)
    );
    // Another run asks the same thing, in this process and after a restart. A stopped run may too.
    let mut same = turn(Uuid::now_v7(), &texts);
    same.may_call = false;
    assert_eq!(origin(first.agent_turn(&same).await), (Origin::Cache, true));
    let second = with_store(&url, store);
    assert_eq!(origin(second.agent_turn(&same).await), (Origin::Cache, true));
    assert_eq!(mock.count(), 1);
    // One more report is another question.
    let more = turn(Uuid::now_v7(), &[texts[0], "and a second family"]);
    assert_eq!(origin(second.agent_turn(&more).await), (Origin::Live, false));
    assert_eq!(mock.count(), 2);
}

#[tokio::test]
async fn a_review_is_a_question_of_its_own_and_is_asked_once() {
    let (mock, url) = serve().await;
    let store = Arc::new(MemoryStore::default());
    let e = with_store(&url, store.clone());
    let case = turn(
        Uuid::now_v7(),
        &["family trapped on the roof", "no food in the camp"],
    );
    let draft = |summary: &str| DraftAnswer {
        team: DemoRole::Sar,
        summary: summary.into(),
        needs: vec![Need::Rescue],
        people: None,
        place: "Aluva".into(),
        evidence: vec![Citation {
            report: 1,
            quote: "family trapped on the roof".into(),
        }],
    };
    mock.push([
        ok_content(r#"{"about":"Leave the camp to another team.","objection":"two_jobs"}"#),
        ok_content(r#"{"about":"One boat, one roof.","objection":"none"}"#),
    ]);
    let review = |objection, why: &str, origin| {
        let review = Review {
            objection,
            why: why.into(),
        };
        (review, origin)
    };
    let said = |reply| match reply {
        AgentReply::Step { step, origin, .. } => (step, origin),
        other => panic!("{other:?}"),
    };
    let both = draft("Boat for a family and food for the camp.");
    let objected = Some(Objection::TwoJobs);
    assert_eq!(
        said(e.review(&case, &both).await),
        review(objected, "Leave the camp to another team.", Origin::Live)
    );
    let body = mock.body(0);
    assert_eq!(body["response_format"]["json_schema"]["name"], "draft_review");
    let asked = body["messages"].to_string();
    assert!(
        asked.contains("no food in the camp") && asked.contains("food for the camp"),
        "{asked}"
    );

    // The same draft again, here and after a restart; a corrected one is another question.
    let after = with_store(&url, store);
    for again in [&e, &after] {
        assert_eq!(
            said(again.review(&case, &both).await),
            review(objected, "Leave the camp to another team.", Origin::Cache)
        );
    }
    assert_eq!(
        said(after.review(&case, &draft("Boat for a family.")).await),
        review(None, "One boat, one roof.", Origin::Live)
    );
    assert_eq!(mock.count(), 2);
    let mut stopped = turn(case.run_id, &["another family"]);
    stopped.may_call = false;
    assert_eq!(
        after.review(&stopped, &both).await,
        AgentReply::Unavailable(ExtractionStatus::Quota)
    );
}

#[tokio::test]
async fn an_unusable_agent_answer_is_repaired_once() {
    let (mock, e, _) = setup(None).await;
    mock.push([ok_content(r#"{"action":"search","words":[]}"#), ok_content(DRAFT)]);
    let run = Uuid::now_v7();
    let reply = e.agent_turn(&turn(run, &["family trapped on the roof"])).await;
    assert!(
        matches!(
            reply,
            AgentReply::Step {
                step: AgentStep::Draft(_),
                ..
            }
        ),
        "{reply:?}"
    );
    let repair = mock.body(1)["messages"][3]["content"].to_string();
    assert!(repair.contains("about, action, evidence"), "{repair}");

    mock.push([ok_content("no"), ok_content("still no")]);
    let reply = e.agent_turn(&turn(run, &["another family"])).await;
    assert_eq!(reply, AgentReply::Unavailable(ExtractionStatus::Failed));
}

#[tokio::test]
async fn every_call_is_counted_and_every_correction_with_its_reason() {
    let recorder = PrometheusBuilder::new().build_recorder();
    let _counting = metrics::set_default_local_recorder(&recorder);
    let (mock, e, _) = setup(None).await;
    // An answer that stopped at the token limit of the agent's question.
    let cut = |content: String| {
        let mut reply = ok_content(&content);
        reply.body["usage"]["completion_tokens"] = json!(1024);
        reply
    };
    let run = Uuid::now_v7();
    for (first, text) in [
        (ok_content("no"), "a family on a roof"),
        (
            cut(format!(r#"{{"about":"{}"#, "because ".repeat(500))),
            "a second family",
        ),
        (
            cut(format!(r#"{{"about":"Boats."{}"#, " ".repeat(4000))),
            "a third family",
        ),
    ] {
        mock.push([first, ok_content(DRAFT)]);
        let reply = e.agent_turn(&turn(run, &[text])).await;
        assert!(matches!(reply, AgentReply::Step { .. }), "{reply:?}");
    }
    let counted = recorder.handle().render();
    for line in [
        "siaga_llm_calls_total 6",
        r#"siaga_llm_corrections_total{why="invalid"} 1"#,
        r#"siaga_llm_corrections_total{why="cut"} 1"#,
        r#"siaga_llm_corrections_total{why="blanks"} 1"#,
    ] {
        assert!(counted.lines().any(|l| l == line), "{line} is not in\n{counted}");
    }
}

#[tokio::test]
async fn extraction_leaves_calls_for_the_agent_and_for_typed_messages() {
    let limits = Limits {
        per_run: 5,
        agent_reserve: 3,
        ..Limits::default()
    };
    let (mock, e, _) = setup(Some(limits)).await;
    let run = Uuid::now_v7();
    let mut statuses = Vec::new();
    for i in 0..3 {
        statuses.push(e.extract(&queue(run, &format!("m{i}"))).await.extraction.status);
    }
    assert_eq!(
        statuses,
        [
            ExtractionStatus::Ok,
            ExtractionStatus::Ok,
            ExtractionStatus::Quota
        ]
    );
    let typed = ExtractRequest {
        typed: true,
        ..queue(run, "typed by a person")
    };
    assert_eq!(e.extract(&typed).await.extraction.status, ExtractionStatus::Ok);
    mock.push([ok_content(DRAFT), ok_content(DRAFT)]);
    for (text, answered) in [("a", true), ("b", true), ("c", false)] {
        let reply = e.agent_turn(&turn(run, &[text])).await;
        assert_eq!(
            matches!(reply, AgentReply::Step { .. }),
            answered,
            "{text}: {reply:?}"
        );
        assert!(answered || reply == AgentReply::Unavailable(ExtractionStatus::Quota));
    }
    assert_eq!(mock.count(), 5);
}

#[tokio::test]
async fn a_ledger_that_refuses_extraction_still_serves_the_agent() {
    /// Counts in one number; this process starts knowing nothing of it.
    #[derive(Debug)]
    struct Shared(std::sync::atomic::AtomicU64);
    #[async_trait::async_trait]
    impl siaga_llm::ledger::QuotaLedger for Shared {
        async fn take(
            &self,
            _run: Uuid,
            _day: chrono::NaiveDate,
            per_run: u64,
            _per_day: u64,
        ) -> Result<Result<siaga_llm::ledger::Taken, siaga_llm::ledger::Refused>, String> {
            if self.0.load(Ordering::SeqCst) >= per_run {
                return Ok(Err(siaga_llm::ledger::Refused::Run));
            }
            let used = self.0.fetch_add(1, Ordering::SeqCst) + 1;
            Ok(Ok(siaga_llm::ledger::Taken {
                run_used: used,
                day_used: used,
            }))
        }
    }
    let (mock, url) = serve().await;
    let mut c = config(&url);
    c.limits = Limits {
        per_run: 5,
        agent_reserve: 3,
        ..Limits::default()
    };
    let e = LlmExtractor::with_clock(c, Arc::new(clock())).with_ledger(Arc::new(Shared(2.into())));
    let run = Uuid::now_v7();
    assert_eq!(
        e.extract(&queue(run, "m")).await.extraction.status,
        ExtractionStatus::Quota
    );
    assert_eq!(e.state(run).quota_left, Some(3));
    mock.push([ok_content(DRAFT)]);
    let reply = e.agent_turn(&turn(run, &["family trapped on the roof"])).await;
    assert!(matches!(reply, AgentReply::Step { .. }), "{reply:?}");
}

#[tokio::test]
async fn without_a_model_the_agent_is_told_why() {
    let (mock, e, _) = setup(None).await;
    let run = Uuid::now_v7();
    let mut ask = turn(run, &["family trapped on the roof"]);
    ask.may_call = false;
    assert_eq!(
        e.agent_turn(&ask).await,
        AgentReply::Unavailable(ExtractionStatus::Quota)
    );
    e.set_mode(run, LlmMode::SimulatedDown);
    ask.may_call = true;
    assert_eq!(
        e.agent_turn(&ask).await,
        AgentReply::Unavailable(ExtractionStatus::Breaker)
    );
    assert_eq!(mock.count(), 0);
}

#[test]
fn a_run_keeps_calls_back_for_the_agent() {
    let reserve = |per_run: &str| {
        let per_run = per_run.to_owned();
        LlmConfig::from_vars(move |name| (name == "SIAGA_LLM_PER_RUN").then(|| per_run.clone()))
            .limits
            .agent_reserve
    };
    assert_eq!(
        (reserve("20"), reserve("5"), reserve("100"), reserve("1")),
        (12, 3, 12, 0)
    );
}
