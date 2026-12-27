//! The Siaga API server: HTTP routes, the SSE stream and the workers.
//!
//! Every route follows `contracts/openapi.yaml`; every body is a type from `siaga-contract`.
//! One process runs the API and the workers; Postgres holds the messages, the job queue, the
//! receipts and the per-run event log, so any number of processes can share the work.

pub mod alpha;
pub mod api;
pub mod body;
pub mod catalog;
pub mod config;
pub mod dev;
pub mod drafts;
pub mod error;
pub mod extract_worker;
pub mod gate_worker;
pub mod guardrail;
pub mod hub;
pub mod ingest;
pub mod jobs;
pub mod keep_awake;
pub mod llm_answers;
pub mod llm_quota;
pub mod maintenance;
pub mod mcp;
pub mod person;
pub mod ratelimit;
pub mod replay;
pub mod reports;
pub mod run;
pub mod sse;
pub mod state;
pub mod teams;
pub mod view;

use std::time::Duration;

use axum::http::{HeaderName, HeaderValue, Method, header};
use axum::routing::{get, post, put};
use axum::{Router, middleware};
use siaga_contract::ErrorCode;
use tokio::task::JoinSet;
use tower_http::cors::{AllowOrigin, CorsLayer};

pub use config::Config;
pub use error::api_error;
pub use state::{AppState, Parts, SharedState};

/// The migrations in `backend/migrations/`, embedded in the binary.
pub static MIGRATOR: sqlx::migrate::Migrator = sqlx::migrate!("../../migrations");

/// The HTTP application.
pub fn router(state: SharedState) -> Router {
    let v1 = Router::new()
        .route("/events", get(api::list_events))
        .route("/runs", get(api::list_runs).post(api::create_run))
        .route("/runs/{run_id}", get(api::get_run))
        .route("/runs/{run_id}/pause", post(api::pause_run))
        .route("/runs/{run_id}/resume", post(api::resume_run))
        .route("/runs/{run_id}/stop", post(api::stop_run))
        .route("/runs/{run_id}/leave", post(api::leave_run))
        .route("/runs/{run_id}/speed", put(api::set_speed))
        .route("/runs/{run_id}/alpha", put(api::set_alpha))
        .route("/runs/{run_id}/guardrail", put(api::set_guardrail))
        .route("/runs/{run_id}/agents/recall", post(api::recall_agents))
        .route("/runs/{run_id}/llm", put(api::set_llm))
        .route("/runs/{run_id}/queue", get(api::get_queue))
        .route("/runs/{run_id}/summary", get(api::search_summary))
        .route("/runs/{run_id}/incidents", get(api::get_incidents))
        .route("/runs/{run_id}/drafts", get(api::get_drafts))
        .route("/runs/{run_id}/guarantee", get(api::get_guarantee))
        .route("/runs/{run_id}/audit", get(api::get_audit))
        .route("/runs/{run_id}/stream", get(sse::stream))
        .route("/runs/{run_id}/messages", post(api::try_message))
        .route("/runs/{run_id}/import", post(api::import_messages))
        .route("/reports/{report_key}", post(reports::send))
        .route("/reports/{report_key}/{report}", post(reports::answer))
        .route("/teams/{team_key}", get(teams::board))
        .route(
            "/teams/{team_key}/assignments/{assignment_id}",
            post(teams::answer),
        )
        .route("/messages", post(api::ingest_messages))
        .route("/messages/{message_id}", get(api::get_message))
        .route("/messages/{message_id}/actions", post(api::apply_action))
        .route("/drafts/{draft_id}/decision", post(api::decide_draft))
        .layer(middleware::from_fn_with_state(state.clone(), person::named))
        .layer(middleware::from_fn_with_state(state.clone(), ratelimit::per_ip));
    // The MCP server reads the same models as /v1 and shares its per-IP limit.
    let mcp = Router::new()
        .route("/mcp", post(mcp::handle))
        .layer(middleware::from_fn_with_state(state.clone(), ratelimit::per_ip));

    Router::new()
        .route("/healthz", get(api::healthz))
        .route("/readyz", get(api::readyz))
        .route("/metrics", get(api::metrics))
        .nest("/v1", v1)
        .merge(mcp)
        .fallback(not_found)
        .method_not_allowed_fallback(method_not_allowed)
        .layer(axum::extract::DefaultBodyLimit::max(body::MAX_BODY_BYTES))
        .layer(cors(state.config.allowed_origin.as_deref()))
        .layer(middleware::from_fn(error::request_id))
        .with_state(state)
}

/// CORS for the static site's origin only; no origin configured means same-origin use only.
fn cors(origin: Option<&str>) -> CorsLayer {
    let base = CorsLayer::new()
        .allow_methods([Method::GET, Method::POST, Method::PUT])
        .allow_headers([
            header::CONTENT_TYPE,
            HeaderName::from_static("idempotency-key"),
            HeaderName::from_static("last-event-id"),
        ])
        .expose_headers([
            HeaderName::from_static("x-request-id"),
            header::RETRY_AFTER,
            header::LOCATION,
        ])
        .max_age(Duration::from_secs(600));
    match origin.and_then(|o| HeaderValue::from_str(o.trim_end_matches('/')).ok()) {
        // Echo the origin only when it is the allowed one, so other sites see no CORS header at all.
        Some(origin) => base.allow_origin(AllowOrigin::predicate(move |o: &HeaderValue, _| *o == origin)),
        None => base.allow_origin(AllowOrigin::list(std::iter::empty())),
    }
}

async fn not_found() -> axum::response::Response {
    api_error(ErrorCode::NotFound, "no such route")
}

async fn method_not_allowed() -> axum::response::Response {
    let mut response = error::error_response(ErrorCode::BadRequest, "method not allowed on this route", None);
    *response.status_mut() = axum::http::StatusCode::METHOD_NOT_ALLOWED;
    response
}

/// Which background tasks [`spawn_workers`] starts.
#[derive(Debug, Clone, Copy)]
pub struct Workers {
    pub gate: usize,
    pub extract: usize,
    /// The map and, on top of it, the incident agent.
    pub cluster: bool,
    pub replay: bool,
    pub tickers: bool,
    pub listener: bool,
}

impl Workers {
    pub fn from_config(config: &Config) -> Self {
        Self {
            gate: config.gate_workers,
            extract: config.extract_workers,
            cluster: true,
            replay: true,
            tickers: true,
            listener: true,
        }
    }
}

/// Starts the background tasks. They stop when `state.shutdown` is cancelled; in-flight work
/// finishes first.
pub fn spawn_workers(state: &SharedState, workers: Workers) -> JoinSet<()> {
    let mut set = JoinSet::new();
    let host = std::env::var("HOSTNAME").unwrap_or_else(|_| "local".into());
    let instance = uuid::Uuid::now_v7().simple().to_string();
    let tag = format!("{host}-{}", &instance[instance.len() - 6..]);
    if workers.listener {
        set.spawn(hub::listen(state.clone()));
    }
    for i in 0..workers.gate {
        set.spawn(gate_worker::run(state.clone(), format!("{tag}-gate-{i}")));
    }
    for i in 0..workers.extract {
        set.spawn(extract_worker::run(
            state.clone(),
            format!("{tag}-extract-{i}"),
            jobs::JobKind::Extract,
        ));
    }
    if workers.cluster && state.geo.is_some() {
        for kind in [jobs::JobKind::Cluster, jobs::JobKind::Draft] {
            set.spawn(extract_worker::run(
                state.clone(),
                format!("{tag}-{}-0", kind.as_str()),
                kind,
            ));
        }
    }
    if workers.replay {
        set.spawn(replay::run(state.clone()));
    }
    if workers.tickers {
        set.spawn(maintenance::tickers(state.clone()));
        set.spawn(maintenance::housekeeping(state.clone()));
        set.spawn(ratelimit::prune(state.clone()));
    }
    set
}

/// Copies the events and calibrations of the catalog into their tables.
pub async fn sync_reference_data(state: &SharedState) -> sqlx::Result<()> {
    let mut tx = state.pool.begin().await?;
    for entry in state.catalog.events.values() {
        let e = &entry.event;
        let bbox = serde_json::to_value(e.bbox).map_err(|err| sqlx::Error::Encode(Box::new(err)))?;
        let kind = serde_json::to_value(e.kind)
            .ok()
            .and_then(|v| v.as_str().map(str::to_owned))
            .unwrap_or_default();
        sqlx::query!(
            "INSERT INTO events (id, name, year, kind, bbox, start_at, n_messages, n_p0, duration_s, model_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
             ON CONFLICT (id) DO UPDATE SET name = $2, year = $3, kind = $4, bbox = $5, start_at = $6,
                    n_messages = $7, n_p0 = $8, duration_s = $9, model_id = $10, updated_at = now()",
            e.id,
            e.name,
            i16::try_from(e.year).unwrap_or(i16::MAX),
            kind,
            bbox,
            entry.corpus.start_at,
            i32::try_from(entry.corpus.messages.len()).unwrap_or(i32::MAX),
            i32::try_from(entry.n_p0).unwrap_or(i32::MAX),
            entry.duration_s,
            entry.gate.model_id()
        )
        .execute(&mut *tx)
        .await?;
        let c = &entry.calibration;
        for ce in &c.entries {
            let score = if ce.score == siaga_contract::ScoreName::S0 {
                "s0"
            } else {
                "s1"
            };
            sqlx::query!(
                "INSERT INTO calibrations (model_id, version, score, alpha, delta, n, k, tau, ucb, certifiable, data_hash)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
                 ON CONFLICT (model_id, version, score, alpha) DO UPDATE
                    SET delta = $5, n = $6, k = $7, tau = $8, ucb = $9, certifiable = $10, data_hash = $11,
                        loaded_at = now()",
                c.model_id,
                c.version,
                score,
                ce.alpha.value(),
                ce.delta,
                i32::try_from(ce.n).unwrap_or(i32::MAX),
                ce.k.and_then(|k| i32::try_from(k).ok()),
                ce.tau,
                ce.ucb,
                ce.certifiable,
                entry.calibration_hash
            )
            .execute(&mut *tx)
            .await?;
        }
    }
    tx.commit().await
}

/// Re-applies each live run's LLM switch to a fresh extractor after a restart.
pub async fn restore_llm_modes(state: &SharedState) -> sqlx::Result<()> {
    let rows = sqlx::query!("SELECT id, llm_mode FROM runs WHERE expires_at > now()")
        .fetch_all(&state.pool)
        .await?;
    for r in rows {
        let mode = if r.llm_mode == "simulated_down" {
            siaga_contract::LlmMode::SimulatedDown
        } else {
            siaga_contract::LlmMode::On
        };
        state.extractor.set_mode(r.id, mode);
    }
    Ok(())
}
