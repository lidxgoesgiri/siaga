//! LLM extraction and incident clustering, after the gate and outside the guarantee.
//!
//! An extraction can promote a doubt-band message into the queue; nothing here can take a message
//! out of the queue. When the LLM is off, down or out of quota the extractor says so in the
//! extraction status and the gate carries on unaffected.

use std::time::{Duration, Instant};

use tokio::task::JoinHandle;
use tracing::Instrument;

use siaga_contract::{ExtractionDone, ExtractionStatus, IncidentPriority, SseEvent};
use siaga_core::{ClusterInput, ExtractPurpose, ExtractRequest};
use uuid::Uuid;

use crate::error::AppError;
use crate::hub;
use crate::ingest::origin_str;
use crate::jobs::{self, Job, JobKind};
use crate::run;
use crate::state::SharedState;

/// How long a worker stays with one extraction. One that needs no LLM call (a cached answer, the
/// quota spent, the breaker open) is done well inside this. A new call can wait a minute for its
/// rate-limit slot: the worker then takes the next job and the call goes on beside it.
const HAND_OFF: Duration = Duration::from_secs(1);

/// The extractions one worker may have going on beside the job in hand.
const MAX_BESIDE: usize = 8;

/// An extraction's lease covers the wait for a rate-limit slot and the retries after it, so
/// another worker does not start the same call a second time.
const EXTRACT_LEASE: Duration = Duration::from_secs(300);

/// Runs one extraction or clustering worker until shutdown. A worker takes one job at a time; an
/// extraction that is still waiting for the LLM after `HAND_OFF` no longer holds it up. The
/// extractor's own limits cap the LLM calls in flight.
pub async fn run(state: SharedState, worker: String, kind: JobKind) {
    tracing::info!(%worker, kind = kind.as_str(), "worker started");
    let lease = match kind {
        JobKind::Extract => state.config.job_lease.max(EXTRACT_LEASE),
        _ => state.config.job_lease,
    };
    let mut beside: Vec<JoinHandle<()>> = Vec::new();
    loop {
        if state.shutdown.is_cancelled() {
            break;
        }
        beside.retain(|task| !task.is_finished());
        if beside.len() >= MAX_BESIDE {
            let _ = beside.remove(0).await;
            continue;
        }
        let notified = state.jobs_ready.notified();
        match jobs::claim(&state.pool, kind, 1, lease, &worker).await {
            Ok(batch) if !batch.is_empty() => {
                for job in batch {
                    if kind != JobKind::Extract {
                        handle(&state, &worker, kind, &job).await;
                        continue;
                    }
                    let (state, worker) = (state.clone(), worker.clone());
                    let mut task = tokio::spawn(async move { handle(&state, &worker, kind, &job).await });
                    if tokio::time::timeout(HAND_OFF, &mut task).await.is_err() {
                        beside.push(task);
                    }
                }
                continue;
            }
            Ok(_) => {}
            Err(error) => tracing::warn!(%worker, %error, "cannot claim jobs"),
        }
        tokio::select! {
            () = notified => {}
            () = tokio::time::sleep(Duration::from_millis(500)) => {}
            () = state.shutdown.cancelled() => break,
        }
    }
    // Work in flight finishes before the worker stops.
    for task in beside {
        let _ = task.await;
    }
    tracing::info!(%worker, "worker stopped");
}

/// Runs one job and records its failure, if any.
async fn handle(state: &SharedState, worker: &str, kind: JobKind, job: &Job) {
    let span =
        tracing::info_span!("job", kind = kind.as_str(), message_id = %job.message_id, run_id = %job.run_id);
    let result = match kind {
        JobKind::Cluster => cluster(state, job).instrument(span).await,
        _ => extract(state, job).instrument(span).await,
    };
    if let Err(error) = result {
        tracing::warn!(%worker, %error, message_id = %job.message_id, "job failed");
        if let Err(error) = jobs::fail(
            &state.pool,
            &[job.id],
            &error.to_string(),
            state.config.job_max_attempts,
        )
        .await
        {
            tracing::error!(%error, "cannot record job failure; the lease will expire");
        }
    }
}

fn status_str(s: ExtractionStatus) -> &'static str {
    match s {
        ExtractionStatus::Ok => "ok",
        ExtractionStatus::Failed => "failed",
        ExtractionStatus::Quota => "quota",
        ExtractionStatus::Breaker => "breaker",
    }
}

async fn extract(state: &SharedState, job: &Job) -> Result<(), AppError> {
    let m = sqlx::query!(
        r#"SELECT m.text_masked, d.passed,
                  EXISTS (SELECT 1 FROM extractions e WHERE e.message_id = m.id) AS "done!"
             FROM messages m JOIN decisions d ON d.message_id = m.id
            WHERE m.id = $1"#,
        job.message_id
    )
    .fetch_optional(&state.pool)
    .await?;
    let Some(m) = m else {
        let mut conn = state.pool.acquire().await?;
        return Ok(jobs::complete(&mut conn, &[job.id]).await?);
    };
    if m.done {
        let mut conn = state.pool.acquire().await?;
        return Ok(jobs::complete(&mut conn, &[job.id]).await?);
    }
    let purpose = if job.purpose.as_deref() == Some("promotion") {
        ExtractPurpose::Promotion
    } else {
        ExtractPurpose::Queue
    };
    let request = ExtractRequest {
        run_id: job.run_id,
        message_id: job.message_id,
        // Only the masked text leaves the server.
        text: m.text_masked,
        purpose,
    };
    let started = Instant::now();
    let outcome = state.extractor.extract(&request).await;
    metrics::histogram!("siaga_stage_seconds", "stage" => "extract").record(started.elapsed().as_secs_f64());
    // The LLM may only add to the queue: promotion needs a below-the-line message and an ok status.
    let promoted = purpose == ExtractPurpose::Promotion
        && outcome.promote
        && !m.passed
        && outcome.extraction.status == ExtractionStatus::Ok;
    let x = &outcome.extraction;
    let usage = outcome.usage;
    if let Some(u) = usage {
        metrics::counter!("siaga_llm_calls_total").increment(1);
        metrics::counter!("siaga_llm_tokens_total", "kind" => "prompt").increment(u64::from(u.prompt_tokens));
        metrics::counter!("siaga_llm_tokens_total", "kind" => "completion")
            .increment(u64::from(u.completion_tokens));
        metrics::counter!("siaga_llm_cost_microusd_total")
            .increment((u.cost_usd * 1e6).round().max(0.0) as u64);
    }
    metrics::counter!("siaga_extractions_total", "status" => status_str(x.status)).increment(1);

    let mut tx = state.pool.begin().await?;
    let needs = serde_json::to_value(&x.needs).map_err(|e| AppError::internal(e.to_string()))?;
    let inserted = sqlx::query_scalar!(
        r#"INSERT INTO extractions (message_id, run_id, status, needs, location, people, urgency, contact,
                                    summary, origin, model, promoted, prompt_tokens, completion_tokens,
                                    cost_usd, latency_ms)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
           ON CONFLICT (message_id) DO NOTHING
           RETURNING message_id"#,
        job.message_id,
        job.run_id,
        status_str(x.status),
        needs,
        x.location.as_deref(),
        x.people.and_then(|p| i32::try_from(p).ok()),
        x.urgency.map(|u| match u {
            siaga_contract::Urgency::High => "high",
            siaga_contract::Urgency::Medium => "medium",
            siaga_contract::Urgency::Low => "low",
        }),
        x.contact,
        x.summary.as_deref(),
        origin_str(x.origin),
        x.model.as_deref(),
        promoted,
        usage.map(|u| i32::try_from(u.prompt_tokens).unwrap_or(i32::MAX)),
        usage.map(|u| i32::try_from(u.completion_tokens).unwrap_or(i32::MAX)),
        usage.map(|u| u.cost_usd),
        usage.map(|u| u.latency_ms),
    )
    .fetch_optional(&mut *tx)
    .await?;
    let mut cluster_next = false;
    if inserted.is_some() {
        let done = ExtractionDone::new(job.message_id, x.clone(), promoted);
        hub::append(&mut tx, job.run_id, &[SseEvent::ExtractionDone(done)]).await?;
        if state.geo.is_some() && (m.passed || promoted) {
            jobs::enqueue(
                &mut tx,
                JobKind::Cluster,
                &[job.run_id],
                &[job.message_id],
                &[None],
            )
            .await?;
            cluster_next = true;
        }
        if promoted {
            metrics::counter!("siaga_promotions_total").increment(1);
        }
    }
    jobs::complete(&mut tx, &[job.id]).await?;
    tx.commit().await?;
    state.hub.notify(job.run_id);
    if cluster_next {
        state.jobs_ready.notify_waiters();
    }
    Ok(())
}

async fn cluster(state: &SharedState, job: &Job) -> Result<(), AppError> {
    let Some(geo) = &state.geo else {
        let mut conn = state.pool.acquire().await?;
        return Ok(jobs::complete(&mut conn, &[job.id]).await?);
    };
    let m = sqlx::query!(
        r#"SELECT m.text, m.text_masked, m.sent_at, e.location AS "location?",
                  EXISTS (SELECT 1 FROM incident_messages im WHERE im.message_id = m.id) AS "done!"
             FROM messages m LEFT JOIN extractions e ON e.message_id = m.id
            WHERE m.id = $1"#,
        job.message_id
    )
    .fetch_optional(&state.pool)
    .await?;
    let Some(m) = m.filter(|m| !m.done) else {
        let mut conn = state.pool.acquire().await?;
        return Ok(jobs::complete(&mut conn, &[job.id]).await?);
    };
    let run = match run::load(&state.pool, job.run_id, false).await {
        Ok(r) => r,
        Err(AppError::Api { .. }) => {
            let mut conn = state.pool.acquire().await?;
            return Ok(jobs::complete(&mut conn, &[job.id]).await?);
        }
        Err(e) => return Err(e),
    };
    let bbox = run::entry(state, &run)?.event.bbox;
    let query = m.location.as_deref().unwrap_or(&m.text_masked);
    let Some(place) = geo.geocoder.geocode(query, &bbox) else {
        // "Location uncertain": no incident for this message.
        let mut conn = state.pool.acquire().await?;
        return Ok(jobs::complete(&mut conn, &[job.id]).await?);
    };
    let embedding = state
        .embedder
        .embed(std::slice::from_ref(&m.text))
        .await
        .map_err(|e| AppError::internal(format!("embedding: {e}")))?
        .pop()
        .ok_or_else(|| AppError::internal("embedder returned nothing"))?;
    let incident = {
        let mut clusterers = geo.clusterers.lock().unwrap_or_else(|p| p.into_inner());
        let clusterer = clusterers
            .entry(job.run_id)
            .or_insert_with(|| (geo.new_clusterer)());
        clusterer.assign(ClusterInput {
            message_id: job.message_id,
            at: m.sent_at,
            place: place.clone(),
            embedding,
            urgent: true,
        })
    };
    let mut tx = state.pool.begin().await?;
    sqlx::query!(
        "INSERT INTO places (message_id, run_id, name, lat, lon, geonameid, confidence)
         VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING",
        job.message_id,
        job.run_id,
        place.name,
        place.lat,
        place.lon,
        i64::from(place.geonameid),
        place.confidence
    )
    .execute(&mut *tx)
    .await?;
    sqlx::query!(
        "INSERT INTO incidents (id, run_id, lat, lon, place, count, priority, open_urgent, first_at, last_at)
         VALUES ($1, $2, $3, $4, $5, $6, 'urgent', 0, $7, $8)
         ON CONFLICT (id) DO UPDATE SET lat = $3, lon = $4, place = $5, count = $6,
                first_at = $7, last_at = $8, updated_at = now()",
        incident.id,
        job.run_id,
        incident.lat,
        incident.lon,
        incident.place,
        i32::try_from(incident.count.max(1)).unwrap_or(i32::MAX),
        incident.first_at,
        incident.last_at
    )
    .execute(&mut *tx)
    .await?;
    let ids: Vec<Uuid> = incident.message_ids.clone();
    sqlx::query!(
        "INSERT INTO incident_messages (incident_id, message_id, run_id)
         SELECT $1, m, $2 FROM UNNEST($3::uuid[]) AS u(m)
         ON CONFLICT DO NOTHING",
        incident.id,
        job.run_id,
        &ids
    )
    .execute(&mut *tx)
    .await?;
    refresh_open_urgent(&mut tx, incident.id).await?;
    let stored = stored_incident(&mut tx, job.run_id, incident.id).await?;
    if let Some(stored) = stored {
        hub::append(&mut tx, job.run_id, &[SseEvent::IncidentUpserted(stored)]).await?;
    }
    jobs::complete(&mut tx, &[job.id]).await?;
    tx.commit().await?;
    state.hub.notify(job.run_id);
    Ok(())
}

/// Recounts the incident's urgent cards nobody has acted on, and its priority.
pub async fn refresh_open_urgent(conn: &mut sqlx::PgConnection, incident_id: Uuid) -> sqlx::Result<()> {
    sqlx::query!(
        r#"UPDATE incidents i
              SET open_urgent = s.open,
                  priority = CASE WHEN s.open > 0 THEN 'urgent' ELSE 'normal' END,
                  updated_at = now()
             FROM (SELECT count(*)::int AS open FROM incident_messages im
                    WHERE im.incident_id = $1
                      AND NOT EXISTS (SELECT 1 FROM actions a WHERE a.message_id = im.message_id)) s
            WHERE i.id = $1"#,
        incident_id
    )
    .execute(conn)
    .await?;
    Ok(())
}

/// The incident as stored, inside a transaction.
pub async fn stored_incident(
    conn: &mut sqlx::PgConnection,
    run_id: Uuid,
    id: Uuid,
) -> sqlx::Result<Option<siaga_contract::Incident>> {
    let row = sqlx::query!(
        r#"SELECT i.id, i.lat, i.lon, i.place, i.count, i.priority, i.open_urgent, i.first_at, i.last_at,
                  coalesce((SELECT array_agg(im.message_id ORDER BY im.message_id)
                              FROM incident_messages im WHERE im.incident_id = i.id), '{}') AS "message_ids!"
             FROM incidents i WHERE i.id = $1 AND i.run_id = $2"#,
        id,
        run_id
    )
    .fetch_optional(conn)
    .await?;
    Ok(row.map(|r| siaga_contract::Incident {
        id: r.id,
        lat: r.lat,
        lon: r.lon,
        place: r.place,
        count: r.count.max(1) as u64,
        priority: if r.priority == "urgent" {
            IncidentPriority::Urgent
        } else {
            IncidentPriority::Normal
        },
        open_urgent: r.open_urgent.max(0) as u64,
        message_ids: r.message_ids,
        first_at: r.first_at,
        last_at: r.last_at,
    }))
}
