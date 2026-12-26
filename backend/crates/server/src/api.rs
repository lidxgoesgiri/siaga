//! HTTP handlers for everything in `contracts/openapi.yaml` except the stream (see `sse`).

use axum::extract::{FromRequest, Path, Query, Request, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::{Form, Json};
use chrono::Utc;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use siaga_contract::{
    ActionApplied, ActionKind, ActionRequest, CheckStatus, DemoRole, Draft, DraftDecision, DraftList,
    ErrorCode, EventList, Health, HealthStatus, IncidentList, IngestAccepted, IngestRequest, LlmMode,
    LlmState, Origin, Ready, ReadyChecks, ReadyStatus, Run, RunCreate, RunImport, RunList, RunStatus,
    SetAlpha, SetGuardrail, SetLlm, SetSpeed, SseEvent, TryMessage, TryMessageAccepted,
};
use subtle::ConstantTimeEq;
use uuid::Uuid;

use crate::alpha;
use crate::body::{self, JsonBody};
use crate::drafts;
use crate::error::{AppError, AppResult};
use crate::extract_worker::{refresh_open_urgent, stored_incident};
use crate::hub;
use crate::ingest::{self, MAX_BATCH, MAX_IMPORT, MAX_TEXT_BYTES, NewMessage, Stored};
use crate::maintenance;
use crate::person;
use crate::ratelimit::request_ip;
use crate::replay::audit;
use crate::run::{self, RunRow, llm_mode_str, status_str};
use crate::state::SharedState;
use crate::view::{self, parse_class};

pub async fn healthz(State(state): State<SharedState>) -> Json<Health> {
    Json(Health {
        status: HealthStatus::Ok,
        version: env!("CARGO_PKG_VERSION").to_owned(),
        commit: state.config.commit.clone(),
    })
}

pub async fn readyz(State(state): State<SharedState>) -> Response {
    let database = tokio::time::timeout(
        std::time::Duration::from_secs(2),
        sqlx::query_scalar!("SELECT 1 AS \"one!\"").fetch_one(&state.pool),
    )
    .await
    .is_ok_and(|r| r.is_ok());
    let model = !state.catalog.events.is_empty();
    let check = |ok: bool| if ok { CheckStatus::Ok } else { CheckStatus::Fail };
    let ready = database && model && !state.shutdown.is_cancelled();
    let body = Ready {
        status: if ready {
            ReadyStatus::Ready
        } else {
            ReadyStatus::NotReady
        },
        checks: ReadyChecks {
            database: check(database),
            model: check(model),
        },
    };
    if ready {
        (StatusCode::OK, Json(body)).into_response()
    } else {
        let mut response = (StatusCode::SERVICE_UNAVAILABLE, Json(body)).into_response();
        response
            .headers_mut()
            .insert(header::RETRY_AFTER, HeaderValue::from(5));
        response
    }
}

pub async fn metrics(State(state): State<SharedState>, headers: HeaderMap) -> Response {
    if state.config.metrics_token.is_some()
        && !bearer_matches(&headers, state.config.metrics_token.as_deref())
    {
        return crate::error::error_response(ErrorCode::Unauthorized, "missing or wrong metrics token", None);
    }
    let body = state.metrics.as_ref().map(|h| h.render()).unwrap_or_default();
    ([(header::CONTENT_TYPE, "text/plain; version=0.0.4")], body).into_response()
}

pub async fn list_events(State(state): State<SharedState>) -> Json<EventList> {
    Json(EventList {
        events: state.catalog.summaries(),
    })
}

fn check_speed(speed: f64) -> AppResult<()> {
    if speed.is_finite() && (1.0..=600.0).contains(&speed) {
        Ok(())
    } else {
        Err(AppError::bad_request("speed must be between 1 and 600"))
    }
}

pub async fn create_run(State(state): State<SharedState>, request: Request) -> AppResult<Response> {
    let ip = request_ip(&state, &request);
    let JsonBody(create): JsonBody<RunCreate> =
        JsonBody::from_request_parts_and_body(request, &state).await?;
    let entry = state
        .catalog
        .get(&create.event)
        .ok_or_else(|| AppError::not_found("event"))?;
    let own = entry.is_own_messages();
    if let Some(country) = &create.country
        && !(own && country.len() == 2 && country.bytes().all(|b| b.is_ascii_uppercase()))
    {
        return Err(AppError::bad_request(
            "country is a two-letter code such as PH, for a run of own messages",
        ));
    }
    // A visitor's own messages go to no language model until the visitor turns it on.
    let llm_mode = if own { LlmMode::SimulatedDown } else { LlmMode::On };
    let speed = create.speed_or_default();
    check_speed(speed)?;
    let options = entry.gate.alpha_options();
    // The few labels of a small desk may certify no line at the default: its runs start at the next one.
    let alpha = create.alpha.unwrap_or_else(|| {
        let certified = options.iter().filter(|o| o.selectable).map(|o| o.alpha);
        let above = certified.filter(|&a| a >= RunCreate::DEFAULT_ALPHA).min();
        above.unwrap_or(RunCreate::DEFAULT_ALPHA)
    });
    match options.into_iter().find(|o| o.alpha == alpha) {
        Some(o) if o.selectable => {}
        Some(o) => {
            return Err(AppError::unprocessable(
                o.reason
                    .unwrap_or_else(|| format!("alpha {alpha} is not selectable")),
            ));
        }
        None => {
            return Err(AppError::unprocessable(format!(
                "alpha {alpha} is not calibrated"
            )));
        }
    }
    state.limits.check_run_creation(ip)?;
    let status = if create.start_paused_or_default() {
        RunStatus::Paused
    } else {
        RunStatus::Playing
    };
    let id = Uuid::now_v7();
    let seed: i64 = rand::random::<i64>() & i64::MAX;
    let ip_hash = hex::encode(
        Sha256::new()
            .chain_update(state.ip_salt)
            .chain_update(ip.to_string())
            .finalize(),
    );
    let ttl_s = state.config.run_ttl.as_secs_f64();

    let mut tx = state.pool.begin().await?;
    // One run creation at a time, so the slot count cannot race.
    sqlx::query!("SELECT pg_advisory_xact_lock(7051)")
        .execute(&mut *tx)
        .await?;
    // The run of a page that was just closed may still wait for a reload. It is not one more.
    let active = sqlx::query!(
        r#"SELECT count(*) AS "n!", count(*) FILTER (WHERE ip_hash = $1) AS "mine!",
                  min(CASE WHEN status = 'playing' AND speed > 0 AND duration_s > 0
                           THEN greatest(duration_s - event_t, 0) / speed END) AS "soonest_s?"
             FROM runs
            WHERE status <> 'stopped' AND expires_at > now()
              AND (seen_at < now() - make_interval(secs => $2)) IS NOT TRUE"#,
        ip_hash,
        state.config.run_left.map(waiting_s)
    )
    .fetch_one(&mut *tx)
    .await?;
    if active.n >= state.config.max_runs {
        let retry = active.soonest_s.map_or(60.0, |s| s.ceil()).clamp(5.0, 600.0) as u64;
        metrics::counter!("siaga_runs_refused_total").increment(1);
        return Err(AppError::retry(
            ErrorCode::TooManyRuns,
            format!("all {} run slots are taken", state.config.max_runs),
            retry,
        ));
    }
    if active.mine >= state.config.max_runs_per_ip {
        return Err(AppError::retry(
            ErrorCode::TooManyRuns,
            "stop one of your runs before starting another",
            30,
        ));
    }
    sqlx::query!(
        "INSERT INTO runs (id, event_id, status, speed, alpha, audit_rate, audit_seed, ip_hash, model_id,
                           model_version, calibration_version, duration_s, ticked_at, paused_at, expires_at,
                           llm_mode, country)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
                 CASE WHEN $3 = 'playing' THEN now() END, CASE WHEN $3 = 'paused' THEN now() END,
                 now() + make_interval(secs => $13), $14, $15)",
        id,
        entry.event.id,
        status_str(status),
        speed,
        alpha.value(),
        state.config.audit_rate,
        seed,
        ip_hash,
        entry.gate.model_id(),
        entry.gate.model_version(),
        entry.gate.calibration_version(),
        entry.duration_s,
        ttl_s,
        llm_mode_str(llm_mode),
        create.country
    )
    .execute(&mut *tx)
    .await?;
    let row = run::load(&mut *tx, id, false).await?;
    let llm = state.extractor.set_mode(id, llm_mode);
    hub::append(
        &mut tx,
        id,
        &[SseEvent::RunState(row.run_state()), SseEvent::LlmState(llm)],
    )
    .await?;
    audit(
        &mut tx,
        id,
        "run_created",
        serde_json::json!({ "event": entry.event.id, "speed": speed, "alpha": alpha.value(), "status": status_str(status) }),
    )
    .await?;
    tx.commit().await?;
    state.run_started.notify_waiters();
    metrics::counter!("siaga_runs_created_total").increment(1);
    let run = run::load(&state.pool, id, false).await?;
    let body = run::to_api(&state, &run)?;
    let mut response = (StatusCode::CREATED, Json(body)).into_response();
    if let Ok(v) = HeaderValue::from_str(&format!("/v1/runs/{id}")) {
        response.headers_mut().insert(header::LOCATION, v);
    }
    Ok(response)
}

/// The open runs, for colleagues behind one sign-in. The id of a run opens it, so a server without a
/// sign-in in front of it names none.
pub async fn list_runs(State(state): State<SharedState>) -> AppResult<Json<RunList>> {
    let open = match state.config.user_header {
        Some(_) => run::open(&state.pool).await?,
        None => Vec::new(),
    };
    let runs = open.iter().map(|run| run::to_api(&state, run));
    Ok(Json(RunList {
        runs: runs.collect::<AppResult<_>>()?,
    }))
}

impl<T: serde::de::DeserializeOwned> JsonBody<T> {
    /// Reads a JSON body from a whole request (for handlers that also need the request's parts).
    pub async fn from_request_parts_and_body(request: Request, state: &SharedState) -> AppResult<Self> {
        <Self as axum::extract::FromRequest<SharedState>>::from_request(request, state).await
    }
}

pub async fn get_run(State(state): State<SharedState>, Path(id): Path<Uuid>) -> AppResult<Json<Run>> {
    let run = run::load(&state.pool, id, false).await?;
    Ok(Json(run::to_api(&state, &run)?))
}

/// Changes the run's playback state in one transaction and announces it.
async fn control(state: &SharedState, id: Uuid, target: RunStatus) -> AppResult<Json<Run>> {
    state.limits.check_control(id)?;
    let mut tx = state.pool.begin().await?;
    let run = run::load(&mut *tx, id, true).await?;
    let current = run.status();
    if current == target {
        tx.rollback().await?;
        return Ok(Json(run::to_api(state, &run)?));
    }
    if current == RunStatus::Stopped {
        return Err(AppError::conflict("the run is stopped"));
    }
    match target {
        RunStatus::Paused => {
            sqlx::query!(
                "UPDATE runs SET status = 'paused', ticked_at = NULL, paused_at = now() WHERE id = $1",
                id
            )
            .execute(&mut *tx)
            .await?;
        }
        RunStatus::Playing => {
            // Count active runs again: a stopped run cannot come back, so resume needs no slot check.
            sqlx::query!(
                "UPDATE runs SET status = 'playing', ticked_at = now(), paused_at = NULL WHERE id = $1",
                id
            )
            .execute(&mut *tx)
            .await?;
        }
        RunStatus::Stopped => {
            sqlx::query!(
                "UPDATE runs SET status = 'stopped', ticked_at = NULL, stopped_at = now() WHERE id = $1",
                id
            )
            .execute(&mut *tx)
            .await?;
        }
    }
    let updated = run::load(&mut *tx, id, false).await?;
    hub::append(&mut tx, id, &[SseEvent::RunState(updated.run_state())]).await?;
    audit(
        &mut tx,
        id,
        "run_control",
        serde_json::json!({ "status": status_str(target) }),
    )
    .await?;
    tx.commit().await?;
    state.hub.notify(id);
    Ok(Json(run::to_api(state, &updated)?))
}

pub async fn pause_run(State(state): State<SharedState>, Path(id): Path<Uuid>) -> AppResult<Json<Run>> {
    control(&state, id, RunStatus::Paused).await
}

pub async fn resume_run(State(state): State<SharedState>, Path(id): Path<Uuid>) -> AppResult<Json<Run>> {
    control(&state, id, RunStatus::Playing).await
}

pub async fn stop_run(State(state): State<SharedState>, Path(id): Path<Uuid>) -> AppResult<Json<Run>> {
    control(&state, id, RunStatus::Stopped).await
}

/// How long nobody has watched a run whose page said it closes, as `seen_at` has it: only the time for
/// a reload is left until `left`, when the run is stopped.
fn waiting_s(left: std::time::Duration) -> f64 {
    left.saturating_sub(maintenance::RELOAD).as_secs_f64()
}

/// The page of one viewer closes (`POST /v1/runs/{id}/leave`). The run ends soon, unless somebody still
/// watches it: another screen, or this one after a reload.
pub async fn leave_run(State(state): State<SharedState>, Path(id): Path<Uuid>) -> AppResult<StatusCode> {
    let known = sqlx::query!(
        "UPDATE runs SET seen_at = now() - make_interval(secs => $2) WHERE id = $1 AND expires_at > now()",
        id,
        state.config.run_left.map_or(0.0, waiting_s)
    )
    .execute(&state.pool)
    .await?;
    if known.rows_affected() == 0 {
        return Err(AppError::not_found("run"));
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn set_speed(
    State(state): State<SharedState>,
    Path(id): Path<Uuid>,
    JsonBody(body): JsonBody<SetSpeed>,
) -> AppResult<Json<Run>> {
    state.limits.check_control(id)?;
    check_speed(body.speed)?;
    let mut tx = state.pool.begin().await?;
    let run = run::load(&mut *tx, id, true).await?;
    if run.status() == RunStatus::Stopped {
        return Err(AppError::conflict("the run is stopped"));
    }
    if run.speed == body.speed {
        tx.rollback().await?;
        return Ok(Json(run::to_api(&state, &run)?));
    }
    // Bank the time played at the old speed before the new one applies.
    sqlx::query!(
        "UPDATE runs
            SET event_t = CASE WHEN ticked_at IS NULL THEN event_t
                               ELSE least(duration_s, event_t + extract(epoch FROM now() - ticked_at) * speed) END,
                ticked_at = CASE WHEN ticked_at IS NULL THEN NULL ELSE now() END,
                speed = $2
          WHERE id = $1",
        id,
        body.speed
    )
    .execute(&mut *tx)
    .await?;
    let updated = run::load(&mut *tx, id, false).await?;
    hub::append(&mut tx, id, &[SseEvent::RunState(updated.run_state())]).await?;
    audit(
        &mut tx,
        id,
        "speed",
        serde_json::json!({ "from": run.speed, "to": body.speed }),
    )
    .await?;
    tx.commit().await?;
    state.hub.notify(id);
    Ok(Json(run::to_api(&state, &updated)?))
}

pub async fn set_alpha(
    State(state): State<SharedState>,
    Path(id): Path<Uuid>,
    JsonBody(body): JsonBody<SetAlpha>,
) -> AppResult<Json<Run>> {
    state.limits.check_control(id)?;
    // One transaction from the check to the last event: the run row stays locked throughout.
    let mut tx = state.pool.begin().await?;
    let run = run::load(&mut *tx, id, true).await?;
    let entry = run::entry(&state, &run)?;
    let option = entry
        .gate
        .alpha_options()
        .into_iter()
        .find(|o| o.alpha == body.alpha);
    match option {
        Some(o) if o.selectable => {}
        Some(o) => {
            return Err(AppError::unprocessable(
                o.reason
                    .unwrap_or_else(|| format!("alpha {} is not selectable", body.alpha)),
            ));
        }
        None => {
            return Err(AppError::unprocessable(format!(
                "alpha {} is not calibrated",
                body.alpha
            )));
        }
    }
    if run.alpha() == body.alpha {
        tx.rollback().await?;
        return Ok(Json(run::to_api(&state, &run)?));
    }
    let changed = alpha::change(
        &state,
        &mut tx,
        &run,
        body.alpha,
        alpha::Actor::Operator,
        serde_json::json!({}),
    )
    .await?;
    tx.commit().await?;
    state.hub.notify(id);
    if changed.queued {
        state.jobs_ready.notify_waiters();
    }
    Ok(Json(run::to_api(&state, &changed.run)?))
}

/// Turns the shift-response guardrail on or off for a run (`PUT /v1/runs/{id}/guardrail`).
pub async fn set_guardrail(
    State(state): State<SharedState>,
    Path(id): Path<Uuid>,
    JsonBody(body): JsonBody<SetGuardrail>,
) -> AppResult<Json<Run>> {
    state.limits.check_control(id)?;
    let mut tx = state.pool.begin().await?;
    let run = run::load(&mut *tx, id, true).await?;
    if run.status() == RunStatus::Stopped {
        return Err(AppError::conflict("the run is stopped"));
    }
    if run.auto_guardrail == body.auto {
        tx.rollback().await?;
        return Ok(Json(run::to_api(&state, &run)?));
    }
    sqlx::query!("UPDATE runs SET auto_guardrail = $2 WHERE id = $1", id, body.auto)
        .execute(&mut *tx)
        .await?;
    audit(
        &mut tx,
        id,
        "guardrail_mode",
        serde_json::json!({ "auto": body.auto }),
    )
    .await?;
    let updated = run::load(&mut *tx, id, false).await?;
    tx.commit().await?;
    Ok(Json(run::to_api(&state, &updated)?))
}

pub async fn set_llm(
    State(state): State<SharedState>,
    Path(id): Path<Uuid>,
    JsonBody(body): JsonBody<SetLlm>,
) -> AppResult<Json<LlmState>> {
    state.limits.check_control(id)?;
    let mut tx = state.pool.begin().await?;
    let run = run::load(&mut *tx, id, true).await?;
    sqlx::query!(
        "UPDATE runs SET llm_mode = $2 WHERE id = $1",
        id,
        llm_mode_str(body.mode)
    )
    .execute(&mut *tx)
    .await?;
    let llm = state.extractor.set_mode(id, body.mode);
    if run.llm_mode() != body.mode {
        hub::append(&mut tx, id, &[SseEvent::LlmState(llm.clone())]).await?;
        audit(
            &mut tx,
            id,
            "llm_mode",
            serde_json::json!({ "mode": llm_mode_str(body.mode) }),
        )
        .await?;
    }
    tx.commit().await?;
    state.hub.notify(id);
    Ok(Json(llm))
}

pub async fn get_queue(
    State(state): State<SharedState>,
    Path(id): Path<Uuid>,
) -> AppResult<Json<siaga_contract::QueueSnapshot>> {
    let mut conn = state.pool.acquire().await?;
    let run = run::load(&mut *conn, id, false).await?;
    Ok(Json(view::snapshot(&state, &mut conn, &run).await?))
}

pub async fn get_guarantee(
    State(state): State<SharedState>,
    Path(id): Path<Uuid>,
) -> AppResult<Json<siaga_contract::GuaranteeUpdated>> {
    let mut conn = state.pool.acquire().await?;
    let run = run::load(&mut *conn, id, false).await?;
    Ok(Json(view::guarantee(&state, &mut conn, &run).await?))
}

pub async fn get_incidents(
    State(state): State<SharedState>,
    Path(id): Path<Uuid>,
) -> AppResult<Json<IncidentList>> {
    let run = run::load(&state.pool, id, false).await?;
    Ok(Json(IncidentList {
        incidents: view::incidents(&state.pool, run.id).await?,
    }))
}

pub async fn get_drafts(
    State(state): State<SharedState>,
    Path(id): Path<Uuid>,
) -> AppResult<Json<DraftList>> {
    let run = run::load(&state.pool, id, false).await?;
    Ok(Json(DraftList {
        drafts: view::drafts(&state.pool, run.id).await?,
    }))
}

pub async fn decide_draft(
    State(state): State<SharedState>,
    Path(id): Path<Uuid>,
    JsonBody(decision): JsonBody<DraftDecision>,
) -> AppResult<Json<Draft>> {
    Ok(Json(drafts::decide(&state, id, decision).await?))
}

#[derive(Debug, Deserialize)]
pub struct SummaryQuery {
    q: Option<String>,
    class: Option<String>,
    cursor: Option<String>,
    limit: Option<i64>,
}

pub async fn search_summary(
    State(state): State<SharedState>,
    Path(id): Path<Uuid>,
    query: Result<Query<SummaryQuery>, axum::extract::rejection::QueryRejection>,
) -> AppResult<Json<siaga_contract::SummaryPage>> {
    let Query(query) = query.map_err(|_| AppError::bad_request("invalid query parameters"))?;
    let q = query.q.as_deref().map(str::trim).filter(|q| !q.is_empty());
    if q.is_some_and(|q| q.chars().count() > 200) {
        return Err(AppError::bad_request("q is longer than 200 characters"));
    }
    let class = match query.class.as_deref() {
        None => None,
        Some(c) => Some(parse_class(c).ok_or_else(|| AppError::bad_request("unknown class"))?),
    };
    let cursor = match query.cursor.as_deref() {
        None => None,
        Some(c) => Some(
            c.parse::<Uuid>()
                .map_err(|_| AppError::bad_request("invalid cursor"))?,
        ),
    };
    let limit = query.limit.unwrap_or(20);
    if !(1..=100).contains(&limit) {
        return Err(AppError::bad_request("limit must be between 1 and 100"));
    }
    let run = run::load(&state.pool, id, false).await?;
    Ok(Json(view::summary(&state, &run, q, class, cursor, limit).await?))
}

pub async fn get_message(
    State(state): State<SharedState>,
    Path(id): Path<Uuid>,
) -> AppResult<Json<siaga_contract::MessageDetail>> {
    Ok(Json(view::message_detail(&state, id).await?))
}

fn check_text(text: &str) -> AppResult<()> {
    if text.trim().is_empty() {
        return Err(AppError::bad_request("text is empty"));
    }
    if text.len() > MAX_TEXT_BYTES {
        return Err(AppError::too_large("a message text is larger than 4 KB"));
    }
    Ok(())
}

fn authorized(state: &SharedState, headers: &HeaderMap) -> bool {
    bearer_matches(headers, state.config.ingest_token.as_deref())
}

/// The request's bearer token equals `expected`; never true when no token is expected.
fn bearer_matches(headers: &HeaderMap, expected: Option<&str>) -> bool {
    let Some(expected) = expected else {
        return false;
    };
    let given = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .unwrap_or("");
    // Compare digests, so neither the content nor the length of the token leaks through timing.
    let a = Sha256::digest(given.as_bytes());
    let b = Sha256::digest(expected.as_bytes());
    bool::from(a.ct_eq(&b))
}

fn backpressure(state: &SharedState, adding: usize) -> AppResult<()> {
    let depth = state.queue_depth.load(std::sync::atomic::Ordering::Relaxed);
    if depth + adding as i64 > state.config.max_queue_depth {
        metrics::counter!("siaga_backpressure_total").increment(1);
        return Err(AppError::retry(
            ErrorCode::RateLimited,
            "the job queue is full; retry later",
            5,
        ));
    }
    Ok(())
}

/// Live runs among `ids` with their event time; 404 when one is unknown, 409 when one is stopped.
/// The clock of a paused run creeps on, a second in 1,000, so a message is still later than the one
/// before it: the incident agent tells by that which reports are new.
async fn live_runs(state: &SharedState, ids: &[Uuid]) -> AppResult<std::collections::HashMap<Uuid, f64>> {
    let rows = sqlx::query!(
        r#"SELECT id, status,
                  CASE WHEN duration_s = 0 THEN extract(epoch FROM now() - created_at)::float8
                       ELSE event_t + coalesce(extract(epoch FROM now() - paused_at)::float8 / 1000, 0)
                  END AS "t!"
             FROM runs WHERE id = ANY($1) AND expires_at > now()"#,
        ids
    )
    .fetch_all(&state.pool)
    .await?;
    let mut out = std::collections::HashMap::new();
    for r in rows {
        if r.status == "stopped" {
            return Err(AppError::conflict(format!("run {} is stopped", r.id)));
        }
        out.insert(r.id, r.t);
    }
    if ids.iter().any(|id| !out.contains_key(id)) {
        return Err(AppError::not_found("run"));
    }
    Ok(out)
}

pub async fn ingest_messages(
    State(state): State<SharedState>,
    headers: HeaderMap,
    JsonBody(raw): JsonBody<serde_json::Value>,
) -> AppResult<Response> {
    if !authorized(&state, &headers) {
        return Err(AppError::new(
            ErrorCode::Unauthorized,
            "missing or wrong ingest token",
        ));
    }
    // Size limits before the schema, so an oversized text is a 413 rather than a 400.
    let texts: Vec<&str> = match raw.get("messages").and_then(|m| m.as_array()) {
        Some(list) => list.iter().filter_map(|m| m.get("text")?.as_str()).collect(),
        None => raw.get("text").and_then(|t| t.as_str()).into_iter().collect(),
    };
    if texts.iter().any(|t| t.len() > MAX_TEXT_BYTES) {
        return Err(AppError::too_large("a message text is larger than 4 KB"));
    }
    let request: IngestRequest = serde_json::from_value(raw)
        .map_err(|e| AppError::bad_request(format!("body does not match its schema: {e}")))?;
    let messages = request.into_messages();
    if messages.is_empty() || messages.len() > MAX_BATCH {
        return Err(AppError::bad_request("a batch holds 1 to 500 messages"));
    }
    for m in &messages {
        check_text(&m.text)?;
        if m.source.is_empty() || m.source.chars().count() > 64 {
            return Err(AppError::bad_request("source must be 1 to 64 characters"));
        }
        if m.external_id
            .as_ref()
            .is_some_and(|e| e.is_empty() || e.chars().count() > 128)
        {
            return Err(AppError::bad_request("external_id must be 1 to 128 characters"));
        }
    }
    backpressure(&state, messages.len())?;
    let mut run_ids: Vec<Uuid> = messages.iter().map(|m| m.run_id).collect();
    run_ids.sort();
    run_ids.dedup();
    let runs = live_runs(&state, &run_ids).await?;
    let new: Vec<NewMessage> = messages
        .into_iter()
        .map(|m| NewMessage {
            id: Uuid::now_v7(),
            t: runs.get(&m.run_id).copied().unwrap_or(0.0),
            run_id: m.run_id,
            source: m.source,
            external_id: m.external_id,
            text: m.text,
            sent_at: m.sent_at,
            origin: Origin::Live,
            label: None,
        })
        .collect();
    let mut tx = state.pool.begin().await?;
    let stored = ingest::store(&mut tx, &state.dedup_key, &new).await?;
    tx.commit().await?;
    state.jobs_ready.notify_waiters();
    Ok(accepted(stored))
}

fn accepted(stored: Stored) -> Response {
    let body = IngestAccepted {
        accepted: stored.accepted,
        duplicates: stored.duplicates,
        ids: stored.ids,
    };
    (StatusCode::ACCEPTED, Json(body)).into_response()
}

/// A visitor's own list, added to a run.
pub async fn import_messages(
    State(state): State<SharedState>,
    Path(id): Path<Uuid>,
    client: Option<axum::Extension<crate::ratelimit::ClientIp>>,
    JsonBody(raw): JsonBody<serde_json::Value>,
) -> AppResult<Response> {
    // Size limits before the schema, so an oversized text is a 413 rather than a 400.
    let texts = raw.get("messages").and_then(|m| m.as_array());
    if texts.is_some_and(|list| {
        let mut texts = list.iter().filter_map(|t| t.as_str());
        texts.any(|t| t.len() > MAX_TEXT_BYTES)
    }) {
        return Err(AppError::too_large("a message text is larger than 4 KB"));
    }
    let RunImport { messages } = serde_json::from_value(raw)
        .map_err(|e| AppError::bad_request(format!("body does not match its schema: {e}")))?;
    if messages.is_empty() || messages.len() > MAX_IMPORT {
        return Err(AppError::bad_request(format!(
            "a list holds 1 to {MAX_IMPORT} messages"
        )));
    }
    for text in &messages {
        check_text(text)?;
    }
    state
        .limits
        .check_try(id, client.map_or(std::net::IpAddr::from([0, 0, 0, 0]), |c| c.0.0))?;
    backpressure(&state, messages.len())?;
    let runs = live_runs(&state, &[id]).await?;
    // One time for the whole list: a text that stands in it twice is one message.
    let sent_at = Utc::now();
    let new: Vec<NewMessage> = messages
        .into_iter()
        .map(|text| NewMessage {
            id: Uuid::now_v7(),
            run_id: id,
            source: ingest::IMPORT.to_owned(),
            external_id: None,
            text,
            sent_at,
            t: runs.get(&id).copied().unwrap_or(0.0),
            origin: Origin::Live,
            label: None,
        })
        .collect();
    let mut tx = state.pool.begin().await?;
    // Locks the run, so that two lists at once cannot pass the limit together.
    run::load(&mut *tx, id, true).await?;
    let held = sqlx::query_scalar!(
        r#"SELECT count(*) AS "n!" FROM messages WHERE run_id = $1 AND source = $2"#,
        id,
        ingest::IMPORT
    )
    .fetch_one(&mut *tx)
    .await?;
    if held + new.len() as i64 > MAX_IMPORT as i64 {
        return Err(AppError::conflict(format!(
            "a run takes {MAX_IMPORT} messages of your own, and this one holds {held}"
        )));
    }
    let stored = ingest::store(&mut tx, &state.dedup_key, &new).await?;
    tx.commit().await?;
    state.jobs_ready.notify_waiters();
    Ok(accepted(stored))
}

pub async fn try_message(
    State(state): State<SharedState>,
    Path(id): Path<Uuid>,
    client: Option<axum::Extension<crate::ratelimit::ClientIp>>,
    JsonBody(body): JsonBody<serde_json::Value>,
) -> AppResult<Response> {
    if body
        .get("text")
        .and_then(|t| t.as_str())
        .is_some_and(|t| t.len() > MAX_TEXT_BYTES)
    {
        return Err(AppError::too_large("the text is larger than 4 KB"));
    }
    let body: TryMessage = serde_json::from_value(body)
        .map_err(|e| AppError::bad_request(format!("body does not match its schema: {e}")))?;
    let id = add_one(state, id, client, body.text, ingest::CONSOLE).await?;
    Ok((StatusCode::ACCEPTED, Json(TryMessageAccepted { id })).into_response())
}

/// What an SMS gateway posts for an incoming message, in the form Twilio gave it: the text is in
/// `Body`. The sender's number, in `From`, is not read.
#[derive(Debug, serde::Deserialize)]
struct IncomingSms {
    #[serde(rename = "Body")]
    text: String,
}

/// A report through a run's report link, as JSON from the page behind it or as a gateway's form. The
/// answer says nothing: the id of the message would lead to the id of the run, which opens the console.
pub async fn report(
    State(state): State<SharedState>,
    Path(key): Path<Uuid>,
    client: Option<axum::Extension<crate::ratelimit::ClientIp>>,
    request: Request,
) -> AppResult<Response> {
    let form = request
        .headers()
        .get(header::CONTENT_TYPE)
        .is_some_and(|t| t.as_bytes().starts_with(b"application/x-www-form-urlencoded"));
    let text = if form {
        let Form(sms) = Form::<IncomingSms>::from_request(request, &state)
            .await
            .map_err(|e| AppError::bad_request(e.body_text()))?;
        sms.text
    } else {
        let JsonBody(body) = JsonBody::<TryMessage>::from_request(request, &state).await?;
        body.text
    };
    let run = sqlx::query_scalar!("SELECT id FROM runs WHERE report_key = $1", key)
        .fetch_optional(&state.pool)
        .await?
        .ok_or_else(|| AppError::not_found("report link"))?;
    match add_one(state, run, client, text, ingest::REPORT).await {
        // The usual words name the run.
        Err(AppError::Api {
            code: ErrorCode::Conflict,
            ..
        }) => Err(AppError::conflict(
            "the run has ended, its link takes no more reports",
        )),
        Err(error) => Err(error),
        // A gateway takes the answer for a reply to the sender: an empty one sends none.
        Ok(_) if form => Ok(([(header::CONTENT_TYPE, "text/xml")], "<Response/>").into_response()),
        Ok(_) => Ok(StatusCode::NO_CONTENT.into_response()),
    }
}

/// Adds the message that one person sent to a run and has it decided at once.
async fn add_one(
    state: SharedState,
    run_id: Uuid,
    client: Option<axum::Extension<crate::ratelimit::ClientIp>>,
    text: String,
    source: &str,
) -> AppResult<Uuid> {
    check_text(&text)?;
    state.limits.check_try(
        run_id,
        client.map_or(std::net::IpAddr::from([0, 0, 0, 0]), |c| c.0.0),
    )?;
    backpressure(&state, 1)?;
    let runs = live_runs(&state, &[run_id]).await?;
    let message = NewMessage {
        id: Uuid::now_v7(),
        run_id,
        source: source.to_owned(),
        external_id: None,
        text,
        sent_at: Utc::now(),
        t: runs.get(&run_id).copied().unwrap_or(0.0),
        origin: Origin::Live,
        label: None,
    };
    let mut tx = state.pool.begin().await?;
    let stored = ingest::store(&mut tx, &state.dedup_key, std::slice::from_ref(&message)).await?;
    tx.commit().await?;
    state.jobs_ready.notify_waiters();
    let id = stored.ids.first().copied().unwrap_or(message.id);
    // Someone is waiting for this decision.
    tokio::spawn(crate::gate_worker::decide_now(state, id));
    Ok(id)
}

fn action_hash(message_id: Uuid, request: &ActionRequest) -> AppResult<Vec<u8>> {
    let json = serde_json::to_vec(request).map_err(|e| AppError::internal(e.to_string()))?;
    Ok(Sha256::new()
        .chain_update(message_id.as_bytes())
        .chain_update(json)
        .finalize()
        .to_vec())
}

fn stored_action(r: &StoredActionRow) -> ActionApplied {
    ActionApplied {
        id: r.id,
        message_id: r.message_id,
        action: view::parse_action(&r.action),
        role: r.role.as_deref().and_then(view::parse_role),
        class: r.class.as_deref().and_then(parse_class),
        at: r.at,
        by: r.person.clone(),
    }
}

struct StoredActionRow {
    id: Uuid,
    message_id: Uuid,
    request_hash: Vec<u8>,
    action: String,
    role: Option<String>,
    class: Option<String>,
    at: chrono::DateTime<Utc>,
    person: Option<String>,
}

async fn find_action(
    conn: &mut sqlx::PgConnection,
    run_id: Uuid,
    key: &str,
) -> sqlx::Result<Option<StoredActionRow>> {
    sqlx::query_as!(
        StoredActionRow,
        "SELECT id, message_id, request_hash, action, role, class, at, person FROM actions
          WHERE run_id = $1 AND idempotency_key = $2",
        run_id,
        key
    )
    .fetch_optional(conn)
    .await
}

pub fn action_str(kind: ActionKind) -> &'static str {
    match kind {
        ActionKind::Acknowledge => "acknowledge",
        ActionKind::Assign => "assign",
        ActionKind::WrongClass => "wrong_class",
        ActionKind::Take => "take",
        ActionKind::Finish => "finish",
    }
}

pub fn role_str(role: DemoRole) -> &'static str {
    match role {
        DemoRole::Sar => "sar",
        DemoRole::Medical => "medical",
        DemoRole::Logistics => "logistics",
    }
}

/// Records an action under its key; `None` when the run has used the key before.
pub async fn insert_action(
    conn: &mut sqlx::PgConnection,
    run_id: Uuid,
    message_id: Uuid,
    key: &str,
    request: &ActionRequest,
) -> AppResult<Option<ActionApplied>> {
    let (role, class) = match request {
        ActionRequest::Acknowledge {} => (None, None),
        ActionRequest::Assign { role } => (Some(*role), None),
        ActionRequest::WrongClass { class } => (None, Some(*class)),
    };
    let row = sqlx::query_as!(
        StoredActionRow,
        "INSERT INTO actions (id, run_id, message_id, idempotency_key, request_hash, action, role, class,
                              person)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (run_id, idempotency_key) DO NOTHING
         RETURNING id, message_id, request_hash, action, role, class, at, person",
        Uuid::now_v7(),
        run_id,
        message_id,
        key,
        action_hash(message_id, request)?,
        action_str(request.kind()),
        role.map(role_str),
        class.map(|c| c.as_str()),
        person::current()
    )
    .fetch_optional(conn)
    .await?;
    Ok(row.as_ref().map(stored_action))
}

pub async fn apply_action(
    State(state): State<SharedState>,
    Path(message_id): Path<Uuid>,
    headers: HeaderMap,
    JsonBody(request): JsonBody<ActionRequest>,
) -> AppResult<Response> {
    let key = headers
        .get("idempotency-key")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|k| !k.is_empty())
        .ok_or_else(|| AppError::bad_request("the Idempotency-Key header is required"))?
        .to_owned();
    if key.chars().count() > 128 {
        return Err(AppError::bad_request(
            "Idempotency-Key is longer than 128 characters",
        ));
    }
    let hash = action_hash(message_id, &request)?;
    let m = sqlx::query!(
        r#"SELECT m.run_id, d.message_id AS "decided?"
             FROM messages m
             JOIN runs r ON r.id = m.run_id AND r.expires_at > now()
             LEFT JOIN decisions d ON d.message_id = m.id
            WHERE m.id = $1"#,
        message_id
    )
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::not_found("message"))?;
    let run_id = m.run_id;

    let mut tx = state.pool.begin().await?;
    if let Some(existing) = find_action(&mut tx, run_id, &key).await? {
        return replayed(existing, &hash);
    }
    if m.decided.is_none() {
        return Err(AppError::unprocessable("the message has not been decided yet"));
    }
    state.limits.check_action(run_id)?;
    let Some(applied) = insert_action(&mut tx, run_id, message_id, &key, &request).await? else {
        // A concurrent request with the same key won the race.
        tx.rollback().await?;
        let mut conn = state.pool.acquire().await?;
        let existing = find_action(&mut conn, run_id, &key)
            .await?
            .ok_or_else(|| AppError::internal("idempotency key vanished"))?;
        return replayed(existing, &hash);
    };
    if let Some(class) = applied.class {
        sqlx::query!(
            "INSERT INTO audit_labels (run_id, message_id, source, class, is_p0) VALUES ($1, $2, 'dispatcher', $3, $4)",
            run_id,
            message_id,
            class.as_str(),
            class.is_p0()
        )
        .execute(&mut *tx)
        .await?;
    }
    audit(
        &mut tx,
        run_id,
        "action",
        serde_json::json!({
            "message_id": message_id, "action": applied.action, "role": applied.role, "class": applied.class
        }),
    )
    .await?;
    let mut events = vec![SseEvent::ActionApplied(applied.clone())];
    let incident_id = sqlx::query_scalar!(
        "SELECT incident_id FROM incident_messages WHERE message_id = $1",
        message_id
    )
    .fetch_optional(&mut *tx)
    .await?;
    if let Some(incident_id) = incident_id {
        let run = run::load(&mut *tx, run_id, false).await?;
        let thresholds = run::thresholds(run::entry(&state, &run)?.gate.as_ref(), run.alpha());
        refresh_open_urgent(&mut tx, run_id, Some(incident_id), &thresholds).await?;
        if let Some(incident) = stored_incident(&mut tx, run_id, incident_id).await? {
            events.push(SseEvent::IncidentUpserted(incident));
        }
    }
    hub::append(&mut tx, run_id, &events).await?;
    tx.commit().await?;
    state.hub.notify(run_id);
    metrics::counter!("siaga_actions_total", "action" => action_str(applied.action)).increment(1);
    Ok((StatusCode::CREATED, Json(applied)).into_response())
}

fn replayed(existing: StoredActionRow, hash: &[u8]) -> AppResult<Response> {
    if existing.request_hash == hash {
        Ok((StatusCode::OK, Json(stored_action(&existing))).into_response())
    } else {
        Err(AppError::conflict(
            "this Idempotency-Key was used for a different request",
        ))
    }
}

/// For tests and tools: the run row.
pub async fn load_run(state: &SharedState, id: Uuid) -> AppResult<RunRow> {
    run::load(&state.pool, id, false).await
}

/// Parses a body that already passed the size check (used by tests).
pub fn parse_body<T: serde::de::DeserializeOwned>(bytes: &[u8]) -> AppResult<T> {
    body::parse(bytes)
}
