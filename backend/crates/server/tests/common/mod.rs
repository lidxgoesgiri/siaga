//! Test harness: a fresh database per test, the fixture event with its timing compressed, and
//! test doubles for the embedder and the extractor.
//!
//! Database tests need `DATABASE_URL` pointing at a Postgres server where the user may create
//! databases. Without it they print a notice and pass, unless `SIAGA_REQUIRE_DB=1`, which makes a
//! missing database a failure (CI sets it once it has a Postgres service).

#![allow(dead_code, clippy::unwrap_used)]

use std::str::FromStr;
use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use axum::Router;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use http_body_util::BodyExt;
use sha2::Digest;
use siaga_contract::{Calibration, ClassifierModel, EventCatalog, ReplayCorpus};
use siaga_core::{CoreError, Embedder, Extractor, Gate};
use siaga_server::catalog::{Catalog, EventEntry};
use siaga_server::dev::{HashEmbedder, OffExtractor};
use siaga_server::{AppState, Config, MIGRATOR, Parts, SharedState, router};
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use sqlx::{ConnectOptions, Connection};
use tower::ServiceExt;
use uuid::Uuid;

pub const TOKEN: &str = "test-ingest-token";
pub const ORIGIN: &str = "https://siaga.example";

pub fn fixture_dir() -> std::path::PathBuf {
    std::path::PathBuf::from(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../contracts/fixtures/data"
    ))
}

fn read<T: serde::de::DeserializeOwned>(name: &str) -> T {
    let raw = std::fs::read_to_string(fixture_dir().join(name)).unwrap();
    serde_json::from_str(&raw).unwrap()
}

/// The fixture event with event time divided by `compress` (so a 600x replay takes moments).
pub fn catalog(compress: f64, edit_calibration: impl FnOnce(&mut Calibration)) -> Catalog {
    let events: EventCatalog = read("events.json");
    let mut corpus: ReplayCorpus = read("replay.json");
    for m in &mut corpus.messages {
        m.t /= compress;
    }
    let model: ClassifierModel = read("model.json");
    let mut calibration: Calibration = read("calibration.json");
    edit_calibration(&mut calibration);
    let event = events.events.into_iter().find(|e| e.id == corpus.event).unwrap();
    let gate: Arc<dyn Gate> = Arc::new(siaga_core::ClassifierGate::new(model, calibration.clone()).unwrap());
    let own = EventEntry::own_messages(calibration.clone(), "test".into(), gate.clone());
    Catalog::from_entries(
        [
            EventEntry::new(event, corpus, calibration, "test".into(), gate),
            own,
        ],
        true,
    )
}

pub fn event_id() -> String {
    let corpus: ReplayCorpus = read("replay.json");
    corpus.event
}

pub fn corpus_len() -> usize {
    let corpus: ReplayCorpus = read("replay.json");
    corpus.messages.len()
}

/// Event time of each fixture post, uncompressed.
pub fn corpus_times() -> Vec<f64> {
    let corpus: ReplayCorpus = read("replay.json");
    corpus.messages.iter().map(|m| m.t).collect()
}

pub fn test_config() -> Config {
    Config {
        ingest_token: Some(TOKEN.into()),
        allowed_origin: Some(ORIGIN.into()),
        job_lease: Duration::from_secs(30),
        replay_tick: Duration::from_millis(50),
        gate_batch: 32,
        max_runs_per_ip: 5,
        runs_per_ip_hour: 100,
        ..Config::default()
    }
}

pub struct Options {
    pub config: Config,
    pub catalog: Catalog,
    pub embedder: Arc<dyn Embedder>,
    pub extractor: Arc<dyn Extractor>,
    /// Geocoding on, with this gazetteer: queue cards are headed for the map.
    pub geo: Option<Arc<dyn siaga_core::Geocoder>>,
}

/// A gazetteer that finds the same town in every text.
pub struct OneTown;

impl siaga_core::Geocoder for OneTown {
    fn geocode(&self, text: &str, _bbox: &siaga_contract::BoundingBox) -> Option<siaga_core::Place> {
        self.geocode_in_country(text, "IN")
    }

    fn geocode_in_country(&self, _text: &str, _country: &str) -> Option<siaga_core::Place> {
        Some(siaga_core::Place {
            name: "Aluva".into(),
            lat: 10.1,
            lon: 76.35,
            geonameid: 1278985,
            confidence: 1.0,
        })
    }
}

/// A gazetteer that finds nothing.
pub struct NoPlace;

impl siaga_core::Geocoder for NoPlace {
    fn geocode(&self, _text: &str, _bbox: &siaga_contract::BoundingBox) -> Option<siaga_core::Place> {
        None
    }

    fn geocode_in_country(&self, _text: &str, _country: &str) -> Option<siaga_core::Place> {
        None
    }
}

impl Default for Options {
    fn default() -> Self {
        Self {
            config: test_config(),
            catalog: catalog(1000.0, |_| {}),
            embedder: Arc::new(HashEmbedder::new(384)),
            extractor: Arc::new(OffExtractor::new()),
            geo: None,
        }
    }
}

pub struct TestApp {
    pub state: SharedState,
    pub db: String,
}

impl TestApp {
    pub fn router(&self) -> Router {
        router(self.state.clone())
    }

    /// Another process on the same database: its own workers, embedder and shutdown switch.
    pub fn sibling(&self, embedder: Arc<dyn Embedder>) -> SharedState {
        AppState::new(Parts {
            config: self.state.config.clone(),
            pool: self.state.pool.clone(),
            catalog: (*self.state.catalog).clone(),
            embedder,
            extractor: self.state.extractor.clone(),
            geo: None,
            metrics: None,
        })
    }
}

/// A fresh, migrated database and the app on top of it; `None` when no database is configured.
pub async fn app(options: Options) -> Option<TestApp> {
    let Ok(url) = std::env::var("DATABASE_URL") else {
        if std::env::var("SIAGA_REQUIRE_DB").is_ok_and(|v| v == "1") {
            panic!("SIAGA_REQUIRE_DB=1 but DATABASE_URL is not set");
        }
        eprintln!("skipped: DATABASE_URL is not set");
        return None;
    };
    let admin = PgConnectOptions::from_str(&url).unwrap();
    let db = format!("siaga_test_{}", Uuid::now_v7().simple());
    let mut conn = admin.connect().await.unwrap();
    sqlx::query(&format!("CREATE DATABASE {db}"))
        .execute(&mut conn)
        .await
        .unwrap();
    conn.close().await.unwrap();
    let pool = PgPoolOptions::new()
        .max_connections(8)
        .acquire_timeout(Duration::from_secs(10))
        .connect_with(admin.database(&db))
        .await
        .unwrap();
    MIGRATOR.run(&pool).await.unwrap();
    let state = AppState::new(Parts {
        config: options.config,
        pool,
        catalog: options.catalog,
        embedder: options.embedder,
        extractor: options.extractor,
        geo: options.geo.map(|geocoder| {
            (
                geocoder,
                Box::new(|| {
                    Box::new(siaga_geo::OnlineClusterer::new(
                        siaga_geo::ClusterConfig::default(),
                    )) as Box<dyn siaga_core::Clusterer>
                }) as Box<siaga_server::state::ClustererFactory>,
            )
        }),
        metrics: None,
    });
    siaga_server::sync_reference_data(&state).await.unwrap();
    Some(TestApp { state, db })
}

pub struct Reply {
    pub status: StatusCode,
    pub headers: axum::http::HeaderMap,
    pub body: serde_json::Value,
}

pub async fn send(router: Router, request: Request<Body>) -> Reply {
    let response = router.oneshot(request).await.unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    let body = if bytes.is_empty() {
        serde_json::Value::Null
    } else {
        serde_json::from_slice(&bytes)
            .unwrap_or_else(|_| serde_json::Value::String(String::from_utf8_lossy(&bytes).into()))
    };
    Reply {
        status,
        headers,
        body,
    }
}

pub fn json_request(method: &str, uri: &str, body: &serde_json::Value) -> Request<Body> {
    Request::builder()
        .method(method)
        .uri(uri)
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_vec(body).unwrap()))
        .unwrap()
}

pub fn get(uri: &str) -> Request<Body> {
    Request::builder().uri(uri).body(Body::empty()).unwrap()
}

pub async fn create_run(app: &TestApp, body: serde_json::Value) -> Reply {
    send(app.router(), json_request("POST", "/v1/runs", &body)).await
}

pub async fn new_run(app: &TestApp, paused: bool) -> Uuid {
    let reply = create_run(
        app,
        serde_json::json!({ "event": event_id(), "speed": 600, "start_paused": paused }),
    )
    .await;
    assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.body);
    reply.body["id"].as_str().unwrap().parse().unwrap()
}

pub fn ingest_body(run_id: Uuid, texts: &[&str]) -> serde_json::Value {
    let messages: Vec<serde_json::Value> = texts
        .iter()
        .enumerate()
        .map(|(i, t)| {
            serde_json::json!({
                "run_id": run_id, "source": "test", "text": t,
                "sent_at": format!("2026-12-05T09:00:{:02}Z", i % 60),
            })
        })
        .collect();
    serde_json::json!({ "messages": messages })
}

pub fn ingest_request(body: &serde_json::Value) -> Request<Body> {
    Request::builder()
        .method("POST")
        .uri("/v1/messages")
        .header("content-type", "application/json")
        .header("authorization", format!("Bearer {TOKEN}"))
        .body(Body::from(serde_json::to_vec(body).unwrap()))
        .unwrap()
}

/// Waits until `check` holds, polling every 50 ms, for at most `secs` seconds.
pub async fn eventually<F, Fut>(secs: u64, mut check: F) -> bool
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = bool>,
{
    let deadline = tokio::time::Instant::now() + Duration::from_secs(secs);
    while tokio::time::Instant::now() < deadline {
        if check().await {
            return true;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    false
}

/// The run's sealed log, checked as anybody can check a copy of it: each hash is that of the text next to
/// it, each text holds the hash before, and the entries are numbered from 1 without a gap.
pub async fn sealed_log(app: &TestApp, run: Uuid) -> Vec<serde_json::Value> {
    let reply = send(app.router(), get(&format!("/v1/runs/{run}/audit"))).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.headers["content-type"], "text/plain; charset=utf-8");
    let mut before = None;
    let mut entries = Vec::new();
    for line in reply.body.as_str().unwrap().lines() {
        let (hash, text) = line.split_once("  ").unwrap();
        assert_eq!(hex::encode(sha2::Sha256::digest(text)), hash, "{text}");
        let entry: serde_json::Value = serde_json::from_str(text).unwrap();
        assert_eq!(entry["seq"], entries.len() + 1, "{text}");
        assert_eq!(entry["prev"], serde_json::json!(before), "{text}");
        assert_eq!(entry["run_id"], run.to_string(), "{text}");
        before = Some(hash.to_owned());
        entries.push(entry);
    }
    entries
}

pub async fn count(state: &SharedState, sql: &'static str, run_id: Uuid) -> i64 {
    sqlx::query_scalar::<_, i64>(sql)
        .bind(run_id)
        .fetch_one(&state.pool)
        .await
        .unwrap()
}

/// One SSE frame.
#[derive(Debug, Clone)]
pub struct Frame {
    pub id: Option<i64>,
    pub event: String,
    pub data: serde_json::Value,
}

/// Reads frames from an SSE response body until `n` arrived or `secs` passed.
pub async fn read_frames(body: Body, n: usize, secs: u64) -> Vec<Frame> {
    read_until(body, secs, |frames| frames.len() >= n).await
}

/// Reads frames until `done` holds or `secs` passed.
pub async fn read_until(body: Body, secs: u64, done: impl Fn(&[Frame]) -> bool) -> Vec<Frame> {
    let mut body = body;
    let mut buffer = String::new();
    let mut frames = Vec::new();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(secs);
    while !done(&frames) {
        let next = tokio::time::timeout_at(deadline, body.frame()).await;
        let Ok(Some(Ok(frame))) = next else { break };
        let Ok(data) = frame.into_data() else { continue };
        buffer.push_str(&String::from_utf8_lossy(&data));
        while let Some(end) = buffer.find("\n\n") {
            let block: String = buffer.drain(..end + 2).collect();
            let (mut id, mut event, mut payload) = (None, String::new(), String::new());
            for line in block.lines() {
                if let Some(v) = line.strip_prefix("id:") {
                    id = v.trim().parse().ok();
                } else if let Some(v) = line.strip_prefix("event:") {
                    event = v.trim().to_owned();
                } else if let Some(v) = line.strip_prefix("data:") {
                    payload.push_str(v.trim_start());
                }
            }
            if !event.is_empty() {
                frames.push(Frame {
                    id,
                    event,
                    data: serde_json::from_str(&payload).unwrap_or(serde_json::Value::Null),
                });
            }
        }
    }
    frames
}

/// Hash vectors drawn out so the scores spread from near 0 to near 1. Plain ones stay between 0.1
/// and 0.5, where no message is likely urgent.
#[derive(Debug)]
pub struct SpreadEmbedder(HashEmbedder);

impl Default for SpreadEmbedder {
    fn default() -> Self {
        Self(HashEmbedder::new(384))
    }
}

#[async_trait]
impl Embedder for SpreadEmbedder {
    fn model(&self) -> &str {
        "dev-hash-spread"
    }

    fn dim(&self) -> usize {
        self.0.dim()
    }

    async fn embed(&self, texts: &[String]) -> Result<Vec<Vec<f32>>, CoreError> {
        let mut vectors = self.0.embed(texts).await?;
        vectors.iter_mut().flatten().for_each(|v| *v *= 8.0);
        Ok(vectors)
    }
}

/// An embedder that never answers: a worker using it hangs mid-batch, like one that crashed.
#[derive(Debug, Default)]
pub struct HangingEmbedder {
    pub calls: std::sync::atomic::AtomicUsize,
}

#[async_trait]
impl Embedder for HangingEmbedder {
    fn model(&self) -> &str {
        "hang"
    }

    fn dim(&self) -> usize {
        384
    }

    async fn embed(&self, _texts: &[String]) -> Result<Vec<Vec<f32>>, CoreError> {
        self.calls.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        std::future::pending().await
    }
}
