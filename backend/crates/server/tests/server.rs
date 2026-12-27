//! End-to-end tests against Postgres (see `common` for how the database is chosen).

#![allow(clippy::unwrap_used)]

mod common;

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::Duration;

use async_trait::async_trait;
use axum::body::Body;
use axum::http::{HeaderValue, Request, StatusCode};
use common::{Options, count, eventually, get, ingest_body, ingest_request, json_request, new_run, send};
use siaga_contract::{
    ActionApplied, Card, GuaranteeUpdated, LlmMode, LlmState, MessageDetail, Origin, QueueSnapshot, Run,
    RunList, SummaryPage,
};
use siaga_core::{ExtractOutcome, ExtractRequest, Extractor};
use siaga_llm::{LlmConfig, LlmExtractor, Provider, Route};
use siaga_server::catalog::Catalog;
use siaga_server::dev::{HashEmbedder, OffExtractor};
use siaga_server::{Workers, gate_worker, maintenance, spawn_workers};
use tower::ServiceExt;
use tracing_subscriber::prelude::*;
use uuid::Uuid;

macro_rules! app {
    ($options:expr) => {
        match common::app($options).await {
            Some(app) => app,
            None => return,
        }
    };
    () => {
        app!(Options::default())
    };
}

fn only_gate(n: usize) -> Workers {
    Workers {
        gate: n,
        extract: 0,
        cluster: false,
        replay: false,
        tickers: false,
        listener: false,
    }
}

const DECISIONS: &str = "SELECT count(*) FROM decisions WHERE run_id = $1";
const MESSAGES: &str = "SELECT count(*) FROM messages WHERE run_id = $1";
const DECIDED_EVENTS: &str = "SELECT count(*) FROM run_events WHERE run_id = $1 AND kind = 'message.decided'";
const EXTRACTED: &str = "SELECT count(*) FROM extractions WHERE run_id = $1";

#[tokio::test]
async fn runs_are_created_controlled_and_limited_to_five() {
    let app = app!();
    let reply = common::create_run(&app, serde_json::json!({ "event": common::event_id() })).await;
    assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.body);
    let run: Run = serde_json::from_value(reply.body.clone()).unwrap();
    assert_eq!(
        reply.headers.get("location").unwrap(),
        &format!("/v1/runs/{}", run.id)
    );
    assert_eq!(run.speed, 60.0);
    assert_eq!(run.alpha.value(), 0.05);
    assert_eq!(run.audit_rate, 0.03);
    assert!(run.expires_at - run.created_at == chrono::Duration::hours(24));

    // Pause and resume are idempotent; a stopped run refuses both and frees its slot.
    let r = app.router();
    let pause = send(
        r.clone(),
        json_request(
            "POST",
            &format!("/v1/runs/{}/pause", run.id),
            &serde_json::json!({}),
        ),
    )
    .await;
    assert_eq!(pause.body["status"], "paused");
    let pause = send(
        r.clone(),
        json_request(
            "POST",
            &format!("/v1/runs/{}/pause", run.id),
            &serde_json::json!({}),
        ),
    )
    .await;
    assert_eq!(pause.status, StatusCode::OK);
    let resume = send(
        r.clone(),
        json_request(
            "POST",
            &format!("/v1/runs/{}/resume", run.id),
            &serde_json::json!({}),
        ),
    )
    .await;
    assert_eq!(resume.body["status"], "playing");

    for _ in 0..4 {
        new_run(&app, true).await;
    }
    let sixth = common::create_run(&app, serde_json::json!({ "event": common::event_id() })).await;
    assert_eq!(sixth.status, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(sixth.body["code"], "too_many_runs");
    let retry: u64 = sixth
        .headers
        .get("retry-after")
        .unwrap()
        .to_str()
        .unwrap()
        .parse()
        .unwrap();
    assert!(retry >= 1);
    assert_eq!(sixth.body["retry_after_s"], retry);

    let stop = send(
        r.clone(),
        json_request(
            "POST",
            &format!("/v1/runs/{}/stop", run.id),
            &serde_json::json!({}),
        ),
    )
    .await;
    assert_eq!(stop.body["status"], "stopped");
    let again = send(
        r.clone(),
        json_request(
            "POST",
            &format!("/v1/runs/{}/resume", run.id),
            &serde_json::json!({}),
        ),
    )
    .await;
    assert_eq!(again.status, StatusCode::CONFLICT);
    let seventh = common::create_run(&app, serde_json::json!({ "event": common::event_id() })).await;
    assert_eq!(seventh.status, StatusCode::CREATED);

    // Validation.
    let bad_speed = common::create_run(
        &app,
        serde_json::json!({ "event": common::event_id(), "speed": 601 }),
    )
    .await;
    assert_eq!(bad_speed.status, StatusCode::BAD_REQUEST);
    let unknown = common::create_run(&app, serde_json::json!({ "event": "nope" })).await;
    assert_eq!(unknown.status, StatusCode::NOT_FOUND);
    let missing = send(r.clone(), get(&format!("/v1/runs/{}", Uuid::now_v7()))).await;
    assert_eq!(missing.status, StatusCode::NOT_FOUND);
    let audit = count(
        &app.state,
        "SELECT count(*) FROM audit_log WHERE run_id = $1",
        run.id,
    )
    .await;
    assert!(audit >= 4, "every control is in the audit log");
}

#[tokio::test]
async fn an_alpha_that_is_not_certifiable_is_refused() {
    let catalog = common::catalog(1000.0, |c| {
        for e in &mut c.entries {
            if e.alpha == siaga_contract::Alpha::Two {
                e.certifiable = false;
                e.tau = None;
                e.k = None;
                e.ucb = None;
                e.reason = Some("too few calibration positives".into());
            }
        }
    });
    let app = app!(Options {
        catalog,
        ..Options::default()
    });
    let create = common::create_run(
        &app,
        serde_json::json!({ "event": common::event_id(), "alpha": 0.02 }),
    )
    .await;
    assert_eq!(create.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(create.body["message"].as_str().unwrap().contains("too few"));
    let run = new_run(&app, true).await;
    let put = send(
        app.router(),
        json_request(
            "PUT",
            &format!("/v1/runs/{run}/alpha"),
            &serde_json::json!({ "alpha": 0.02 }),
        ),
    )
    .await;
    assert_eq!(put.status, StatusCode::UNPROCESSABLE_ENTITY);
}

#[tokio::test]
async fn ingest_dedups_limits_and_queues_for_the_gate() {
    let app = app!();
    let run = new_run(&app, true).await;
    let body = ingest_body(
        run,
        &[
            "need water at the school",
            "bridge closed",
            "need water at the school",
        ],
    );
    let reply = send(app.router(), ingest_request(&body)).await;
    assert_eq!(reply.status, StatusCode::ACCEPTED, "{}", reply.body);
    // The third message differs in sent_at, so it is not a duplicate.
    assert_eq!(reply.body["accepted"], 3);
    let again = send(app.router(), ingest_request(&body)).await;
    assert_eq!(again.body["accepted"], 0);
    assert_eq!(again.body["duplicates"], 3);
    assert_eq!(
        again.body["ids"], reply.body["ids"],
        "duplicates map to the stored ids"
    );
    assert_eq!(count(&app.state, MESSAGES, run).await, 3);
    assert_eq!(
        count(
            &app.state,
            "SELECT count(*) FROM jobs WHERE run_id = $1 AND kind = 'gate'",
            run
        )
        .await,
        3
    );

    // A duplicate inside one batch, and an external id seen before.
    let same = serde_json::json!({ "messages": [
        { "run_id": run, "source": "sms", "external_id": "a1", "text": "help", "sent_at": "2026-12-05T10:00:00Z" },
        { "run_id": run, "source": "sms", "external_id": "a1", "text": "help", "sent_at": "2026-12-05T10:00:00Z" },
        { "run_id": run, "source": "sms", "external_id": "a1", "text": "help (retry)", "sent_at": "2026-12-05T10:00:05Z" },
    ]});
    let reply = send(app.router(), ingest_request(&same)).await;
    assert_eq!(reply.body["accepted"], 1);
    assert_eq!(reply.body["duplicates"], 2);
    let ids = reply.body["ids"].as_array().unwrap();
    assert!(ids.iter().all(|id| *id == ids[0]));

    // One message without a batch wrapper.
    let one = serde_json::json!({ "run_id": run, "source": "sms", "text": "trapped on roof", "sent_at": "2026-12-05T11:00:00Z" });
    assert_eq!(
        send(app.router(), ingest_request(&one)).await.status,
        StatusCode::ACCEPTED
    );

    // Limits.
    let long = "x".repeat(4097);
    let too_long = ingest_body(run, &[long.as_str()]);
    assert_eq!(
        send(app.router(), ingest_request(&too_long)).await.status,
        StatusCode::PAYLOAD_TOO_LARGE
    );
    let texts: Vec<String> = (0..501).map(|i| format!("m{i}")).collect();
    let refs: Vec<&str> = texts.iter().map(String::as_str).collect();
    let too_many = ingest_body(run, &refs);
    assert_eq!(
        send(app.router(), ingest_request(&too_many)).await.status,
        StatusCode::BAD_REQUEST
    );
    let unknown = ingest_body(Uuid::now_v7(), &["help"]);
    assert_eq!(
        send(app.router(), ingest_request(&unknown)).await.status,
        StatusCode::NOT_FOUND
    );

    // Backpressure.
    app.state
        .queue_depth
        .store(app.state.config.max_queue_depth, Ordering::Relaxed);
    let reply = send(app.router(), ingest_request(&ingest_body(run, &["later"]))).await;
    assert_eq!(reply.status, StatusCode::TOO_MANY_REQUESTS);
    assert!(reply.headers.contains_key("retry-after"));
    app.state.queue_depth.store(0, Ordering::Relaxed);

    // A stopped run takes no more messages.
    send(
        app.router(),
        json_request("POST", &format!("/v1/runs/{run}/stop"), &serde_json::json!({})),
    )
    .await;
    let reply = send(app.router(), ingest_request(&ingest_body(run, &["late"]))).await;
    assert_eq!(reply.status, StatusCode::CONFLICT);
}

#[tokio::test]
async fn the_gate_stores_receipts_and_events_once() {
    let app = app!();
    let run = new_run(&app, true).await;
    let texts: Vec<String> = (0..80)
        .map(|i| format!("message number {i} about the flood"))
        .collect();
    let refs: Vec<&str> = texts.iter().map(String::as_str).collect();
    send(app.router(), ingest_request(&ingest_body(run, &refs))).await;

    let mut workers = spawn_workers(&app.state, only_gate(2));
    assert!(eventually(10, || async { count(&app.state, DECISIONS, run).await == 80 }).await);
    app.state.shutdown.cancel();
    while workers.join_next().await.is_some() {}

    assert_eq!(count(&app.state, DECIDED_EVENTS, run).await, 80);
    assert_eq!(
        count(
            &app.state,
            "SELECT count(*) FROM jobs WHERE kind = 'gate' AND run_id = $1",
            run
        )
        .await,
        0
    );
    // The audit lane only draws below the line, and every receipt names the model and the seed.
    let wrong = count(
        &app.state,
        "SELECT count(*) FROM decisions WHERE run_id = $1 AND audit AND passed",
        run,
    )
    .await;
    assert_eq!(wrong, 0);
    let seeds = count(
        &app.state,
        "SELECT count(DISTINCT audit_seed) FROM decisions WHERE run_id = $1 AND model_id = 'loeo-synthetic_hurricane_2017'",
        run,
    )
    .await;
    assert_eq!(seeds, 1);
    // Receipts cannot be rewritten.
    let update = sqlx::query("UPDATE decisions SET passed = NOT passed WHERE run_id = $1")
        .bind(run)
        .execute(&app.state.pool)
        .await;
    assert!(update.is_err());

    // The message detail carries the receipt and the probabilities.
    let id: Uuid = sqlx::query_scalar("SELECT message_id FROM decisions WHERE run_id = $1 LIMIT 1")
        .bind(run)
        .fetch_one(&app.state.pool)
        .await
        .unwrap();
    let detail = send(app.router(), get(&format!("/v1/messages/{id}"))).await;
    assert_eq!(detail.status, StatusCode::OK, "{}", detail.body);
    let detail: MessageDetail = serde_json::from_value(detail.body).unwrap();
    assert_eq!(detail.run_id, run);
    assert_eq!(detail.receipt.model_id, "loeo-synthetic_hurricane_2017");
    let total: f64 = siaga_contract::HumaidClass::ALL
        .iter()
        .map(|c| detail.probs.get(*c))
        .sum();
    assert!((total - 1.0).abs() < 1e-6);
}

/// The reliability test: a worker dies holding a claimed batch, mid-run. Its lease runs out, another
/// worker takes the batch again, and every message ends with exactly one decision and one event.
#[tokio::test]
async fn a_worker_killed_mid_run_loses_no_message() {
    let mut config = common::test_config();
    config.job_lease = Duration::from_secs(1);
    config.gate_batch = 16;
    let app = app!(Options {
        config,
        ..Options::default()
    });
    let total = common::corpus_len() as i64;
    // The replay feeds the run while the workers below come and go.
    let mut replay = spawn_workers(
        &app.state,
        Workers {
            replay: true,
            ..only_gate(0)
        },
    );
    let run = new_run(&app, false).await;

    // Worker A claims a batch and hangs inside it; then it is killed.
    let hanging = Arc::new(common::HangingEmbedder::default());
    let doomed = app.sibling(hanging.clone());
    let worker_a = tokio::spawn(gate_worker::run(doomed.clone(), "doomed".into()));
    assert!(eventually(10, || async { hanging.calls.load(Ordering::SeqCst) > 0 }).await);
    let held = count(
        &app.state,
        "SELECT count(*) FROM jobs WHERE run_id = $1 AND locked_by = 'doomed'",
        run,
    )
    .await;
    assert!(held > 0, "worker A holds a batch when it dies");
    worker_a.abort();
    assert!(worker_a.await.unwrap_err().is_cancelled());

    // Worker B (another process, as far as the database knows) finishes the run.
    let survivor = app.sibling(Arc::new(HashEmbedder::new(384)));
    let mut workers = spawn_workers(&survivor, only_gate(2));
    let all_decided = eventually(60, || async {
        count(&app.state, MESSAGES, run).await == total && count(&app.state, DECISIONS, run).await == total
    })
    .await;
    assert!(
        all_decided,
        "messages {} decisions {} of {total}",
        count(&app.state, MESSAGES, run).await,
        count(&app.state, DECISIONS, run).await
    );
    survivor.shutdown.cancel();
    app.state.shutdown.cancel();
    while workers.join_next().await.is_some() {}
    while replay.join_next().await.is_some() {}

    assert_eq!(
        count(&app.state, DECIDED_EVENTS, run).await,
        total,
        "one event per message"
    );
    assert_eq!(
        count(
            &app.state,
            "SELECT count(*) FROM jobs WHERE run_id = $1 AND kind = 'gate'",
            run
        )
        .await,
        0
    );
    let retaken = count(
        &app.state,
        "SELECT count(*) FROM decisions d JOIN messages m ON m.id = d.message_id WHERE d.run_id = $1",
        run,
    )
    .await;
    assert_eq!(retaken, total);
    let status: String = sqlx::query_scalar("SELECT status FROM runs WHERE id = $1")
        .bind(run)
        .fetch_one(&app.state.pool)
        .await
        .unwrap();
    assert_eq!(status, "stopped", "the replay finished");
    let log = common::sealed_log(&app, run).await;
    let end = log.last().unwrap();
    assert_eq!(
        (&end["actor"], &end["kind"]),
        (&"server".into(), &"replay_finished".into())
    );
}

#[tokio::test]
async fn shutdown_drains_the_batch_in_hand() {
    let app = app!();
    let run = new_run(&app, true).await;
    let texts: Vec<String> = (0..40).map(|i| format!("drain {i}")).collect();
    let refs: Vec<&str> = texts.iter().map(String::as_str).collect();
    send(app.router(), ingest_request(&ingest_body(run, &refs))).await;
    let mut workers = spawn_workers(&app.state, only_gate(1));
    assert!(eventually(10, || async { count(&app.state, DECISIONS, run).await > 0 }).await);
    app.state.shutdown.cancel();
    tokio::time::timeout(Duration::from_secs(10), async {
        while workers.join_next().await.is_some() {}
    })
    .await
    .expect("workers stop after shutdown");
    // Whatever was claimed is either decided or back in the queue; nothing is left half done.
    let running = count(
        &app.state,
        "SELECT count(*) FROM jobs WHERE run_id = $1 AND status = 'running'",
        run,
    )
    .await;
    assert_eq!(running, 0);
    let decided = count(&app.state, DECISIONS, run).await;
    let queued = count(
        &app.state,
        "SELECT count(*) FROM jobs WHERE run_id = $1 AND kind = 'gate' AND status = 'queued'",
        run,
    )
    .await;
    assert_eq!(decided + queued, 40);
}

/// Runs every queued gate job, as the workers would.
async fn decide_all(app: &common::TestApp) {
    loop {
        let batch = siaga_server::jobs::claim(
            &app.state.pool,
            siaga_server::jobs::JobKind::Gate,
            500,
            Duration::from_secs(30),
            "test",
        )
        .await
        .unwrap();
        if batch.is_empty() {
            break;
        }
        gate_worker::process(&app.state, &batch).await.unwrap();
    }
}

async fn decided_run(app: &common::TestApp, n: usize) -> Uuid {
    let run = new_run(app, true).await;
    let texts: Vec<String> = (0..n).map(|i| format!("report {i} from the shelter")).collect();
    let refs: Vec<&str> = texts.iter().map(String::as_str).collect();
    for chunk in refs.chunks(500) {
        let reply = send(app.router(), ingest_request(&ingest_body(run, chunk))).await;
        assert_eq!(reply.status, StatusCode::ACCEPTED);
    }
    decide_all(app).await;
    run
}

#[tokio::test]
async fn alpha_changes_regate_from_stored_scores() {
    let app = app!();
    let run = decided_run(&app, 120).await;
    let r = app.router();
    let before: QueueSnapshot =
        serde_json::from_value(send(r.clone(), get(&format!("/v1/runs/{run}/queue"))).await.body).unwrap();
    assert_eq!(before.decided, 120);
    assert_eq!(before.cards.len() as u64 + before.summary.total, 120);
    let place = |c: &Card| (c.s1 >= 0.5, c.s0);
    assert!(
        before.cards.windows(2).all(|w| place(&w[0]) >= place(&w[1])),
        "requests for help first, then most urgent first"
    );

    let put = send(
        r.clone(),
        json_request(
            "PUT",
            &format!("/v1/runs/{run}/alpha"),
            &serde_json::json!({ "alpha": 0.1 }),
        ),
    )
    .await;
    assert_eq!(put.status, StatusCode::OK, "{}", put.body);
    assert_eq!(put.body["alpha"], 0.1);
    let after: QueueSnapshot =
        serde_json::from_value(send(r.clone(), get(&format!("/v1/runs/{run}/queue"))).await.body).unwrap();
    assert_eq!(after.alpha.value(), 0.1);
    assert_eq!(after.cards.len() as u64 + after.summary.total, 120);
    // The decisions themselves are untouched; only the line moved.
    let at_five = count(
        &app.state,
        "SELECT count(*) FROM decisions WHERE run_id = $1 AND alpha = 0.05",
        run,
    )
    .await;
    assert_eq!(at_five, 120);
    // The stream got a fresh snapshot and guarantee, and the audit log the change.
    let kinds: Vec<String> =
        sqlx::query_scalar("SELECT kind FROM run_events WHERE run_id = $1 ORDER BY seq DESC LIMIT 2")
            .bind(run)
            .fetch_all(&app.state.pool)
            .await
            .unwrap();
    assert_eq!(kinds, ["guarantee.updated", "queue.snapshot"]);
    let logged = count(
        &app.state,
        "SELECT count(*) FROM audit_log WHERE run_id = $1 AND kind = 'alpha'",
        run,
    )
    .await;
    assert_eq!(logged, 1);

    let g: GuaranteeUpdated = serde_json::from_value(
        send(r.clone(), get(&format!("/v1/runs/{run}/guarantee")))
            .await
            .body,
    )
    .unwrap();
    assert_eq!(g.decided, 120);
    assert_eq!(g.queued, after.cards.len() as u64);
    assert_eq!(g.guarantees[0].alpha.value(), 0.1);
    assert!(g.guarantees[0].active);

    // Changing alpha again keeps one snapshot in the log: the newest replaces the queue.
    let back = send(
        r.clone(),
        json_request(
            "PUT",
            &format!("/v1/runs/{run}/alpha"),
            &serde_json::json!({ "alpha": 0.05 }),
        ),
    )
    .await;
    assert_eq!(back.status, StatusCode::OK, "{}", back.body);
    let snapshots = count(
        &app.state,
        "SELECT count(*) FROM run_events WHERE run_id = $1 AND kind = 'queue.snapshot'",
        run,
    )
    .await;
    assert_eq!(snapshots, 1);
}

#[tokio::test]
async fn actions_are_idempotent_per_key() {
    let app = app!();
    let run = decided_run(&app, 10).await;
    let id: Uuid = sqlx::query_scalar("SELECT message_id FROM decisions WHERE run_id = $1 LIMIT 1")
        .bind(run)
        .fetch_one(&app.state.pool)
        .await
        .unwrap();
    let action = |key: Option<&str>, body: serde_json::Value| {
        let mut b = Request::builder()
            .method("POST")
            .uri(format!("/v1/messages/{id}/actions"))
            .header("content-type", "application/json");
        if let Some(k) = key {
            b = b.header("idempotency-key", k);
        }
        b.body(Body::from(serde_json::to_vec(&body).unwrap())).unwrap()
    };
    let assign = serde_json::json!({ "action": "assign", "role": "medical" });
    let first = send(app.router(), action(Some("k-1"), assign.clone())).await;
    assert_eq!(first.status, StatusCode::CREATED, "{}", first.body);
    assert_eq!(first.body["role"], "medical");
    let replay = send(app.router(), action(Some("k-1"), assign.clone())).await;
    assert_eq!(replay.status, StatusCode::OK);
    assert_eq!(replay.body, first.body);
    let clash = send(
        app.router(),
        action(Some("k-1"), serde_json::json!({ "action": "acknowledge" })),
    )
    .await;
    assert_eq!(clash.status, StatusCode::CONFLICT);
    let missing = send(app.router(), action(None, assign)).await;
    assert_eq!(missing.status, StatusCode::BAD_REQUEST);
    let wrong = send(
        app.router(),
        action(
            Some("k-2"),
            serde_json::json!({ "action": "wrong_class", "class": "requests_or_urgent_needs" }),
        ),
    )
    .await;
    assert_eq!(wrong.status, StatusCode::CREATED);
    assert_eq!(
        count(&app.state, "SELECT count(*) FROM actions WHERE run_id = $1", run).await,
        2
    );
    assert_eq!(
        count(
            &app.state,
            "SELECT count(*) FROM audit_labels WHERE run_id = $1 AND source = 'dispatcher' AND is_p0",
            run
        )
        .await,
        1
    );
    assert_eq!(
        count(
            &app.state,
            "SELECT count(*) FROM run_events WHERE run_id = $1 AND kind = 'action.applied'",
            run
        )
        .await,
        2
    );
    // An actioned card stays in the queue whatever the alpha.
    let snapshot: QueueSnapshot = serde_json::from_value(
        send(app.router(), get(&format!("/v1/runs/{run}/queue")))
            .await
            .body,
    )
    .unwrap();
    let card = snapshot
        .cards
        .iter()
        .find(|c| c.id == id)
        .expect("actioned card in the queue");
    assert_eq!(
        card.action.as_ref().unwrap().action,
        siaga_contract::ActionKind::WrongClass
    );
    let detail: MessageDetail =
        serde_json::from_value(send(app.router(), get(&format!("/v1/messages/{id}"))).await.body).unwrap();
    assert_eq!(detail.actions.len(), 2);
}

/// Reads the name of whoever acts from this header, as behind the sign-in of a desk.
fn with_sign_in() -> siaga_server::Config {
    let header = |key: &str| (key == "SIAGA_USER_HEADER").then(|| "X-Siaga-User".to_owned());
    siaga_server::Config {
        user_header: siaga_server::Config::from_lookup(header).unwrap().user_header,
        ..common::test_config()
    }
}

/// The same request, from a person whom the proxy in front of the server signed in.
fn signed_in(mut request: Request<Body>, name: &str) -> Request<Body> {
    request
        .headers_mut()
        .insert("x-siaga-user", HeaderValue::from_bytes(name.as_bytes()).unwrap());
    request
}

fn acknowledge(id: Uuid) -> Request<Body> {
    let mut request = json_request(
        "POST",
        &format!("/v1/messages/{id}/actions"),
        &serde_json::json!({ "action": "acknowledge" }),
    );
    let key = HeaderValue::from_str(&Uuid::now_v7().to_string()).unwrap();
    request.headers_mut().insert("idempotency-key", key);
    request
}

#[tokio::test]
async fn an_action_carries_the_name_of_the_person_who_signed_in() {
    let app = app!(Options {
        config: with_sign_in(),
        ..Options::default()
    });
    let run = decided_run(&app, 10).await;
    let ids: Vec<Uuid> = sqlx::query_scalar("SELECT message_id FROM decisions WHERE run_id = $1 LIMIT 3")
        .bind(run)
        .fetch_all(&app.state.pool)
        .await
        .unwrap();
    let act = async |request: Request<Body>| {
        let reply = send(app.router(), request).await;
        assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.body);
        serde_json::from_value::<ActionApplied>(reply.body).unwrap().by
    };
    let name = Some("Dewi Lestari é".to_owned());
    assert_eq!(
        act(signed_in(acknowledge(ids[0]), " Dewi Lestari é ")).await,
        name
    );
    let long = "a".repeat(80);
    assert_eq!(
        act(signed_in(acknowledge(ids[1]), &long)).await,
        Some("a".repeat(64))
    );
    assert_eq!(act(signed_in(acknowledge(ids[2]), " ")).await, None);

    // Whoever opens the message or the queue later sees who it was.
    let detail = send(app.router(), get(&format!("/v1/messages/{}", ids[0])))
        .await
        .body;
    let detail: MessageDetail = serde_json::from_value(detail).unwrap();
    assert_eq!(detail.actions[0].by, name);
    let queue = send(app.router(), get(&format!("/v1/runs/{run}/queue")))
        .await
        .body;
    let queue: QueueSnapshot = serde_json::from_value(queue).unwrap();
    let card = queue.cards.iter().find(|c| c.id == ids[0]).unwrap();
    assert_eq!(card.action.as_ref().unwrap().by, name);

    // The audit log names them for every change of the run.
    let alpha = json_request(
        "PUT",
        &format!("/v1/runs/{run}/alpha"),
        &serde_json::json!({ "alpha": 0.1 }),
    );
    assert_eq!(
        send(app.router(), signed_in(alpha, "Budi")).await.status,
        StatusCode::OK
    );
    let log: Vec<(String, String)> =
        sqlx::query_as("SELECT kind, actor FROM audit_log WHERE run_id = $1 ORDER BY id")
            .bind(run)
            .fetch_all(&app.state.pool)
            .await
            .unwrap();
    let log: Vec<(&str, &str)> = log.iter().map(|(k, a)| (k.as_str(), a.as_str())).collect();
    assert_eq!(
        log,
        [
            ("run_created", "operator"),
            ("action", "Dewi Lestari é"),
            ("action", &long[..64]),
            ("action", "operator"),
            ("alpha", "Budi"),
        ]
    );
}

#[tokio::test]
async fn who_can_only_look_gets_no_key_of_a_team() {
    let app = app!(Options {
        config: with_sign_in(),
        ..Options::default()
    });
    let run = common::new_run(&app, false).await;
    for (name, acts) in [("dewi", true), ("watch-wall", false)] {
        let read = async |uri: String| send(app.router(), signed_in(get(&uri), name)).await.body;
        let one = read(format!("/v1/runs/{run}")).await;
        assert_eq!(one["id"], run.to_string());
        assert_eq!(one["team_keys"].is_object(), acts, "{name}");
        let open = read("/v1/runs".into()).await;
        assert_eq!(open["runs"][0]["team_keys"].is_object(), acts, "{name}");
    }
}

#[tokio::test]
async fn whoever_signs_in_finds_the_open_runs() {
    let app = app!(Options {
        config: with_sign_in(),
        ..Options::default()
    });
    let open = async || {
        let reply = send(app.router(), signed_in(get("/v1/runs"), "Budi")).await;
        assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
        let list: RunList = serde_json::from_value(reply.body).unwrap();
        list.runs.iter().map(|run| run.id).collect::<Vec<_>>()
    };
    assert!(open().await.is_empty());
    let first = decided_run(&app, 3).await;
    let second = decided_run(&app, 3).await;
    assert_eq!(open().await, [second, first], "the newest first");

    let stop = json_request("POST", &format!("/v1/runs/{second}/stop"), &serde_json::json!({}));
    assert_eq!(send(app.router(), stop).await.status, StatusCode::OK);
    sqlx::query("UPDATE runs SET expires_at = now() WHERE id = $1")
        .bind(first)
        .execute(&app.state.pool)
        .await
        .unwrap();
    assert!(
        open().await.is_empty(),
        "neither a stopped run nor an expired one"
    );
}

#[tokio::test]
async fn without_a_sign_in_the_open_runs_stay_unknown() {
    // The id of a run opens it: a list of them would open the runs of every visitor to every other.
    let app = app!();
    decided_run(&app, 3).await;
    let reply = send(app.router(), signed_in(get("/v1/runs"), "Budi")).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.body, serde_json::json!({ "runs": [] }));
}

#[tokio::test]
async fn without_a_sign_in_nobody_can_put_a_name_on_an_action() {
    let app = app!();
    let run = decided_run(&app, 3).await;
    let id: Uuid = sqlx::query_scalar("SELECT message_id FROM decisions WHERE run_id = $1 LIMIT 1")
        .bind(run)
        .fetch_one(&app.state.pool)
        .await
        .unwrap();
    let reply = send(app.router(), signed_in(acknowledge(id), "Dewi")).await;
    assert_eq!(reply.status, StatusCode::CREATED);
    assert_eq!(reply.body.get("by"), None);
    let named = "SELECT count(*) FROM audit_log WHERE run_id = $1 AND actor <> 'operator'";
    assert_eq!(count(&app.state, named, run).await, 0);
}

#[tokio::test]
async fn the_summary_is_searchable_and_paged() {
    let app = app!();
    let run = new_run(&app, true).await;
    let mut texts: Vec<String> = (0..30).map(|i| format!("road report {i}")).collect();
    texts.push("call +62 812 3456 7890 for boats".into());
    let refs: Vec<&str> = texts.iter().map(String::as_str).collect();
    send(app.router(), ingest_request(&ingest_body(run, &refs))).await;
    let batch = siaga_server::jobs::claim(
        &app.state.pool,
        siaga_server::jobs::JobKind::Gate,
        500,
        Duration::from_secs(30),
        "t",
    )
    .await
    .unwrap();
    gate_worker::process(&app.state, &batch).await.unwrap();
    let snapshot: QueueSnapshot = serde_json::from_value(
        send(app.router(), get(&format!("/v1/runs/{run}/queue")))
            .await
            .body,
    )
    .unwrap();
    let below = snapshot.summary.total;

    let mut seen = Vec::new();
    let mut cursor: Option<String> = None;
    loop {
        let uri = match &cursor {
            Some(c) => format!("/v1/runs/{run}/summary?limit=7&cursor={c}"),
            None => format!("/v1/runs/{run}/summary?limit=7"),
        };
        let page: SummaryPage = serde_json::from_value(send(app.router(), get(&uri)).await.body).unwrap();
        assert_eq!(page.total, below);
        assert!(page.items.len() <= 7);
        assert!(page.items.iter().all(|c| !c.passed));
        seen.extend(page.items.iter().map(|c| c.id));
        match page.next_cursor {
            Some(c) => cursor = Some(c),
            None => break,
        }
    }
    assert_eq!(seen.len() as u64, below);
    let mut sorted = seen.clone();
    sorted.sort_by(|a, b| b.cmp(a));
    assert_eq!(seen, sorted, "newest first");

    // Phone numbers are masked before anything is shown or searched.
    let all: Vec<String> = sqlx::query_scalar("SELECT text_masked FROM messages WHERE run_id = $1")
        .bind(run)
        .fetch_all(&app.state.pool)
        .await
        .unwrap();
    assert!(all.iter().any(|t| t == "call [phone] for boats"));
    let page = send(app.router(), get(&format!("/v1/runs/{run}/summary?q=812"))).await;
    assert_eq!(page.body["total"], 0);
    let page = send(app.router(), get(&format!("/v1/runs/{run}/summary?q=REPORT%201"))).await;
    for item in page.body["items"].as_array().unwrap() {
        assert!(item["text"].as_str().unwrap().to_lowercase().contains("report 1"));
    }
    let bad = send(app.router(), get(&format!("/v1/runs/{run}/summary?limit=500"))).await;
    assert_eq!(bad.status, StatusCode::BAD_REQUEST);
    let bad = send(app.router(), get(&format!("/v1/runs/{run}/summary?class=nope"))).await;
    assert_eq!(bad.status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn try_message_is_gated_and_limited_per_run() {
    let mut config = common::test_config();
    config.try_per_run = 2;
    let app = app!(Options {
        config,
        ..Options::default()
    });
    let run = new_run(&app, true).await;
    let uri = format!("/v1/runs/{run}/messages");
    let first = send(
        app.router(),
        json_request(
            "POST",
            &uri,
            &serde_json::json!({ "text": "trapped at the market" }),
        ),
    )
    .await;
    assert_eq!(first.status, StatusCode::ACCEPTED, "{}", first.body);
    let id: Uuid = first.body["id"].as_str().unwrap().parse().unwrap();
    let origin: String = sqlx::query_scalar("SELECT origin FROM messages WHERE id = $1")
        .bind(id)
        .fetch_one(&app.state.pool)
        .await
        .unwrap();
    assert_eq!(origin, "live");
    send(
        app.router(),
        json_request("POST", &uri, &serde_json::json!({ "text": "second" })),
    )
    .await;
    // The run is paused, and still each message is later than the one before: the incident agent
    // tells by it which reports are new.
    let times: Vec<f64> = sqlx::query_scalar("SELECT t FROM messages WHERE run_id = $1 ORDER BY received_at")
        .bind(run)
        .fetch_all(&app.state.pool)
        .await
        .unwrap();
    assert!(times[0] < times[1] && times[1] < 1.0, "{times:?}");
    let third = send(
        app.router(),
        json_request("POST", &uri, &serde_json::json!({ "text": "third" })),
    )
    .await;
    assert_eq!(third.status, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(third.body["code"], "rate_limited");
    let empty = send(
        app.router(),
        json_request("POST", &uri, &serde_json::json!({ "text": "  " })),
    )
    .await;
    assert_eq!(empty.status, StatusCode::BAD_REQUEST);
}

/// A form, as an SMS gateway posts an incoming message.
fn form_request(uri: &str, form: &str) -> Request<Body> {
    Request::builder()
        .method("POST")
        .uri(uri)
        .header("content-type", "application/x-www-form-urlencoded")
        .body(Body::from(form.to_owned()))
        .unwrap()
}

#[tokio::test]
async fn a_report_link_adds_to_its_run_and_opens_nothing() {
    let app = app!();
    let run = own_run(&app, None).await;
    let state = send(app.router(), get(&format!("/v1/runs/{run}"))).await;
    let key = state.body["report_key"].as_str().expect("report_key").to_owned();
    let uri = format!("/v1/reports/{key}");

    // From the page behind the link.
    let sent = send(
        app.router(),
        json_request(
            "POST",
            &uri,
            &serde_json::json!({ "text": "Trapped on the roof, call +62 812 3456 7890" }),
        ),
    )
    .await;
    assert_eq!(sent.status, StatusCode::NO_CONTENT, "{}", sent.body);
    // From an SMS gateway, whose form also says who sent it. The number is not kept.
    let form =
        "MessageSid=SM123&From=%2B6281234567890&To=%2B12025550123&Body=Boat+needed+at+the+school+%26+food";
    let sms = send(app.router(), form_request(&uri, form)).await;
    // The gateway reads the answer as a reply to the sender: an empty one sends none.
    assert_eq!(
        (sms.status, sms.body.as_str()),
        (StatusCode::OK, Some("<Response/>"))
    );
    assert_eq!(sms.headers["content-type"], "text/xml");

    let stored: Vec<(String, String, Option<String>)> = sqlx::query_as(
        "SELECT text_masked, source, external_id FROM messages WHERE run_id = $1 ORDER BY received_at",
    )
    .bind(run)
    .fetch_all(&app.state.pool)
    .await
    .unwrap();
    let report = |text: &str| (text.to_owned(), "report".to_owned(), None);
    assert_eq!(
        stored,
        [
            report("Trapped on the roof, call [phone]"),
            report("Boat needed at the school & food")
        ]
    );
    // Someone at the desk waits for them: they are decided without a worker.
    assert!(eventually(10, || async { count(&app.state, DECISIONS, run).await == 2 }).await);

    // The key is no run id, and a run id is no key.
    assert_eq!(
        send(app.router(), get(&format!("/v1/runs/{key}"))).await.status,
        StatusCode::NOT_FOUND
    );
    let body = serde_json::json!({ "text": "help" });
    let by_run_id = send(
        app.router(),
        json_request("POST", &format!("/v1/reports/{run}"), &body),
    )
    .await;
    assert_eq!(by_run_id.status, StatusCode::NOT_FOUND, "{}", by_run_id.body);

    for (bad, status) in [
        (
            json_request("POST", &uri, &serde_json::json!({ "text": " " })),
            StatusCode::BAD_REQUEST,
        ),
        (
            form_request(&uri, "From=%2B6281234567890"),
            StatusCode::BAD_REQUEST,
        ),
        (
            form_request(&uri, &format!("Body={}", "a".repeat(5000))),
            StatusCode::PAYLOAD_TOO_LARGE,
        ),
    ] {
        let reply = send(app.router(), bad).await;
        assert_eq!(reply.status, status, "{}", reply.body);
        assert!(reply.body["code"].is_string(), "{}", reply.body);
    }

    send(
        app.router(),
        json_request("POST", &format!("/v1/runs/{run}/stop"), &serde_json::json!({})),
    )
    .await;
    let late = send(app.router(), json_request("POST", &uri, &body)).await;
    assert_eq!(late.status, StatusCode::CONFLICT, "{}", late.body);
    // The run can still be read, so its id stays out of the answer.
    assert!(!late.body.to_string().contains(&run.to_string()), "{}", late.body);
    assert_eq!(count(&app.state, MESSAGES, run).await, 2);
}

#[tokio::test]
async fn reports_and_typed_messages_share_one_limit() {
    let mut config = common::test_config();
    config.try_per_run = 2;
    let app = app!(Options {
        config,
        ..Options::default()
    });
    let run = own_run(&app, None).await;
    let state = send(app.router(), get(&format!("/v1/runs/{run}"))).await;
    let key = state.body["report_key"].as_str().expect("report_key").to_owned();
    let mut statuses = Vec::new();
    for (uri, text) in [
        (format!("/v1/runs/{run}/messages"), "one"),
        (format!("/v1/reports/{key}"), "two"),
        (format!("/v1/reports/{key}"), "three"),
    ] {
        let request = json_request("POST", &uri, &serde_json::json!({ "text": text }));
        statuses.push(send(app.router(), request).await.status);
    }
    assert_eq!(
        statuses,
        [
            StatusCode::ACCEPTED,
            StatusCode::NO_CONTENT,
            StatusCode::TOO_MANY_REQUESTS
        ]
    );
}

/// A replay can have batches of posts queued for the gate. A message typed into the console does
/// not wait behind them: it is decided out of turn, and the posts stay queued for the workers.
#[tokio::test]
async fn a_typed_message_is_decided_ahead_of_the_replayed_posts_in_the_queue() {
    // Real event time (no compression), so one tick cannot finish the run.
    let app = app!(Options {
        catalog: common::catalog(1.0, |_| {}),
        ..Options::default()
    });
    let run = new_run(&app, false).await;
    sqlx::query("UPDATE runs SET ticked_at = now() - interval '1 second' WHERE id = $1")
        .bind(run)
        .execute(&app.state.pool)
        .await
        .unwrap();
    siaga_server::replay::tick(&app.state, &mut std::collections::HashMap::new())
        .await
        .unwrap();
    let replayed = count(&app.state, MESSAGES, run).await;
    assert!(replayed > 0);

    let uri = format!("/v1/runs/{run}/messages");
    let reply = send(
        app.router(),
        json_request(
            "POST",
            &uri,
            &serde_json::json!({ "text": "trapped at the market" }),
        ),
    )
    .await;
    assert_eq!(reply.status, StatusCode::ACCEPTED, "{}", reply.body);
    let typed: Uuid = reply.body["id"].as_str().unwrap().parse().unwrap();
    // No worker runs in this test.
    assert!(eventually(10, || async { count(&app.state, DECISIONS, run).await == 1 }).await);
    let decided: Uuid = sqlx::query_scalar("SELECT message_id FROM decisions WHERE run_id = $1")
        .bind(run)
        .fetch_one(&app.state.pool)
        .await
        .unwrap();
    assert_eq!(decided, typed);
    let queued = count(
        &app.state,
        "SELECT count(*) FROM jobs WHERE run_id = $1 AND kind = 'gate' AND status = 'queued'",
        run,
    )
    .await;
    assert_eq!(queued, replayed);
}

/// The run of a visitor's own messages, as the console starts it.
async fn own_run(app: &common::TestApp, country: Option<&str>) -> Uuid {
    let mut body = serde_json::json!({ "event": "own_messages" });
    if let Some(country) = country {
        body["country"] = country.into();
    }
    let reply = common::create_run(app, body).await;
    assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.body);
    reply.body["id"].as_str().unwrap().parse().unwrap()
}

async fn import(app: &common::TestApp, run: Uuid, messages: &[&str]) -> common::Reply {
    let body = serde_json::json!({ "messages": messages });
    send(
        app.router(),
        json_request("POST", &format!("/v1/runs/{run}/import"), &body),
    )
    .await
}

/// The folder of a desk that trained on few labels of its own: one model, nothing to replay, and a
/// line at 10% alone.
#[tokio::test]
async fn a_desk_with_a_model_of_its_own_needs_no_replay() {
    let dir = std::env::temp_dir().join(format!("siaga-desk-{}", Uuid::now_v7()));
    for (folder, fixture) in [("models", "model.json"), ("calibration", "calibration.json")] {
        let raw = std::fs::read(common::fixture_dir().join(fixture)).unwrap();
        let mut file: serde_json::Value = serde_json::from_slice(&raw).unwrap();
        file["model_id"] = "final".into();
        file["fixture"] = false.into();
        let entries = file.get_mut("entries").and_then(|e| e.as_array_mut());
        for e in entries.into_iter().flatten() {
            if e["alpha"] != 0.1 {
                e["certifiable"] = false.into();
                e["reason"] = "too few calibration positives".into();
                for field in ["tau", "k", "ucb", "read_share"] {
                    e[field] = serde_json::Value::Null;
                }
            }
        }
        std::fs::create_dir_all(dir.join(folder)).unwrap();
        std::fs::write(dir.join(folder).join("final.json"), file.to_string()).unwrap();
    }
    let factory = |model, calibration| {
        Ok(Arc::new(siaga_core::ClassifierGate::new(model, calibration)?) as Arc<dyn siaga_core::Gate>)
    };
    let load = |dir: &std::path::Path| Catalog::load(dir, &common::fixture_dir(), true, &factory);
    let catalog = load(&dir).unwrap();
    assert!(
        load(&dir.join("models")).is_err(),
        "a folder without a model serves nothing"
    );
    std::fs::remove_dir_all(&dir).unwrap();

    let app = app!(Options {
        catalog,
        ..Options::default()
    });
    let events = send(app.router(), get("/v1/events")).await;
    assert_eq!(events.body["events"], serde_json::json!([]));
    let run = own_run(&app, None).await;
    let started = send(app.router(), get(&format!("/v1/runs/{run}"))).await;
    assert_eq!(
        started.body["alpha"], 0.1,
        "the strictest limit its labels certify"
    );
}

#[tokio::test]
async fn a_visitors_own_list_is_sorted_without_a_replay() {
    let app = app!();
    let events = send(app.router(), get("/v1/events")).await;
    let listed: Vec<&str> = events.body["events"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["id"].as_str().unwrap())
        .collect();
    assert_eq!(
        listed,
        [common::event_id()],
        "nothing to replay, so not on the list"
    );

    let run = own_run(&app, None).await;
    // There is no post to play, and still the run does not end.
    siaga_server::replay::tick(&app.state, &mut std::collections::HashMap::new())
        .await
        .unwrap();
    let state = send(app.router(), get(&format!("/v1/runs/{run}"))).await;
    assert_eq!(state.body["status"], "playing", "{}", state.body);
    // No text goes to a language model unless the visitor asks for it.
    assert_eq!(state.body["llm"]["mode"], "simulated_down", "{}", state.body);
    let stored: String = sqlx::query_scalar("SELECT llm_mode FROM runs WHERE id = $1")
        .bind(run)
        .fetch_one(&app.state.pool)
        .await
        .unwrap();
    assert_eq!(stored, "simulated_down", "a restart must not turn it on");

    let list = ["trapped on the roof", "the road is open", "trapped on the roof"];
    let reply = import(&app, run, &list).await;
    assert_eq!(reply.status, StatusCode::ACCEPTED, "{}", reply.body);
    assert_eq!(reply.body["accepted"], 2);
    assert_eq!(reply.body["duplicates"], 1);
    assert_eq!(reply.body["ids"][0], reply.body["ids"][2]);
    decide_all(&app).await;
    assert_eq!(count(&app.state, DECISIONS, run).await, 2);

    // The messages of one list came together. Those of the next are later: the incident agent
    // tells by it which reports are new.
    import(&app, run, &["one more report"]).await;
    let times: Vec<f64> = sqlx::query_scalar("SELECT t FROM messages WHERE run_id = $1 ORDER BY t")
        .bind(run)
        .fetch_all(&app.state.pool)
        .await
        .unwrap();
    assert!(times[0] == times[1] && times[1] < times[2], "{times:?}");
}

#[tokio::test]
async fn an_import_is_checked_and_limited_per_run() {
    let app = app!();
    let run = own_run(&app, None).await;
    let texts: Vec<String> = (0..301).map(|i| format!("report {i}")).collect();
    let texts: Vec<&str> = texts.iter().map(String::as_str).collect();
    assert_eq!(import(&app, run, &texts).await.status, StatusCode::BAD_REQUEST);
    assert_eq!(import(&app, run, &[]).await.status, StatusCode::BAD_REQUEST);
    assert_eq!(
        import(&app, run, &["help", " "]).await.status,
        StatusCode::BAD_REQUEST
    );
    let long = "x".repeat(4097);
    assert_eq!(
        import(&app, run, &[&long]).await.status,
        StatusCode::PAYLOAD_TOO_LARGE
    );
    assert_eq!(count(&app.state, MESSAGES, run).await, 0);

    assert_eq!(
        import(&app, run, &texts[..299]).await.status,
        StatusCode::ACCEPTED
    );
    let over = import(&app, run, &texts[299..]).await;
    assert_eq!(over.status, StatusCode::CONFLICT, "{}", over.body);
    assert_eq!(count(&app.state, MESSAGES, run).await, 299);
    // The limit is on what anyone may send. A feed with the server's token goes past it.
    let feed = common::ingest_body(run, &texts);
    let fed = send(app.router(), common::ingest_request(&feed)).await;
    assert_eq!(fed.status, StatusCode::ACCEPTED, "{}", fed.body);
    assert_eq!(count(&app.state, MESSAGES, run).await, 600);

    let unknown = import(&app, Uuid::now_v7(), &["help"]).await;
    assert_eq!(unknown.status, StatusCode::NOT_FOUND, "{}", unknown.body);
    let stop = json_request("POST", &format!("/v1/runs/{run}/stop"), &serde_json::json!({}));
    assert_eq!(send(app.router(), stop).await.status, StatusCode::OK);
    let stopped = import(&app, run, &["help"]).await;
    assert_eq!(stopped.status, StatusCode::CONFLICT, "{}", stopped.body);
}

/// A run of own messages has no end to count down to, so it promises no slot in five seconds.
#[tokio::test]
async fn a_run_of_own_messages_does_not_promise_its_slot() {
    let mut config = common::test_config();
    config.max_runs = 1;
    let app = app!(Options {
        config,
        ..Options::default()
    });
    own_run(&app, None).await;
    let full = common::create_run(&app, serde_json::json!({ "event": common::event_id() })).await;
    assert_eq!(full.status, StatusCode::TOO_MANY_REQUESTS, "{}", full.body);
    assert_eq!(full.headers["retry-after"], "60");
}

/// Finds a town in every text, and only when it looks in the Philippines.
struct Philippines;

impl siaga_core::Geocoder for Philippines {
    fn geocode(&self, _text: &str, _bbox: &siaga_contract::BoundingBox) -> Option<siaga_core::Place> {
        None
    }

    fn geocode_in_country(&self, text: &str, country: &str) -> Option<siaga_core::Place> {
        (country == "PH")
            .then(|| common::OneTown.geocode_in_country(text, country))
            .flatten()
    }
}

#[tokio::test]
async fn towns_of_an_own_list_are_looked_up_in_its_country() {
    let app = app!(Options {
        geo: Some(Arc::new(Philippines)),
        ..Options::default()
    });
    for bad in ["ph", "PHL", ""] {
        let body = serde_json::json!({ "event": "own_messages", "country": bad });
        let reply = common::create_run(&app, body).await;
        assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{bad:?}: {}", reply.body);
    }
    // The posts of an event are looked up in the event's own area.
    let body = serde_json::json!({ "event": common::event_id(), "country": "PH" });
    let reply = common::create_run(&app, body).await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{}", reply.body);

    let there = own_run(&app, Some("PH")).await;
    let nowhere = own_run(&app, None).await;
    // Another screen that opens the run learns it too.
    for (run, country) in [(there, Some("PH")), (nowhere, None)] {
        let reply = send(app.router(), get(&format!("/v1/runs/{run}"))).await;
        let run: Run = serde_json::from_value(reply.body).unwrap();
        assert_eq!(run.country.as_deref(), country);
    }
    for run in [there, nowhere] {
        let reply = import(&app, run, &["we are trapped on the roof, please send a boat"]).await;
        assert_eq!(reply.status, StatusCode::ACCEPTED, "{}", reply.body);
    }
    decide_all(&app).await;
    answer_extractions(&app).await;
    let mut only_map = only_gate(0);
    only_map.cluster = true;
    let mut workers = spawn_workers(&app.state, only_map);
    let waiting = "SELECT count(*) FROM jobs WHERE run_id = $1 AND kind = 'cluster'";
    for run in [there, nowhere] {
        assert!(eventually(20, || async { count(&app.state, waiting, run).await == 0 }).await);
    }
    app.state.shutdown.cancel();
    while workers.join_next().await.is_some() {}
    let incidents = "SELECT count(*) FROM incidents WHERE run_id = $1";
    assert_eq!(count(&app.state, incidents, there).await, 1);
    assert_eq!(count(&app.state, incidents, nowhere).await, 0);
}

#[tokio::test]
async fn the_per_ip_limit_answers_429() {
    let mut config = common::test_config();
    config.rate_per_ip = 3;
    let app = app!(Options {
        config,
        ..Options::default()
    });
    let mut last = StatusCode::OK;
    for _ in 0..4 {
        last = send(app.router(), get("/v1/events")).await.status;
    }
    assert_eq!(last, StatusCode::TOO_MANY_REQUESTS);
    // Health checks are not limited.
    assert_eq!(send(app.router(), get("/healthz")).await.status, StatusCode::OK);
}

#[tokio::test]
async fn expired_runs_are_deleted_with_everything_in_them() {
    let app = app!();
    let run = decided_run(&app, 5).await;
    sqlx::query("UPDATE runs SET expires_at = now() - interval '1 second', created_at = now() - interval '24 hours' WHERE id = $1")
        .bind(run)
        .execute(&app.state.pool)
        .await
        .unwrap();
    assert_eq!(
        send(app.router(), get(&format!("/v1/runs/{run}"))).await.status,
        StatusCode::NOT_FOUND
    );
    maintenance::expire(&app.state).await.unwrap();
    assert_eq!(
        count(&app.state, "SELECT count(*) FROM runs WHERE id = $1", run).await,
        0
    );
    assert_eq!(count(&app.state, MESSAGES, run).await, 0);
    assert_eq!(count(&app.state, DECISIONS, run).await, 0);
    assert_eq!(
        count(
            &app.state,
            "SELECT count(*) FROM run_events WHERE run_id = $1",
            run
        )
        .await,
        0
    );
    // The audit log outlives the run.
    assert!(
        count(
            &app.state,
            "SELECT count(*) FROM audit_log WHERE run_id = $1",
            run
        )
        .await
            > 0
    );
}

#[tokio::test]
async fn the_log_of_a_run_is_sealed_entry_by_entry_and_outlives_the_run() {
    let app = app!();
    let run = new_run(&app, true).await;
    let other = new_run(&app, true).await;
    for (method, what, body) in [
        ("PUT", "alpha", serde_json::json!({ "alpha": 0.1 })),
        ("PUT", "guardrail", serde_json::json!({ "auto": false })),
        ("POST", "stop", serde_json::Value::Null),
    ] {
        let reply = send(
            app.router(),
            json_request(method, &format!("/v1/runs/{run}/{what}"), &body),
        )
        .await;
        assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    }
    let log = common::sealed_log(&app, run).await;
    let kinds: Vec<&str> = log.iter().map(|e| e["kind"].as_str().unwrap()).collect();
    assert_eq!(kinds, ["run_created", "alpha", "guardrail_mode", "run_control"]);
    assert_eq!(log[1]["actor"], "operator");
    assert_eq!(log[1]["payload"]["to"], 0.1);
    assert!(log.is_sorted_by_key(|e| e["at"].as_str().unwrap()));
    // Each run has a chain of its own.
    assert_eq!(common::sealed_log(&app, other).await.len(), 1);

    for change in [
        "UPDATE audit_log SET actor = 'somebody else'",
        "DELETE FROM audit_log",
    ] {
        let refused = sqlx::query(change).execute(&app.state.pool).await.unwrap_err();
        assert!(refused.to_string().contains("append-only"), "{refused}");
    }
    sqlx::query("DELETE FROM runs WHERE id = $1")
        .bind(run)
        .execute(&app.state.pool)
        .await
        .unwrap();
    assert_eq!(common::sealed_log(&app, run).await, log);
    let unknown = send(app.router(), get(&format!("/v1/runs/{}/audit", Uuid::now_v7()))).await;
    assert_eq!(unknown.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn changes_made_at_once_each_get_their_place_in_the_sealed_log() {
    let app = app!();
    let run = decided_run(&app, 12).await;
    let ids: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM messages WHERE run_id = $1")
        .bind(run)
        .fetch_all(&app.state.pool)
        .await
        .unwrap();
    let mut requests: Vec<_> = ids.iter().map(|id| acknowledge(*id)).collect();
    for alpha in [0.1, 0.02, 0.1, 0.05] {
        let body = serde_json::json!({ "alpha": alpha });
        requests.push(json_request("PUT", &format!("/v1/runs/{run}/alpha"), &body));
    }
    let mut tasks = tokio::task::JoinSet::new();
    for request in requests {
        tasks.spawn(send(app.router(), request));
    }
    while let Some(reply) = tasks.join_next().await {
        let reply = reply.unwrap();
        assert!(reply.status.is_success(), "{}", reply.body);
    }
    let log = common::sealed_log(&app, run).await;
    assert_eq!(log.iter().filter(|e| e["kind"] == "action").count(), 12);
}

#[tokio::test]
async fn the_stream_starts_with_a_snapshot_and_resumes_from_last_event_id() {
    let app = app!();
    let run = decided_run(&app, 20).await;
    let head: i64 = sqlx::query_scalar("SELECT last_seq FROM runs WHERE id = $1")
        .bind(run)
        .fetch_one(&app.state.pool)
        .await
        .unwrap();
    assert!(head >= 22, "run.state, llm.state and 20 decisions");

    // A new connection: the four state events, all at the head id.
    let response = app
        .router()
        .oneshot(get(&format!("/v1/runs/{run}/stream")))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        response.headers().get("content-type").unwrap(),
        "text/event-stream"
    );
    let frames = common::read_frames(response.into_body(), 4, 5).await;
    let names: Vec<&str> = frames.iter().map(|f| f.event.as_str()).collect();
    assert_eq!(
        names,
        ["run.state", "llm.state", "queue.snapshot", "guarantee.updated"]
    );
    assert!(frames.iter().all(|f| f.id == Some(head)));
    let snapshot: QueueSnapshot = serde_json::from_value(frames[2].data.clone()).unwrap();
    assert_eq!(snapshot.decided, 20);

    // Resuming from id 2 replays exactly the missed events, in order.
    let request = Request::builder()
        .uri(format!("/v1/runs/{run}/stream"))
        .header("last-event-id", "2")
        .body(Body::empty())
        .unwrap();
    let response = app.router().oneshot(request).await.unwrap();
    let frames = common::read_frames(response.into_body(), (head - 2) as usize, 5).await;
    let ids: Vec<i64> = frames.iter().filter_map(|f| f.id).collect();
    assert_eq!(ids, (3..=head).collect::<Vec<_>>());
    assert!(frames.iter().all(|f| f.event == "message.decided"));
    for f in &frames {
        let _: siaga_contract::MessageDecided = serde_json::from_value(f.data.clone()).unwrap();
    }

    // New events reach an open stream.
    let request = Request::builder()
        .uri(format!("/v1/runs/{run}/stream"))
        .header("last-event-id", head.to_string())
        .body(Body::empty())
        .unwrap();
    let response = app.router().oneshot(request).await.unwrap();
    let reader = tokio::spawn(common::read_frames(response.into_body(), 1, 5));
    tokio::time::sleep(Duration::from_millis(100)).await;
    send(
        app.router(),
        json_request("POST", &format!("/v1/runs/{run}/resume"), &serde_json::json!({})),
    )
    .await;
    let frames = reader.await.unwrap();
    assert_eq!(frames.len(), 1);
    assert_eq!(frames[0].event, "run.state");
    assert_eq!(frames[0].id, Some(head + 1));
    assert_eq!(frames[0].data["status"], "playing");
}

#[tokio::test]
async fn a_client_too_far_behind_gets_a_fresh_snapshot() {
    let app = app!();
    let run = decided_run(&app, 1100).await;
    let request = Request::builder()
        .uri(format!("/v1/runs/{run}/stream"))
        .header("last-event-id", "1")
        .body(Body::empty())
        .unwrap();
    let response = app.router().oneshot(request).await.unwrap();
    let frames = common::read_frames(response.into_body(), 4, 10).await;
    assert_eq!(frames[2].event, "queue.snapshot");
    let snapshot: QueueSnapshot = serde_json::from_value(frames[2].data.clone()).unwrap();
    assert_eq!(snapshot.decided, 1100);
}

#[tokio::test]
async fn a_browser_that_has_everything_of_a_run_that_is_over_is_turned_away() {
    let app = app!();
    let run = decided_run(&app, 3).await;
    let stop = json_request("POST", &format!("/v1/runs/{run}/stop"), &serde_json::json!({}));
    assert_eq!(send(app.router(), stop).await.status, StatusCode::OK);
    let head = count(&app.state, "SELECT last_seq FROM runs WHERE id = $1", run).await;
    // A browser comes back by itself when a stream ends, and says what it has.
    let back = async |last: i64| {
        let mut request = get(&format!("/v1/runs/{run}/stream"));
        request.headers_mut().insert("last-event-id", last.into());
        app.router().oneshot(request).await.unwrap().status()
    };
    assert_eq!(back(head).await, StatusCode::OK, "its last events may still land");
    sqlx::query("UPDATE runs SET stopped_at = stopped_at - interval '61 seconds' WHERE id = $1")
        .bind(run)
        .execute(&app.state.pool)
        .await
        .unwrap();
    assert_eq!(back(head).await, StatusCode::NO_CONTENT);
    assert_eq!(back(head - 1).await, StatusCode::OK, "it missed one");
    drop(watch(app.router(), run).await);
}

#[tokio::test]
async fn a_replay_streams_every_message_in_event_time_order() {
    let app = app!(Options {
        embedder: Arc::new(common::SpreadEmbedder::default()),
        ..Options::default()
    });
    let mut workers = spawn_workers(
        &app.state,
        Workers {
            gate: 2,
            extract: 1,
            cluster: false,
            replay: true,
            tickers: true,
            listener: true,
        },
    );
    let run = new_run(&app, false).await;
    let total = common::corpus_len() as i64;
    let response = app
        .router()
        .oneshot(get(&format!("/v1/runs/{run}/stream")))
        .await
        .unwrap();
    let frames = common::read_until(response.into_body(), 60, |frames| {
        frames.iter().filter(|f| f.event == "message.decided").count() as i64 == total
            && frames
                .iter()
                .any(|f| f.event == "run.state" && f.data["status"] == "stopped")
    })
    .await;
    app.state.shutdown.cancel();
    while workers.join_next().await.is_some() {}

    let decided: Vec<&common::Frame> = frames.iter().filter(|f| f.event == "message.decided").collect();
    assert_eq!(
        decided.len() as i64,
        total,
        "every corpus message was decided and streamed"
    );
    let ids: Vec<i64> = frames.iter().skip(4).filter_map(|f| f.id).collect();
    assert!(
        ids.windows(2).all(|w| w[1] == w[0] + 1),
        "ids are a gapless sequence"
    );
    // Replayed messages carry the replay origin and their original event time.
    assert!(decided.iter().all(|f| f.data["origin"] == "replay"));
    assert!(
        frames.iter().any(
            |f| f.event == "guarantee.updated" && f.data["guarantees"][0]["running_n"].as_u64() > Some(0)
        )
    );
    assert!(
        frames
            .iter()
            .any(|f| f.event == "extraction.done" && f.data["status"] == "breaker")
    );
    let run_state = frames.iter().rev().find(|f| f.event == "run.state").unwrap();
    assert_eq!(run_state.data["status"], "stopped");
    // Event-time order of storage follows the corpus.
    let ts: Vec<f64> =
        sqlx::query_scalar("SELECT t FROM messages WHERE run_id = $1 ORDER BY received_at, id")
            .bind(run)
            .fetch_all(&app.state.pool)
            .await
            .unwrap();
    assert!(ts.windows(2).all(|w| w[0] <= w[1]));
}

/// Counts the statements sent on this thread. A test has a thread of its own, so these are its
/// server's.
#[derive(Clone, Default)]
struct Statements(Arc<AtomicUsize>);

impl<S: tracing::Subscriber> tracing_subscriber::Layer<S> for Statements {
    fn on_event(&self, event: &tracing::Event<'_>, _: tracing_subscriber::layer::Context<'_, S>) {
        if event.metadata().target() == "sqlx::query" {
            self.0.fetch_add(1, Ordering::SeqCst);
        }
    }
}

/// A hosted database limits what may be read from it in a month, and most of the time nobody is
/// watching a run. The server must not spend that on asking again and again whether there is work.
#[tokio::test]
async fn an_idle_server_leaves_the_database_alone_until_a_run_starts() {
    let statements = Statements::default();
    let _counting = tracing_subscriber::registry()
        .with(statements.clone())
        .set_default();
    let app = app!();
    let mut workers = spawn_workers(&app.state, Workers::from_config(&app.state.config));
    // Every loop looks at the start and finds nothing to do.
    tokio::time::sleep(Duration::from_secs(1)).await;
    let before = statements.0.load(Ordering::SeqCst);
    assert!(before > 0, "the statements are counted");
    tokio::time::sleep(Duration::from_secs(2)).await;
    let idle = statements.0.load(Ordering::SeqCst) - before;
    assert!(idle <= 2, "{idle} statements in 2 s with no run");

    let run = new_run(&app, false).await;
    assert!(
        eventually(3, || async { count(&app.state, DECISIONS, run).await > 0 }).await,
        "a new run starts at once, not when the server looks again"
    );
    app.state.shutdown.cancel();
    while workers.join_next().await.is_some() {}
}

#[tokio::test]
async fn one_client_cannot_hold_every_slot_or_stream() {
    let mut config = common::test_config();
    config.max_runs_per_ip = 2;
    config.max_streams_per_ip = 2;
    config.controls_per_run = 3;
    let app = app!(Options {
        config,
        ..Options::default()
    });
    let run = new_run(&app, true).await;
    new_run(&app, true).await;
    let third = common::create_run(&app, serde_json::json!({ "event": common::event_id() })).await;
    assert_eq!(third.status, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(third.body["code"], "too_many_runs");

    // Open streams are capped per client; closing one frees its slot.
    let open = || async {
        app.router()
            .oneshot(get(&format!("/v1/runs/{run}/stream")))
            .await
            .unwrap()
    };
    let a = open().await;
    let b = open().await;
    assert_eq!(a.status(), StatusCode::OK);
    assert_eq!(b.status(), StatusCode::OK);
    assert_eq!(open().await.status(), StatusCode::TOO_MANY_REQUESTS);
    drop(a);
    assert_eq!(open().await.status(), StatusCode::OK);

    // Controls are limited per run.
    let mut last = StatusCode::OK;
    for i in 0..4 {
        let uri = format!("/v1/runs/{run}/{}", if i % 2 == 0 { "resume" } else { "pause" });
        last = send(app.router(), json_request("POST", &uri, &serde_json::json!({})))
            .await
            .status;
    }
    assert_eq!(last, StatusCode::TOO_MANY_REQUESTS);
}

#[tokio::test]
async fn a_run_playing_too_long_is_stopped() {
    let app = app!();
    let run = new_run(&app, false).await;
    sqlx::query("UPDATE runs SET created_at = now() - interval '2 hours' WHERE id = $1")
        .bind(run)
        .execute(&app.state.pool)
        .await
        .unwrap();
    maintenance::stop_idle(&app.state).await.unwrap();
    assert_eq!(status_of(&app, run).await, "stopped");
}

/// Opens a run's stream; the viewer is there until the reply is dropped.
async fn watch(router: axum::Router, run: Uuid) -> axum::response::Response {
    let reply = router
        .oneshot(get(&format!("/v1/runs/{run}/stream")))
        .await
        .unwrap();
    assert_eq!(reply.status(), StatusCode::OK);
    reply
}

/// What a page sends when it closes.
async fn leave(app: &common::TestApp, run: Uuid) -> StatusCode {
    let uri = format!("/v1/runs/{run}/leave");
    send(app.router(), json_request("POST", &uri, &serde_json::json!({})))
        .await
        .status
}

/// Moves the last time that every run was watched back, as if that much time had gone by.
async fn unseen_for(app: &common::TestApp, seconds: f64) {
    sqlx::query("UPDATE runs SET seen_at = seen_at - make_interval(secs => $1)")
        .bind(seconds)
        .execute(&app.state.pool)
        .await
        .unwrap();
}

async fn status_of(app: &common::TestApp, run: Uuid) -> String {
    sqlx::query_scalar("SELECT status FROM runs WHERE id = $1")
        .bind(run)
        .fetch_one(&app.state.pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn a_run_that_its_viewers_left_is_stopped() {
    let app = app!();
    let (left, watched, never_watched) = (
        new_run(&app, false).await,
        new_run(&app, false).await,
        new_run(&app, false).await,
    );
    drop(watch(app.router(), left).await);
    // The viewer of this one is on another process of the same server.
    let elsewhere = app.sibling(Arc::new(HashEmbedder::new(384)));
    let _viewer = watch(siaga_server::router(elsewhere.clone()), watched).await;

    // A viewer who comes back soon finds the run as it was.
    unseen_for(&app, 60.0).await;
    maintenance::stop_idle(&app.state).await.unwrap();
    assert_eq!(status_of(&app, left).await, "playing");

    unseen_for(&app, 300.0).await;
    maintenance::stop_idle(&elsewhere).await.unwrap();
    maintenance::stop_idle(&app.state).await.unwrap();
    assert_eq!(status_of(&app, left).await, "stopped");
    assert_eq!(status_of(&app, watched).await, "playing");
    // An agent may follow a run over the API alone.
    assert_eq!(status_of(&app, never_watched).await, "playing");
}

#[tokio::test]
async fn closing_the_last_page_on_a_run_stops_it() {
    let mut config = common::test_config();
    config.max_runs = 1;
    config.max_runs_per_ip = 1;
    let app = app!(Options {
        config,
        ..Options::default()
    });
    let run = new_run(&app, false).await;
    let (one, other) = (watch(app.router(), run).await, watch(app.router(), run).await);
    drop(one);
    assert_eq!(leave(&app, run).await, StatusCode::NO_CONTENT);
    unseen_for(&app, 30.0).await;
    maintenance::stop_idle(&app.state).await.unwrap();
    assert_eq!(status_of(&app, run).await, "playing", "another screen shows it");

    // A page that reloads leaves and comes back.
    drop(other);
    leave(&app, run).await;
    let reloaded = watch(app.router(), run).await;
    unseen_for(&app, 30.0).await;
    drop(reloaded);
    maintenance::stop_idle(&app.state).await.unwrap();
    assert_eq!(status_of(&app, run).await, "playing", "the page came back");

    leave(&app, run).await;
    // The next run does not wait for the end of this one.
    new_run(&app, false).await;
    maintenance::stop_idle(&app.state).await.unwrap();
    assert_eq!(status_of(&app, run).await, "playing", "it may still be a reload");
    unseen_for(&app, 30.0).await;
    maintenance::stop_idle(&app.state).await.unwrap();
    assert_eq!(status_of(&app, run).await, "stopped");
    let log = common::sealed_log(&app, run).await;
    let end = log.last().unwrap();
    assert_eq!(
        (&end["actor"], &end["kind"]),
        (&"server".into(), &"idle_stop".into())
    );
    assert_eq!(leave(&app, Uuid::now_v7()).await, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn a_server_can_keep_the_runs_that_nobody_watches() {
    let zero = |key: &str| (key == "SIAGA_RUN_LEFT_S").then(|| "0".to_owned());
    let mut config = common::test_config();
    config.run_left = siaga_server::Config::from_lookup(zero).unwrap().run_left;
    let app = app!(Options {
        config,
        ..Options::default()
    });
    let run = new_run(&app, false).await;
    drop(watch(app.router(), run).await);
    leave(&app, run).await;
    unseen_for(&app, 12.0 * 3600.0).await;
    maintenance::stop_idle(&app.state).await.unwrap();
    assert_eq!(status_of(&app, run).await, "playing");
}

#[tokio::test]
async fn a_restart_does_not_send_the_downtime_at_once() {
    // Real event time (no compression): 600 posts over about 3 days.
    let app = app!(Options {
        catalog: common::catalog(1.0, |_| {}),
        ..Options::default()
    });
    let reply = common::create_run(
        &app,
        serde_json::json!({ "event": common::event_id(), "speed": 60 }),
    )
    .await;
    assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.body);
    let run: Uuid = reply.body["id"].as_str().unwrap().parse().unwrap();
    // The server was down for 10 minutes: at 60x that is 10 hours of posts.
    sqlx::query("UPDATE runs SET ticked_at = now() - interval '10 minutes' WHERE id = $1")
        .bind(run)
        .execute(&app.state.pool)
        .await
        .unwrap();
    siaga_server::replay::tick(&app.state, &mut std::collections::HashMap::new())
        .await
        .unwrap();
    let event_t: f64 = sqlx::query_scalar("SELECT event_t FROM runs WHERE id = $1")
        .bind(run)
        .fetch_one(&app.state.pool)
        .await
        .unwrap();
    let max_t = siaga_server::replay::MAX_TICK_GAP_S * 60.0;
    assert!(
        event_t > 0.0 && event_t <= max_t,
        "event_t {event_t}, at most {max_t}"
    );
    let due = common::corpus_times().iter().filter(|&&t| t <= event_t).count() as i64;
    assert_eq!(count(&app.state, MESSAGES, run).await, due);
    assert!(due < 5, "{due} posts stored in one tick");
}

#[tokio::test]
async fn a_long_silence_in_the_data_is_cut_short() {
    let app = app!(Options {
        catalog: common::catalog(1.0, |_| {}),
        ..Options::default()
    });
    let run = new_run(&app, false).await;
    let times = common::corpus_times();
    let sent = (1..times.len())
        .max_by(|&a, &b| (times[a] - times[a - 1]).total_cmp(&(times[b] - times[b - 1])))
        .unwrap();
    let (last, next) = (times[sent - 1], times[sent]);
    let played = siaga_server::replay::MAX_SILENCE_S;
    assert!(
        next - last > 4.0 * played,
        "the corpus has a silence of {} s",
        next - last
    );
    // One tick plays a second: at most 1200 s at the highest speed, 60 s here.
    for (clock, goes_on) in [(last + played - 600.0, false), (last + played - 1.0, true)] {
        sqlx::query(
            "UPDATE runs SET speed = 60, replay_pos = $2, event_t = $3, ticked_at = now() - interval '1 second'
             WHERE id = $1",
        )
        .bind(run)
        .bind(sent as i32)
        .bind(clock)
        .execute(&app.state.pool)
        .await
        .unwrap();
        siaga_server::replay::tick(&app.state, &mut std::collections::HashMap::new())
            .await
            .unwrap();
        let (pos, event_t): (i32, f64) = sqlx::query_as("SELECT replay_pos, event_t FROM runs WHERE id = $1")
            .bind(run)
            .fetch_one(&app.state.pool)
            .await
            .unwrap();
        if goes_on {
            assert_eq!((pos as usize, event_t), (sent + 1, next));
        } else {
            assert_eq!(pos as usize, sent, "nothing is due yet");
            assert!(
                event_t > clock && event_t < clock + 121.0,
                "{event_t} after {clock}"
            );
        }
        // Progress counts messages: the clock jumps over the silence.
        let share = f64::from(pos) / times.len() as f64;
        let api = send(app.router(), get(&format!("/v1/runs/{run}"))).await.body["progress"].clone();
        let streamed: serde_json::Value = sqlx::query_scalar(
            "SELECT payload -> 'progress' FROM run_events
              WHERE run_id = $1 AND kind = 'run.state' ORDER BY seq DESC LIMIT 1",
        )
        .bind(run)
        .fetch_one(&app.state.pool)
        .await
        .unwrap();
        for progress in [api, streamed] {
            assert!(
                (progress.as_f64().unwrap() - share).abs() < 1e-6,
                "{progress} with {pos} of {} messages sent",
                times.len()
            );
        }
    }
}

#[tokio::test]
async fn a_promotion_or_an_action_does_not_undo_a_miss() {
    let app = app!();
    let run = decided_run(&app, 120).await;
    // The highest certified alpha has the highest thresholds, so some messages fall below them.
    let put = send(
        app.router(),
        json_request(
            "PUT",
            &format!("/v1/runs/{run}/alpha"),
            &serde_json::json!({ "alpha": 0.1 }),
        ),
    )
    .await;
    assert_eq!(put.status, StatusCode::OK, "{}", put.body);
    let g: GuaranteeUpdated = serde_json::from_value(
        send(app.router(), get(&format!("/v1/runs/{run}/guarantee")))
            .await
            .body,
    )
    .unwrap();
    let tau = |i: usize| {
        g.guarantees[i]
            .tau
            .filter(|_| g.guarantees[i].active)
            .unwrap_or(f64::INFINITY)
    };
    let below: Vec<Uuid> = sqlx::query_scalar(
        "SELECT message_id FROM decisions WHERE run_id = $1 AND s0 < $2 AND s1 < $3 ORDER BY message_id LIMIT 3",
    )
    .bind(run)
    .bind(tau(0))
    .bind(tau(1))
    .fetch_all(&app.state.pool)
    .await
    .unwrap();
    assert_eq!(below.len(), 3, "the run needs messages below the line");
    // Urgent, as a replayed post's dataset label says.
    sqlx::query("UPDATE messages SET is_p0 = true, label = 'requests_or_urgent_needs' WHERE id = ANY($1)")
        .bind(&below)
        .execute(&app.state.pool)
        .await
        .unwrap();
    let missed = |app: &common::TestApp| {
        let r = app.router();
        async move {
            let g: GuaranteeUpdated =
                serde_json::from_value(send(r, get(&format!("/v1/runs/{run}/guarantee"))).await.body)
                    .unwrap();
            (
                g.guarantees[0].running_n,
                g.guarantees[0].running_missed,
                g.queued,
            )
        }
    };
    let (n, before, queued_before) = missed(&app).await;
    assert!(n >= 3);
    assert_eq!(before, 3);

    // The LLM promotes one and a dispatcher acts on another: both join the queue...
    sqlx::query(
        "INSERT INTO extractions (message_id, run_id, status, origin, promoted) VALUES ($1, $2, 'ok', 'live', true)",
    )
    .bind(below[0])
    .bind(run)
    .execute(&app.state.pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO actions (id, run_id, message_id, idempotency_key, request_hash, action)
         VALUES ($1, $2, $3, 'k1', '\\x00', 'acknowledge')",
    )
    .bind(Uuid::now_v7())
    .bind(run)
    .bind(below[1])
    .execute(&app.state.pool)
    .await
    .unwrap();
    let (_, after, queued_after) = missed(&app).await;
    assert_eq!(queued_after, queued_before + 2);
    // ...but the gate still missed them.
    assert_eq!(after, 3);
}

#[tokio::test]
async fn llm_quota_counts_hold_under_concurrency_and_across_days() {
    use siaga_llm::ledger::{Refused, Taken};
    use siaga_server::llm_quota::PgQuotaLedger;
    let app = app!();
    let ledger = PgQuotaLedger::new(app.state.pool.clone());
    let day = chrono::NaiveDate::from_ymd_opt(2026, 12, 6).unwrap();

    // 40 concurrent requests from 2 runs against a daily limit of 10: exactly 10 are counted.
    let mut runs = Vec::new();
    for _ in 0..2 {
        runs.push(new_run(&app, true).await);
    }
    let mut tasks = tokio::task::JoinSet::new();
    for i in 0..40 {
        let (ledger, run) = (ledger.clone(), runs[i % runs.len()]);
        tasks.spawn(async move { ledger.try_take(run, day, 100, 10).await.unwrap() });
    }
    let mut taken = 0;
    while let Some(result) = tasks.join_next().await {
        match result.unwrap() {
            Ok(_) => taken += 1,
            Err(refused) => assert_eq!(refused, Refused::Day),
        }
    }
    assert_eq!(taken, 10);
    let used: i32 = sqlx::query_scalar("SELECT used FROM llm_daily WHERE day = $1")
        .bind(day)
        .fetch_one(&app.state.pool)
        .await
        .unwrap();
    assert_eq!(used, 10);
    let run_total: i64 = sqlx::query_scalar("SELECT sum(llm_used)::bigint FROM runs WHERE id = ANY($1)")
        .bind(&runs)
        .fetch_one(&app.state.pool)
        .await
        .unwrap();
    assert_eq!(run_total, 10, "a refused day counts nothing against the run");

    // The per-run limit, then a new day for the same run.
    let run = new_run(&app, true).await;
    let next = day.succ_opt().unwrap();
    for n in 1..=3 {
        assert_eq!(
            ledger.try_take(run, next, 3, 50).await.unwrap(),
            Ok(Taken {
                run_used: n,
                day_used: n
            })
        );
    }
    assert_eq!(
        ledger.try_take(run, next, 3, 50).await.unwrap(),
        Err(Refused::Run)
    );
    let day_used: i32 = sqlx::query_scalar("SELECT used FROM llm_daily WHERE day = $1")
        .bind(next)
        .fetch_one(&app.state.pool)
        .await
        .unwrap();
    assert_eq!(day_used, 3, "a refused run counts nothing against the day");

    // A run that does not exist (deleted) has no budget.
    assert_eq!(
        ledger.try_take(Uuid::now_v7(), next, 3, 50).await.unwrap(),
        Err(Refused::Run)
    );
}

#[tokio::test]
async fn llm_answers_are_kept_in_postgres_and_expire() {
    use siaga_llm::store::AnswerStore;
    use siaga_server::llm_answers::PgAnswerStore;
    let app = app!();
    let store = PgAnswerStore::new(app.state.pool.clone());
    let key = siaga_llm::cache_key("water rising on Main St");
    assert_eq!(store.get(&key).await.unwrap(), None);

    let answer = siaga_llm::CachedAnswer {
        answer: serde_json::json!({ "summary": "Two people need rescue.", "people": 2 }),
        model: "mock/model:free".to_owned(),
    };
    store.put(&key, &answer).await.unwrap();
    // Another process on the same database reads it back unchanged.
    let other = PgAnswerStore::new(app.state.pool.clone());
    assert_eq!(other.get(&key).await.unwrap(), Some(answer));

    // Housekeeping deletes answers older than 30 days.
    sqlx::query("UPDATE llm_answers SET created_at = now() - interval '31 days'")
        .execute(&app.state.pool)
        .await
        .unwrap();
    maintenance::expire(&app.state).await.unwrap();
    assert_eq!(store.get(&key).await.unwrap(), None);
}

#[tokio::test]
async fn a_replay_waits_while_the_gate_is_behind() {
    // Real event time (no compression), so one tick cannot finish the run.
    let app = app!(Options {
        catalog: common::catalog(1.0, |_| {}),
        ..Options::default()
    });
    let run = new_run(&app, false).await;
    let limit = siaga_server::replay::BACKLOG_BATCHES * app.state.config.gate_batch;
    for (queued, plays) in [(limit + 1, false), (limit, true)] {
        app.state.queue_depth.store(queued, Ordering::Relaxed);
        sqlx::query("UPDATE runs SET ticked_at = now() - interval '1 second' WHERE id = $1")
            .bind(run)
            .execute(&app.state.pool)
            .await
            .unwrap();
        siaga_server::replay::tick(&app.state, &mut std::collections::HashMap::new())
            .await
            .unwrap();
        let event_t: f64 = sqlx::query_scalar("SELECT event_t FROM runs WHERE id = $1")
            .bind(run)
            .fetch_one(&app.state.pool)
            .await
            .unwrap();
        assert_eq!(event_t > 0.0, plays, "{queued} gate jobs queued");
    }
}

/// Answers like the LLM switched off, except for the first request: that one waits for `release`,
/// as a call waits for its rate-limit slot.
#[derive(Debug, Default)]
struct OneWaitingCall {
    off: OffExtractor,
    taken: AtomicBool,
    release: tokio::sync::Notify,
}

#[async_trait]
impl Extractor for OneWaitingCall {
    async fn extract(&self, request: &ExtractRequest) -> ExtractOutcome {
        if !self.taken.swap(true, Ordering::SeqCst) {
            self.release.notified().await;
        }
        self.off.extract(request).await
    }

    fn state(&self, run_id: Uuid) -> LlmState {
        self.off.state(run_id)
    }

    fn set_mode(&self, run_id: Uuid, mode: LlmMode) -> LlmState {
        self.off.set_mode(run_id, mode)
    }
}

/// An extraction job for every message of the run, whatever the gate decided.
async fn queue_every_extraction(app: &common::TestApp, run: Uuid) {
    let messages: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM messages WHERE run_id = $1")
        .bind(run)
        .fetch_all(&app.state.pool)
        .await
        .unwrap();
    let mut conn = app.state.pool.acquire().await.unwrap();
    siaga_server::jobs::enqueue(
        &mut conn,
        siaga_server::jobs::JobKind::Extract,
        &vec![run; messages.len()],
        &messages,
        &vec![None; messages.len()],
    )
    .await
    .unwrap();
}

/// One worker and one call that waits: the extractions behind it come out meanwhile, and the
/// worker finishes the waiting one before it stops.
#[tokio::test]
async fn a_waiting_llm_call_does_not_hold_up_the_extractions_behind_it() {
    let extractor = Arc::new(OneWaitingCall::default());
    let app = app!(Options {
        extractor: extractor.clone(),
        ..Options::default()
    });
    let run = decided_run(&app, 12).await;
    queue_every_extraction(&app, run).await;

    let mut one_worker = only_gate(0);
    one_worker.extract = 1;
    let mut workers = spawn_workers(&app.state, one_worker);
    // Eleven of the twelve, while the first call still waits.
    assert!(eventually(10, || async { count(&app.state, EXTRACTED, run).await == 11 }).await);
    app.state.shutdown.cancel();
    extractor.release.notify_one();
    while workers.join_next().await.is_some() {}
    assert_eq!(count(&app.state, EXTRACTED, run).await, 12);
}

/// The same with the real extractor, its minute full and more extractions behind the waiting call
/// than a worker can have going on beside it.
#[tokio::test]
async fn a_full_minute_does_not_hold_up_the_extractions_behind_it() {
    let content = r#"{"needs":[],"location":null,"people":null,"urgency":"low","contact":false,"summary":"A report.","emergency":false}"#;
    let answer = serde_json::json!({
        "model": "mock/model",
        "choices": [{ "message": { "role": "assistant", "content": content } }],
        "usage": { "prompt_tokens": 120, "completion_tokens": 40, "cost": 0 }
    });
    let reply = move || {
        let answer = answer.clone();
        async move { axum::Json(answer) }
    };
    let llm = axum::Router::new().route("/chat/completions", axum::routing::post(reply));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut config = LlmConfig::new(vec![Route {
        provider: Provider::OpenRouter,
        base_url: format!("http://{}", listener.local_addr().unwrap()),
        api_key: "key".into(),
        model: "mock/model".into(),
    }]);
    tokio::spawn(async move { axum::serve(listener, llm).await.unwrap() });
    config.limits.per_minute = 2;
    config.limits.per_run = 3;
    let stop = tokio_util::sync::CancellationToken::new();
    let app = app!(Options {
        extractor: Arc::new(LlmExtractor::new(config).with_shutdown(stop.clone())),
        ..Options::default()
    });
    let run = decided_run(&app, 24).await;
    queue_every_extraction(&app, run).await;

    let mut one_worker = only_gate(0);
    one_worker.extract = 1;
    let mut workers = spawn_workers(&app.state, one_worker);
    // Two are answered, the third waits for the next minute, and the run has no call for the rest.
    let all_but_one = eventually(10, || async { count(&app.state, EXTRACTED, run).await == 23 }).await;
    let out = count(&app.state, EXTRACTED, run).await;
    app.state.shutdown.cancel();
    stop.cancel();
    while workers.join_next().await.is_some() {}
    assert!(
        all_but_one,
        "{out} of 24 extractions came out while one call waited"
    );
}

/// Remembers whether each extraction was allowed to call the LLM.
#[derive(Debug, Default)]
struct RecordsMayCall {
    off: OffExtractor,
    seen: std::sync::Mutex<Vec<bool>>,
}

#[async_trait]
impl Extractor for RecordsMayCall {
    async fn extract(&self, request: &ExtractRequest) -> ExtractOutcome {
        self.seen.lock().unwrap().push(request.may_call);
        self.off.extract(request).await
    }

    fn state(&self, run_id: Uuid) -> LlmState {
        self.off.state(run_id)
    }

    fn set_mode(&self, run_id: Uuid, mode: LlmMode) -> LlmState {
        self.off.set_mode(run_id, mode)
    }
}

/// Extraction jobs of the run, run to completion by one worker.
async fn extract_all(app: &common::TestApp, run: Uuid) {
    let mut one_worker = only_gate(0);
    one_worker.extract = 1;
    let mut workers = spawn_workers(&app.state, one_worker);
    assert!(
        eventually(10, || async {
            count(
                &app.state,
                "SELECT count(*) FROM jobs WHERE run_id = $1 AND kind = 'extract'",
                run,
            )
            .await
                == 0
        })
        .await
    );
    app.state.shutdown.cancel();
    while workers.join_next().await.is_some() {}
}

#[tokio::test]
async fn a_stopped_run_asks_the_extractor_for_cached_answers_only() {
    let extractor = Arc::new(RecordsMayCall::default());
    let app = app!(Options {
        extractor: extractor.clone(),
        embedder: Arc::new(common::SpreadEmbedder::default()),
        ..Options::default()
    });
    let run = decided_run(&app, 40).await;
    let stop = send(
        app.router(),
        json_request("POST", &format!("/v1/runs/{run}/stop"), &serde_json::json!({})),
    )
    .await;
    assert_eq!(stop.status, StatusCode::OK, "{}", stop.body);
    extract_all(&app, run).await;
    let seen = extractor.seen.lock().unwrap().clone();
    assert!(!seen.is_empty(), "the queue cards were extracted");
    assert!(seen.iter().all(|may_call| !may_call), "{seen:?}");
}

#[tokio::test]
async fn a_phone_number_never_reaches_the_database() {
    let app = app!();
    let run = new_run(&app, true).await;
    let reply = send(
        app.router(),
        ingest_request(&ingest_body(
            run,
            &["Trapped, call 0812-3456-7890, we are at 18.4655 -66.1057"],
        )),
    )
    .await;
    assert_eq!(reply.status, StatusCode::ACCEPTED, "{}", reply.body);
    let stored: Vec<String> = sqlx::query_scalar("SELECT text_masked FROM messages WHERE run_id = $1")
        .bind(run)
        .fetch_all(&app.state.pool)
        .await
        .unwrap();
    assert_eq!(stored, ["Trapped, call [phone], we are at 18.4655 -66.1057"]);
    let raw_columns = count(
        &app.state,
        "SELECT count(*) FROM information_schema.columns
          WHERE table_name = 'messages' AND column_name = 'text' AND $1::uuid IS NOT NULL",
        run,
    )
    .await;
    assert_eq!(raw_columns, 0);
    // The dedup hash is keyed: an unkeyed SHA-256 of the text as received could be brute-forced
    // back to the number from the masked text, the source and the send time stored beside it.
    let (hash, source, sent_at): (Vec<u8>, String, chrono::DateTime<chrono::Utc>) =
        sqlx::query_as("SELECT content_hash, source, sent_at FROM messages WHERE run_id = $1")
            .bind(run)
            .fetch_one(&app.state.pool)
            .await
            .unwrap();
    let plain = {
        use sha2::Digest;
        sha2::Sha256::new()
            .chain_update(source.as_bytes())
            .chain_update([0])
            .chain_update("Trapped, call 0812-3456-7890, we are at 18.4655 -66.1057".as_bytes())
            .chain_update([0])
            .chain_update(
                sent_at
                    .to_rfc3339_opts(chrono::SecondsFormat::Micros, true)
                    .as_bytes(),
            )
            .finalize()
            .to_vec()
    };
    assert_ne!(
        hash, plain,
        "the dedup hash must not be a plain hash of the raw text"
    );
    // The same words again are still a duplicate: the hash covers the text as received.
    let again = send(
        app.router(),
        ingest_request(&ingest_body(
            run,
            &["Trapped, call 0812-3456-7890, we are at 18.4655 -66.1057"],
        )),
    )
    .await;
    assert_eq!(again.body["duplicates"], 1, "{}", again.body);
}

#[tokio::test]
async fn with_no_certified_threshold_nothing_is_below_the_line() {
    let catalog = common::catalog(1000.0, |c| {
        for e in &mut c.entries {
            if e.alpha == siaga_contract::Alpha::Two {
                e.certifiable = false;
                e.tau = None;
                e.k = None;
                e.ucb = None;
                e.reason = Some("too few calibration positives".into());
            }
        }
    });
    let app = app!(Options {
        catalog,
        ..Options::default()
    });
    let run = decided_run(&app, 30).await;
    // The API refuses such an alpha; a calibration replaced under a live run is how a run gets
    // there. Then every message goes to a human, and the summary must agree with the queue.
    sqlx::query("UPDATE runs SET alpha = 0.02 WHERE id = $1")
        .bind(run)
        .execute(&app.state.pool)
        .await
        .unwrap();
    let page: SummaryPage = serde_json::from_value(
        send(app.router(), get(&format!("/v1/runs/{run}/summary")))
            .await
            .body,
    )
    .unwrap();
    assert_eq!(page.total, 0);
    assert!(page.items.is_empty());
    let queue: QueueSnapshot = serde_json::from_value(
        send(app.router(), get(&format!("/v1/runs/{run}/queue")))
            .await
            .body,
    )
    .unwrap();
    assert_eq!(queue.cards.len(), 30);
    assert_eq!(queue.summary.total, 0);
}

/// A paused run at `alpha` with these webhook messages decided: no dataset labels anywhere.
async fn live_run_of(app: &common::TestApp, alpha: f64, texts: &[String]) -> Uuid {
    let created = common::create_run(
        app,
        serde_json::json!({ "event": common::event_id(), "alpha": alpha, "start_paused": true }),
    )
    .await;
    assert_eq!(created.status, StatusCode::CREATED, "{}", created.body);
    let run: Uuid = created.body["id"].as_str().unwrap().parse().unwrap();
    let refs: Vec<&str> = texts.iter().map(String::as_str).collect();
    let reply = send(app.router(), ingest_request(&ingest_body(run, &refs))).await;
    assert_eq!(reply.status, StatusCode::ACCEPTED);
    decide_all(app).await;
    run
}

async fn live_run_at(app: &common::TestApp, alpha: f64, n: usize) -> Uuid {
    let texts: Vec<String> = (0..n)
        .map(|i| format!("field report {i} near the bridge"))
        .collect();
    live_run_of(app, alpha, &texts).await
}

/// A paused run at `alpha` with `n` decided messages that carry a dataset label (`label`), as a
/// replay's do.
async fn labelled_run_at(
    app: &common::TestApp,
    alpha: f64,
    n: usize,
    label: siaga_contract::HumaidClass,
) -> Uuid {
    let created = common::create_run(
        app,
        serde_json::json!({ "event": common::event_id(), "alpha": alpha, "start_paused": true }),
    )
    .await;
    assert_eq!(created.status, StatusCode::CREATED, "{}", created.body);
    let run: Uuid = created.body["id"].as_str().unwrap().parse().unwrap();
    let messages: Vec<siaga_server::ingest::NewMessage> = (0..n)
        .map(|i| siaga_server::ingest::NewMessage {
            id: Uuid::now_v7(),
            run_id: run,
            source: "replay".to_owned(),
            external_id: Some(format!("post-{i}")),
            text: format!("replayed post {i} about the storm"),
            sent_at: chrono::Utc::now(),
            t: i as f64,
            origin: siaga_contract::Origin::Replay,
            label: Some(label),
        })
        .collect();
    let mut tx = app.state.pool.begin().await.unwrap();
    siaga_server::ingest::store(&mut tx, &app.state.dedup_key, &messages)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    decide_all(app).await;
    run
}

/// Marks `n` messages below the line as urgent requests, as a dispatcher reading the audit lane
/// or the summary would: each one is a labelled miss of the gate.
async fn correct_below_the_line(app: &common::TestApp, run: Uuid, n: usize) -> Vec<Uuid> {
    let page: SummaryPage = serde_json::from_value(
        send(app.router(), get(&format!("/v1/runs/{run}/summary?limit=100")))
            .await
            .body,
    )
    .unwrap();
    assert!(page.items.len() >= n, "only {} below the line", page.items.len());
    let ids: Vec<Uuid> = page.items.iter().take(n).map(|c| c.id).collect();
    for (i, id) in ids.iter().enumerate() {
        let mut request = json_request(
            "POST",
            &format!("/v1/messages/{id}/actions"),
            &serde_json::json!({ "action": "wrong_class", "class": "requests_or_urgent_needs" }),
        );
        request
            .headers_mut()
            .insert("idempotency-key", format!("fix-{i}").parse().unwrap());
        let reply = send(app.router(), request).await;
        assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.body);
    }
    ids
}

#[tokio::test]
async fn dispatcher_corrections_replace_dataset_labels_and_alone_measure_nothing() {
    let app = app!();
    // Webhook messages carry no dataset label. A dispatcher corrects only what they disagree with,
    // so corrections alone are no random sample: they are counted, never turned into a rate.
    let live = live_run_at(&app, 0.1, 60).await;
    correct_below_the_line(&app, live, 12).await;
    let g: GuaranteeUpdated = serde_json::from_value(
        send(app.router(), get(&format!("/v1/runs/{live}/guarantee")))
            .await
            .body,
    )
    .unwrap();
    assert_eq!(g.corrections, Some(12));
    for s in &g.guarantees {
        assert_eq!(s.label_source, siaga_contract::LabelSource::Audit);
        assert_eq!(
            (s.running_n, s.running_missed, s.alarm),
            (0, 0, false),
            "{:?}",
            s.score
        );
    }

    // Replayed messages carry dataset labels; a correction replaces the label of its message.
    let replay = labelled_run_at(&app, 0.1, 60, siaga_contract::HumaidClass::SympathyAndSupport).await;
    let before: GuaranteeUpdated = serde_json::from_value(
        send(app.router(), get(&format!("/v1/runs/{replay}/guarantee")))
            .await
            .body,
    )
    .unwrap();
    assert_eq!(
        before.guarantees[0].label_source,
        siaga_contract::LabelSource::Dataset
    );
    assert_eq!(
        before.guarantees[0].running_n, 0,
        "no dataset label is urgent yet"
    );
    correct_below_the_line(&app, replay, 12).await;
    let after: GuaranteeUpdated = serde_json::from_value(
        send(app.router(), get(&format!("/v1/runs/{replay}/guarantee")))
            .await
            .body,
    )
    .unwrap();
    assert_eq!(after.corrections, Some(12));
    for s in &after.guarantees {
        assert_eq!((s.running_n, s.running_missed), (12, 12), "{:?}", s.score);
        assert!(s.alarm, "twelve corrected misses in twelve: {:?}", s.fnr_lcb);
    }
}

#[tokio::test]
async fn the_guarantee_says_how_far_to_read_to_meet_nine_in_ten_urgent_messages() {
    let app = app!();
    let run = labelled_run_at(&app, 0.1, 60, siaga_contract::HumaidClass::SympathyAndSupport).await;
    let cries: Vec<String> = (0..8)
        .map(|i| format!("family {i} trapped near the bridge"))
        .collect();
    let cries: Vec<&str> = cries.iter().map(String::as_str).collect();
    let sent = send(app.router(), ingest_request(&ingest_body(run, &cries))).await;
    assert_eq!(sent.status, StatusCode::ACCEPTED);
    decide_all(&app).await;
    sqlx::query("UPDATE messages SET origin = 'replay' WHERE run_id = $1 AND text_masked = ANY($2)")
        .bind(run)
        .bind(&cries[..4])
        .execute(&app.state.pool)
        .await
        .unwrap();
    assert_eq!(
        guarantee_of(&app, run).await.reading,
        None,
        "no label calls a message urgent yet"
    );

    let call_urgent = async |ids: &[Uuid]| {
        sqlx::query(
            "UPDATE messages SET label = 'requests_or_urgent_needs', is_p0 = true WHERE id = ANY($1)",
        )
        .bind(ids)
        .execute(&app.state.pool)
        .await
        .unwrap();
    };
    let arrived: Vec<Uuid> =
        sqlx::query_scalar("SELECT id FROM messages WHERE run_id = $1 ORDER BY received_at, t, id")
            .bind(run)
            .fetch_all(&app.state.pool)
            .await
            .unwrap();
    let cards = queue_of(&app, run).await.cards;
    assert!(
        cards[..20].iter().any(|c| c.s0 < 0.5 && c.origin == Origin::Live),
        "a word of distress moves up what people send"
    );
    let queue: Vec<Uuid> = cards.iter().map(|c| c.id).collect();
    // Every second one of the first twenty cards: nine in ten of the ten are met at the 18th card.
    let urgent: Vec<Uuid> = queue[..20].iter().skip(1).step_by(2).copied().collect();
    call_urgent(&urgent).await;
    let mut places: Vec<usize> = urgent
        .iter()
        .map(|id| arrived.iter().position(|a| a == id).unwrap() + 1)
        .collect();
    places.sort_unstable();
    let reading = guarantee_of(&app, run).await.reading.unwrap();
    assert_eq!(reading.from_top, Some(18));
    assert_eq!(reading.in_order, places[8] as u64);

    // Two more below the line: the queue holds ten of twelve, fewer than nine in ten.
    let below: Vec<Uuid> = arrived
        .iter()
        .filter(|id| !queue.contains(id))
        .take(2)
        .copied()
        .collect();
    assert_eq!(below.len(), 2);
    call_urgent(&below).await;
    assert_eq!(guarantee_of(&app, run).await.reading.unwrap().from_top, None);
}

#[tokio::test]
async fn the_guardrail_lowers_alpha_on_an_alarm_and_only_then() {
    let app = app!();
    let run = labelled_run_at(&app, 0.1, 60, siaga_contract::HumaidClass::SympathyAndSupport).await;
    let state = &app.state;
    let guarantee = |run: Uuid| async move {
        let mut conn = state.pool.acquire().await.unwrap();
        let row = siaga_server::api::load_run(state, run).await.unwrap();
        siaga_server::view::guarantee(state, &mut conn, &row)
            .await
            .unwrap()
    };
    // No alarm, no response.
    let calm = guarantee(run).await;
    assert_eq!(
        siaga_server::guardrail::respond(state, run, &calm).await.unwrap(),
        siaga_server::guardrail::Response::Held
    );

    correct_below_the_line(&app, run, 12).await;
    let alarmed = guarantee(run).await;
    let siaga_server::guardrail::Response::Tightened { event, .. } =
        siaga_server::guardrail::respond(state, run, &alarmed)
            .await
            .unwrap()
    else {
        panic!("an alarm at 10% must tighten");
    };
    assert_eq!((event.from.value(), event.to.value()), (0.1, 0.05));
    assert!(event.fnr_lcb > 0.1);
    let row = siaga_server::api::load_run(state, run).await.unwrap();
    assert_eq!(row.alpha, 0.05);
    // The reason went out first, then the queue and the guarantee at the new alpha.
    let kinds: Vec<String> = sqlx::query_scalar(
        "SELECT kind FROM run_events WHERE run_id = $1 AND kind IN ('guardrail.tightened', 'queue.snapshot', 'guarantee.updated') ORDER BY seq DESC LIMIT 3",
    )
    .bind(run)
    .fetch_all(&state.pool)
    .await
    .unwrap();
    assert_eq!(
        kinds,
        ["guarantee.updated", "queue.snapshot", "guardrail.tightened"]
    );
    // The audit log keeps the evidence, under the guardrail's name.
    let entry: serde_json::Value = sqlx::query_scalar(
        "SELECT payload FROM audit_log WHERE run_id = $1 AND actor = 'guardrail' AND kind = 'alpha'",
    )
    .bind(run)
    .fetch_one(&state.pool)
    .await
    .unwrap();
    assert_eq!(entry["reason"], "alarm");
    assert_eq!(entry["from"], 0.1);
    assert_eq!(entry["to"], 0.05);
    assert_eq!(entry["running_missed"], 12);
    // The receipts are untouched: every one still says the alpha it was decided at.
    assert_eq!(
        count(
            state,
            "SELECT count(*) FROM decisions WHERE run_id = $1 AND alpha = 0.1",
            run
        )
        .await,
        60
    );
    // A guarantee read before the change no longer counts: the operator or the guardrail moved on.
    assert_eq!(
        siaga_server::guardrail::respond(state, run, &alarmed)
            .await
            .unwrap(),
        siaga_server::guardrail::Response::Held
    );
    // Turned off, it holds even in alarm.
    let off = send(
        app.router(),
        json_request(
            "PUT",
            &format!("/v1/runs/{run}/guardrail"),
            &serde_json::json!({ "auto": false }),
        ),
    )
    .await;
    assert_eq!(off.status, StatusCode::OK, "{}", off.body);
    assert_eq!(off.body["auto_guardrail"], false);
    let now = guarantee(run).await;
    if now.guarantees.iter().any(|g| g.active && g.alarm) {
        assert_eq!(
            siaga_server::guardrail::respond(state, run, &now).await.unwrap(),
            siaga_server::guardrail::Response::Held
        );
    }
    assert_eq!(siaga_server::api::load_run(state, run).await.unwrap().alpha, 0.05);
}

#[tokio::test]
async fn the_ticker_runs_the_guardrail() {
    let app = app!();
    let run = labelled_run_at(&app, 0.1, 60, siaga_contract::HumaidClass::SympathyAndSupport).await;
    correct_below_the_line(&app, run, 12).await;
    let mut workers = only_gate(0);
    workers.tickers = true;
    let mut tasks = spawn_workers(&app.state, workers);
    assert!(
        eventually(10, || async {
            siaga_server::api::load_run(&app.state, run).await.unwrap().alpha < 0.1
        })
        .await,
        "the guardrail did not act"
    );
    app.state.shutdown.cancel();
    while tasks.join_next().await.is_some() {}
    assert_eq!(
        count(
            &app.state,
            "SELECT count(*) FROM run_events WHERE run_id = $1 AND kind = 'guardrail.tightened'",
            run
        )
        .await
        .min(1),
        1
    );
}

/// One JSON-RPC call to the MCP endpoint.
async fn mcp(app: &common::TestApp, method: &str, params: serde_json::Value) -> serde_json::Value {
    let reply = send(
        app.router(),
        json_request(
            "POST",
            "/mcp",
            &serde_json::json!({ "jsonrpc": "2.0", "id": 7, "method": method, "params": params }),
        ),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.body["id"], 7);
    reply.body
}

#[tokio::test]
async fn mcp_tools_read_the_same_models_as_the_api() {
    let app = app!();
    let run = decided_run(&app, 30).await;
    let call = |name: &'static str, arguments: serde_json::Value| {
        let app = &app;
        async move {
            mcp(
                app,
                "tools/call",
                serde_json::json!({ "name": name, "arguments": arguments }),
            )
            .await
        }
    };

    let g = call("siaga_get_guarantee", serde_json::json!({ "run_id": run })).await;
    assert_eq!(g["result"]["isError"], false);
    let rest = send(app.router(), get(&format!("/v1/runs/{run}/guarantee")))
        .await
        .body;
    assert_eq!(g["result"]["structuredContent"], rest);
    assert!(
        g["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("\"decided\": 30")
    );

    let q = call(
        "siaga_get_queue",
        serde_json::json!({ "run_id": run, "limit": 3 }),
    )
    .await;
    let queue = &q["result"]["structuredContent"];
    assert!(queue["cards"].as_array().unwrap().len() <= 3);
    assert_eq!(queue["decided"], 30);

    let first: Uuid = sqlx::query_scalar("SELECT message_id FROM decisions WHERE run_id = $1 LIMIT 1")
        .bind(run)
        .fetch_one(&app.state.pool)
        .await
        .unwrap();
    let r = call(
        "siaga_inspect_receipt",
        serde_json::json!({ "message_id": first }),
    )
    .await;
    assert_eq!(r["result"]["structuredContent"]["receipt"]["alpha"], 0.05);

    let s = call(
        "siaga_search_summary",
        serde_json::json!({ "run_id": run, "limit": 5 }),
    )
    .await;
    assert!(
        s["result"]["structuredContent"]["items"]
            .as_array()
            .unwrap()
            .len()
            <= 5
    );
    let i = call("siaga_get_incidents", serde_json::json!({ "run_id": run })).await;
    assert_eq!(
        i["result"]["structuredContent"]["incidents"],
        serde_json::json!([])
    );
    let e = call("siaga_list_events", serde_json::json!({})).await;
    assert_eq!(
        e["result"]["structuredContent"]["events"][0]["id"],
        common::event_id()
    );
    let got = call("siaga_get_run", serde_json::json!({ "run_id": run })).await;
    let known = &got["result"]["structuredContent"];
    assert_eq!(known["auto_guardrail"], true);
    // With a key, whoever reads here could write.
    assert!(
        known["report_key"].is_null() && known["team_keys"].is_null(),
        "{known}"
    );

    // An unknown run is the tool's error; a malformed id or an unknown tool is the caller's.
    let missing = call("siaga_get_run", serde_json::json!({ "run_id": Uuid::now_v7() })).await;
    assert_eq!(missing["result"]["isError"], true);
    let bad = call("siaga_get_run", serde_json::json!({ "run_id": "nope" })).await;
    assert_eq!(bad["error"]["code"], -32602);
    let unknown = call("siaga_delete_everything", serde_json::json!({})).await;
    assert_eq!(unknown["error"]["code"], -32602);
    // Nothing changed.
    assert_eq!(count(&app.state, DECISIONS, run).await, 30);
}

/// Says the server is stopping, as the extractor does when shutdown ends a wait for a slot.
#[derive(Debug, Default)]
struct StopsForShutdown {
    off: OffExtractor,
}

#[async_trait]
impl Extractor for StopsForShutdown {
    async fn extract(&self, request: &ExtractRequest) -> ExtractOutcome {
        ExtractOutcome {
            deferred: true,
            ..self.off.extract(request).await
        }
    }

    fn state(&self, run_id: Uuid) -> LlmState {
        self.off.state(run_id)
    }

    fn set_mode(&self, run_id: Uuid, mode: LlmMode) -> LlmState {
        self.off.set_mode(run_id, mode)
    }
}

#[tokio::test]
async fn a_deferred_extraction_leaves_its_job_for_after_the_restart() {
    let app = app!(Options {
        extractor: Arc::new(StopsForShutdown::default()),
        embedder: Arc::new(common::SpreadEmbedder::default()),
        ..Options::default()
    });
    let run = decided_run(&app, 20).await;
    let queued = count(
        &app.state,
        "SELECT count(*) FROM jobs WHERE run_id = $1 AND kind = 'extract'",
        run,
    )
    .await;
    assert!(queued > 0);
    let batch = siaga_server::jobs::claim(
        &app.state.pool,
        siaga_server::jobs::JobKind::Extract,
        1,
        Duration::from_secs(30),
        "test",
    )
    .await
    .unwrap();
    let job = batch.first().unwrap().clone();
    siaga_server::extract_worker::extract_job(&app.state, &job)
        .await
        .unwrap();
    // Nothing recorded, and the job is queued again rather than failed or done.
    assert_eq!(count(&app.state, EXTRACTED, run).await, 0);
    let status: String = sqlx::query_scalar("SELECT status FROM jobs WHERE id = $1")
        .bind(job.id)
        .fetch_one(&app.state.pool)
        .await
        .unwrap();
    assert_eq!(status, "queued");
}

#[tokio::test]
async fn the_gate_decides_at_the_alpha_the_run_has_when_it_stores_the_receipts() {
    let app = app!();
    let created = common::create_run(
        &app,
        serde_json::json!({ "event": common::event_id(), "alpha": 0.1, "start_paused": true }),
    )
    .await;
    let run: Uuid = created.body["id"].as_str().unwrap().parse().unwrap();
    let texts: Vec<String> = (0..20).map(|i| format!("message {i} from the coast")).collect();
    let refs: Vec<&str> = texts.iter().map(String::as_str).collect();
    let reply = send(app.router(), ingest_request(&ingest_body(run, &refs))).await;
    assert_eq!(reply.status, StatusCode::ACCEPTED);
    let batch = siaga_server::jobs::claim(
        &app.state.pool,
        siaga_server::jobs::JobKind::Gate,
        500,
        Duration::from_secs(30),
        "test",
    )
    .await
    .unwrap();
    // An alpha change holds the run row while the batch is being decided.
    let mut change = app.state.pool.begin().await.unwrap();
    sqlx::query("SELECT id FROM runs WHERE id = $1 FOR UPDATE")
        .bind(run)
        .execute(&mut *change)
        .await
        .unwrap();
    sqlx::query("UPDATE runs SET alpha = 0.05 WHERE id = $1")
        .bind(run)
        .execute(&mut *change)
        .await
        .unwrap();
    let state = app.state.clone();
    let gate = tokio::spawn(async move { gate_worker::process(&state, &batch).await });
    tokio::time::sleep(Duration::from_millis(400)).await;
    change.commit().await.unwrap();
    gate.await.unwrap().unwrap();
    // Every receipt carries the alpha the run had when it was stored, so the stream's
    // message.decided events agree with the snapshot that announced the change.
    let at_new = count(
        &app.state,
        "SELECT count(*) FROM decisions WHERE run_id = $1 AND alpha = 0.05",
        run,
    )
    .await;
    assert_eq!(at_new, 20);
}

/// Every other text holds a word of distress, so each kind of message comes up: passed or not, with
/// the word or without.
fn mixed_texts(n: usize) -> Vec<String> {
    (0..n)
        .map(|i| match i % 2 {
            0 => format!("family {i} trapped near the bridge"),
            _ => format!("field report {i} near the bridge"),
        })
        .collect()
}

async fn queue_of(app: &common::TestApp, run: Uuid) -> QueueSnapshot {
    let reply = send(app.router(), get(&format!("/v1/runs/{run}/queue"))).await;
    serde_json::from_value(reply.body).unwrap()
}

async fn guarantee_of(app: &common::TestApp, run: Uuid) -> GuaranteeUpdated {
    let reply = send(app.router(), get(&format!("/v1/runs/{run}/guarantee"))).await;
    serde_json::from_value(reply.body).unwrap()
}

/// Answers every queued extraction (the stand-in LLM is off and promotes nothing).
async fn answer_extractions(app: &common::TestApp) {
    loop {
        let batch = siaga_server::jobs::claim(
            &app.state.pool,
            siaga_server::jobs::JobKind::Extract,
            50,
            Duration::from_secs(30),
            "test",
        )
        .await
        .unwrap();
        if batch.is_empty() {
            break;
        }
        for job in &batch {
            siaga_server::extract_worker::extract_job(&app.state, job)
                .await
                .unwrap();
        }
    }
}

/// A plain word of distress puts a message in the queue whatever its score. The gate is untouched:
/// its miss stays a miss, and the audit sample is drawn only from what nobody will read.
#[tokio::test]
async fn a_word_of_distress_reaches_the_queue_whatever_the_score() {
    let mut config = common::test_config();
    config.audit_rate = 1.0;
    let app = app!(Options {
        config,
        ..Options::default()
    });
    let texts: Vec<String> = (0..60)
        .map(|i| format!("family {i} trapped near the bridge"))
        .collect();
    let run = live_run_of(&app, 0.1, &texts).await;
    let not_passed = count(
        &app.state,
        "SELECT count(*) FROM decisions WHERE run_id = $1 AND NOT passed",
        run,
    )
    .await;
    assert!(not_passed > 0, "the run needs messages the gate did not pass");

    let queue = queue_of(&app, run).await;
    assert_eq!((queue.cards.len(), queue.summary.total), (60, 0));
    assert!(
        queue
            .cards
            .iter()
            .all(|c| c.distress_word.as_deref() == Some("trapped"))
    );
    assert!(queue.audit.is_empty());
    let below: SummaryPage = serde_json::from_value(
        send(app.router(), get(&format!("/v1/runs/{run}/summary")))
            .await
            .body,
    )
    .unwrap();
    assert_eq!(below.total, 0);

    // Urgent, as a replayed post's dataset label says.
    sqlx::query("UPDATE messages SET is_p0 = true, label = 'requests_or_urgent_needs' WHERE run_id = $1")
        .bind(run)
        .execute(&app.state.pool)
        .await
        .unwrap();
    let g = guarantee_of(&app, run).await;
    assert_eq!((g.queued, g.audited), (60, 0));
    assert_eq!(g.guarantees[0].running_missed, not_passed as u64);
}

/// A run has few LLM calls. They go to likely requests for help, which lead the queue, and to what
/// the gate nearly passed; every other queue card goes straight to the map, an urgent one too.
#[tokio::test]
async fn the_llm_reads_requests_for_help_and_nearly_passed_messages() {
    let app = app!(Options {
        embedder: Arc::new(common::SpreadEmbedder::default()),
        geo: Some(Arc::new(common::NoPlace)),
        ..Options::default()
    });
    let run = live_run_of(&app, 0.1, &mixed_texts(160)).await;
    type Row = (bool, f64, f64, f64, bool, Option<String>, bool);
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT d.passed, d.s0, d.s1, d.g, d.distress_word IS NOT NULL,
                (SELECT j.purpose FROM jobs j WHERE j.kind = 'extract' AND j.message_id = d.message_id),
                EXISTS (SELECT 1 FROM jobs j WHERE j.kind = 'cluster' AND j.message_id = d.message_id)
           FROM decisions d WHERE d.run_id = $1",
    )
    .bind(run)
    .fetch_all(&app.state.pool)
    .await
    .unwrap();
    let mut seen = [0; 6];
    for (passed, s0, s1, g, word, purpose, to_the_map) in rows {
        let (kind, reads, mapped) = match (passed, word) {
            (true, _) if s1 >= 0.5 => (0, Some("queue"), false),
            (true, _) if s0 >= 0.5 => (1, None, true),
            (true, _) => (2, None, true),
            (false, _) if g >= 0.8 => (3, Some("promotion"), false),
            (false, true) => (4, None, true),
            (false, false) => (5, None, false),
        };
        assert_eq!(
            (purpose.as_deref(), to_the_map),
            (reads, mapped),
            "passed {passed}, s0 {s0}, s1 {s1}, g {g}, word {word}"
        );
        seen[kind] += 1;
    }
    assert!(seen.iter().all(|n| *n > 0), "every kind must come up: {seen:?}");
}

/// Someone who types a message waits for the whole answer: the LLM reads it whatever its score.
#[tokio::test]
async fn a_typed_message_always_goes_to_the_llm() {
    let mut config = common::test_config();
    config.try_per_run = 20;
    let app = app!(Options {
        config,
        embedder: Arc::new(common::SpreadEmbedder::default()),
        ..Options::default()
    });
    let run = new_run(&app, true).await;
    for i in 0..20 {
        let reply = send(
            app.router(),
            json_request(
                "POST",
                &format!("/v1/runs/{run}/messages"),
                &serde_json::json!({ "text": format!("typed report {i}") }),
            ),
        )
        .await;
        assert_eq!(reply.status, StatusCode::ACCEPTED, "{}", reply.body);
    }
    // No worker runs in this test: each one is decided out of turn.
    assert!(eventually(10, || async { count(&app.state, DECISIONS, run).await == 20 }).await);
    let far_below = "SELECT count(*) FROM decisions WHERE run_id = $1 AND NOT passed AND g < 0.8";
    assert!(count(&app.state, far_below, run).await > 0);
    let unread = "SELECT count(*) FROM decisions d WHERE d.run_id = $1 AND NOT EXISTS (
                    SELECT 1 FROM jobs j WHERE j.kind = 'extract' AND j.message_id = d.message_id
                       AND j.purpose = CASE WHEN d.passed THEN 'queue' ELSE 'promotion' END)";
    assert_eq!(count(&app.state, unread, run).await, 0);
}

/// Every queue card is headed for the map: one the LLM read, one it did not, one it left below the
/// line although a word of distress keeps it in the queue, and after a lower alpha the ones that
/// moved up, whether the LLM had checked them or not.
#[tokio::test]
async fn every_queue_card_is_headed_for_the_map() {
    let app = app!(Options {
        geo: Some(Arc::new(common::NoPlace)),
        ..Options::default()
    });
    let run = live_run_of(&app, 0.1, &mixed_texts(160)).await;
    answer_extractions(&app).await;
    let unplaced = |cards: Vec<Uuid>| {
        let pool = app.state.pool.clone();
        async move {
            sqlx::query_scalar::<_, i64>(
                "SELECT count(*) FROM UNNEST($1::uuid[]) AS c(id)
                  WHERE NOT EXISTS (SELECT 1 FROM jobs j WHERE j.kind = 'cluster' AND j.message_id = c.id)",
            )
            .bind(cards)
            .fetch_one(&pool)
            .await
            .unwrap()
        }
    };
    let ids = |q: &QueueSnapshot| q.cards.iter().map(|c| c.id).collect::<Vec<Uuid>>();
    let before = ids(&queue_of(&app, run).await);
    assert_eq!(unplaced(before.clone()).await, 0);

    let put = send(
        app.router(),
        json_request(
            "PUT",
            &format!("/v1/runs/{run}/alpha"),
            &serde_json::json!({ "alpha": 0.05 }),
        ),
    )
    .await;
    assert_eq!(put.status, StatusCode::OK, "{}", put.body);
    let after = ids(&queue_of(&app, run).await);
    assert!(after.len() > before.len(), "no card moved up");
    assert_eq!(unplaced(after).await, 0);
    // A card that moves up scored far under likely urgent: it costs no LLM call.
    let extractions = count(
        &app.state,
        "SELECT count(*) FROM jobs WHERE run_id = $1 AND kind = 'extract'",
        run,
    )
    .await;
    assert_eq!(extractions, 0);
}

/// An incident is urgent while a likely urgent card in it waits for someone, by its score or, in what
/// people send, by a word of distress. A card that is in the queue only because the line is drawn low
/// does not make it so.
#[tokio::test]
async fn an_incident_counts_the_likely_urgent_cards_nobody_has_acted_on() {
    let app = app!(Options {
        embedder: Arc::new(common::SpreadEmbedder::default()),
        geo: Some(Arc::new(common::OneTown)),
        ..Options::default()
    });
    let run = live_run_of(&app, 0.05, &mixed_texts(40)).await;
    sqlx::query("UPDATE messages SET origin = 'replay' WHERE run_id = $1 AND text_masked LIKE 'family 1%'")
        .bind(run)
        .execute(&app.state.pool)
        .await
        .unwrap();
    answer_extractions(&app).await;
    let mut only_map = only_gate(0);
    only_map.cluster = true;
    let mut workers = spawn_workers(&app.state, only_map);
    let waiting = "SELECT count(*) FROM jobs WHERE run_id = $1 AND kind = 'cluster'";
    assert!(eventually(20, || async { count(&app.state, waiting, run).await == 0 }).await);
    app.state.shutdown.cancel();
    while workers.join_next().await.is_some() {}

    let queue = queue_of(&app, run).await;
    let by_word = |origin: Origin| -> Vec<Uuid> {
        let cries = |c: &&Card| c.s0 < 0.5 && c.distress_word.is_some() && c.origin == origin;
        queue.cards.iter().filter(cries).map(|c| c.id).collect()
    };
    let mut urgent: Vec<Uuid> = queue.cards.iter().filter(|c| c.s0 >= 0.5).map(|c| c.id).collect();
    assert!(!urgent.is_empty() && !by_word(Origin::Live).is_empty() && !by_word(Origin::Replay).is_empty());
    urgent.extend(by_word(Origin::Live));
    let incident = || async {
        let mut all = siaga_server::view::incidents(&app.state.pool, run).await.unwrap();
        assert_eq!(all.len(), 1, "one town, one incident");
        all.remove(0)
    };
    let open = incident().await;
    assert_eq!(open.message_ids.len(), queue.cards.len());
    assert_eq!(open.open_urgent, urgent.len() as u64);
    assert_eq!(open.priority, siaga_contract::IncidentPriority::Urgent);

    for id in &urgent {
        let mut request = json_request(
            "POST",
            &format!("/v1/messages/{id}/actions"),
            &serde_json::json!({ "action": "acknowledge" }),
        );
        request
            .headers_mut()
            .insert("idempotency-key", id.to_string().parse().unwrap());
        assert_eq!(send(app.router(), request).await.status, StatusCode::CREATED);
    }
    let done = incident().await;
    assert_eq!(done.open_urgent, 0);
    assert_eq!(done.priority, siaga_contract::IncidentPriority::Normal);
}

#[tokio::test]
async fn a_cursor_past_the_last_match_keeps_the_filtered_total() {
    let app = app!();
    let run = live_run_at(&app, 0.1, 60).await;
    let all: SummaryPage = serde_json::from_value(
        send(app.router(), get(&format!("/v1/runs/{run}/summary")))
            .await
            .body,
    )
    .unwrap();
    assert!(all.total > 0, "the run needs messages below the line");
    // A search that matches nothing, read from a cursor: the page is empty and so is the count.
    let cursor = Uuid::now_v7();
    let none: SummaryPage = serde_json::from_value(
        send(
            app.router(),
            get(&format!("/v1/runs/{run}/summary?q=no-such-words&cursor={cursor}")),
        )
        .await
        .body,
    )
    .unwrap();
    assert!(none.items.is_empty());
    assert_eq!(
        none.total, 0,
        "the total counts the matches, not everything below the line"
    );
}
