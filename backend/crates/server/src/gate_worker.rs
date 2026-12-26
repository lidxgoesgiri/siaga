//! The gate worker: embeds claimed messages, scores them with the run's model, decides at the run's
//! alpha, draws the audit sample, and stores receipts and `message.decided` events in one
//! transaction. Never calls the LLM.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Instant;

use siaga_contract::{Alpha, MessageDecided, SseEvent};
use siaga_core::{Gate, LIKELY_URGENT, distress_word};
use uuid::Uuid;

use crate::error::AppError;
use crate::hub;
use crate::ingest;
use crate::jobs::{self, Job, JobKind};
use crate::run::{self, RunRow};
use crate::state::SharedState;
use crate::view::parse_origin;
use siaga_core::receipt::{DecisionContext, audit_draw, receipt};

/// Runs one gate worker until shutdown. In-flight work finishes before it returns.
pub async fn run(state: SharedState, worker: String) {
    tracing::info!(%worker, "gate worker started");
    loop {
        if state.shutdown.is_cancelled() {
            break;
        }
        let notified = state.jobs_ready.notified();
        let claimed = jobs::claim(
            &state.pool,
            JobKind::Gate,
            state.config.gate_batch,
            state.config.job_lease,
            &worker,
        )
        .await;
        match claimed {
            Ok(batch) if !batch.is_empty() => {
                let ids: Vec<i64> = batch.iter().map(|j| j.id).collect();
                if let Err(error) = process(&state, &batch).await {
                    tracing::warn!(%worker, %error, jobs = ids.len(), "gate batch failed");
                    if let Err(error) = jobs::fail(
                        &state.pool,
                        &ids,
                        &error.to_string(),
                        state.config.job_max_attempts,
                    )
                    .await
                    {
                        tracing::error!(%error, "cannot record gate failure; the lease will expire");
                    }
                }
                continue;
            }
            Ok(_) => {}
            Err(error) => tracing::warn!(%worker, %error, "cannot claim gate jobs"),
        }
        tokio::select! {
            () = notified => {}
            () = tokio::time::sleep(state.job_poll()) => {}
            () = state.shutdown.cancelled() => break,
        }
    }
    tracing::info!(%worker, "gate worker stopped");
}

/// Decides one message out of turn, for the person who typed it into the console: a replay can
/// have batches of posts queued ahead of it. When this fails the job is handed back, and when the
/// server stops meanwhile its lease runs out: a worker decides it either way.
pub async fn decide_now(state: SharedState, message_id: Uuid) {
    let lease = state.config.job_lease;
    let job = match jobs::claim_message(&state.pool, JobKind::Gate, message_id, lease, "typed").await {
        Ok(Some(job)) => job,
        Ok(None) => return,
        Err(error) => {
            tracing::warn!(%error, %message_id, "cannot claim a typed message out of turn");
            return;
        }
    };
    if let Err(error) = process(&state, std::slice::from_ref(&job)).await {
        tracing::warn!(%error, %message_id, "typed message not decided out of turn");
        if let Err(error) = jobs::release(&state.pool, &[job.id]).await {
            tracing::warn!(%error, "cannot hand the job back; the lease will expire");
        }
    }
}

struct Msg {
    id: Uuid,
    run_id: Uuid,
    source: String,
    text_masked: String,
    t: f64,
    received_at: chrono::DateTime<chrono::Utc>,
    origin: String,
    label: Option<String>,
    is_p0: Option<bool>,
}

/// Decides one claimed batch. Idempotent: a message already decided is skipped, so a batch taken
/// again after a lease expired has no second effect.
pub async fn process(state: &SharedState, batch: &[Job]) -> Result<(), AppError> {
    let started = Instant::now();
    let job_ids: Vec<i64> = batch.iter().map(|j| j.id).collect();
    let message_ids: Vec<Uuid> = batch.iter().map(|j| j.message_id).collect();
    let messages: Vec<Msg> = sqlx::query_as!(
        Msg,
        r#"SELECT m.id, m.run_id, m.source, m.text_masked, m.t, m.received_at, m.origin, m.label, m.is_p0
             FROM messages m
            WHERE m.id = ANY($1)
              AND NOT EXISTS (SELECT 1 FROM decisions d WHERE d.message_id = m.id)
            ORDER BY m.received_at, m.id"#,
        &message_ids
    )
    .fetch_all(&state.pool)
    .await?;

    if messages.is_empty() {
        let mut conn = state.pool.acquire().await?;
        jobs::complete(&mut conn, &job_ids).await?;
        return Ok(());
    }

    // Runs and their gates.
    let run_ids: Vec<Uuid> = {
        let mut v: Vec<Uuid> = messages.iter().map(|m| m.run_id).collect();
        v.sort();
        v.dedup();
        v
    };
    let mut runs: HashMap<Uuid, (RunRow, Arc<dyn Gate>)> = HashMap::new();
    for id in &run_ids {
        match run::load(&state.pool, *id, false).await {
            Ok(r) => {
                let gate = run::entry(state, &r)?.gate.clone();
                runs.insert(*id, (r, gate));
            }
            Err(AppError::Api { .. }) => {} // Expired run: its rows are about to go.
            Err(e) => return Err(e),
        }
    }

    // The masked text, exactly what the classifier was trained and calibrated on.
    let texts: Vec<String> = messages.iter().map(|m| m.text_masked.clone()).collect();
    let embed_started = Instant::now();
    let embeddings = state
        .embedder
        .embed(&texts)
        .await
        .map_err(|e| AppError::internal(format!("embedding: {e}")))?;
    metrics::histogram!("siaga_stage_seconds", "stage" => "embed")
        .record(embed_started.elapsed().as_secs_f64());
    if embeddings.len() != messages.len() {
        return Err(AppError::internal(
            "embedder returned the wrong number of vectors",
        ));
    }

    struct Row {
        msg_idx: usize,
        decided: MessageDecided,
        probs: serde_json::Value,
        embedding: Vec<f32>,
    }
    let mut rows: Vec<Row> = Vec::with_capacity(messages.len());
    // The batch's runs stay locked, in id order, until its receipts are stored: an alpha change
    // waits for this batch, and the batch decides at the alpha it finds, so a receipt never carries
    // an alpha the run had already left when the receipt was written.
    let mut tx = state.pool.begin().await?;
    let alphas: HashMap<Uuid, f64> = sqlx::query!(
        "SELECT id, alpha FROM runs WHERE id = ANY($1) ORDER BY id FOR NO KEY UPDATE",
        &run_ids
    )
    .fetch_all(&mut *tx)
    .await?
    .into_iter()
    .map(|r| (r.id, r.alpha))
    .collect();
    let score_started = Instant::now();
    for (i, (m, embedding)) in messages.iter().zip(embeddings).enumerate() {
        let (Some((r, gate)), Some(alpha)) = (runs.get(&m.run_id), alphas.get(&m.run_id)) else {
            continue;
        };
        let scores = gate
            .score(&embedding)
            .map_err(|e| AppError::internal(format!("scoring: {e}")))?;
        let thresholds = run::thresholds(gate.as_ref(), Alpha::from_value(*alpha).unwrap_or(Alpha::Five));
        let decision = gate.decide(&scores, &thresholds);
        let seed = r.audit_seed.max(0) as u64;
        let distress_word = distress_word(&m.text_masked);
        // The sample is drawn from what nobody will read.
        let audit = !decision.passed && distress_word.is_none() && audit_draw(seed, m.id, r.audit_rate);
        let latency_ms = started.elapsed().as_secs_f64() * 1e3;
        let receipt = receipt(
            gate.as_ref(),
            &scores,
            &thresholds,
            &decision,
            &DecisionContext {
                decided_at: chrono::Utc::now(),
                latency_ms,
                audit_rate: r.audit_rate,
                audit_seed: seed,
            },
        );
        rows.push(Row {
            embedding,
            msg_idx: i,
            probs: serde_json::to_value(scores.probs).map_err(|e| AppError::internal(e.to_string()))?,
            decided: MessageDecided {
                id: m.id,
                text: m.text_masked.clone(),
                t: m.t,
                received_at: m.received_at,
                s0: scores.s0,
                s1: scores.s1,
                g: decision.g.max(0.0),
                passed: decision.passed,
                class: scores.top_class(),
                origin: parse_origin(&m.origin),
                audit,
                receipt,
                distress_word,
            },
        });
    }
    metrics::histogram!("siaga_stage_seconds", "stage" => "score")
        .record(score_started.elapsed().as_secs_f64());

    let ids: Vec<Uuid> = rows.iter().map(|r| r.decided.id).collect();
    let run_col: Vec<Uuid> = rows.iter().map(|r| messages[r.msg_idx].run_id).collect();
    let col = |f: fn(&Row) -> f64| rows.iter().map(f).collect::<Vec<f64>>();
    let s0 = col(|r| r.decided.s0);
    let s1 = col(|r| r.decided.s1);
    let g = col(|r| r.decided.g);
    let alpha = col(|r| r.decided.receipt.alpha.value());
    let latency = col(|r| r.decided.receipt.latency_ms);
    let audit_rate = col(|r| r.decided.receipt.audit_rate);
    let tau0: Vec<Option<f64>> = rows.iter().map(|r| r.decided.receipt.tau0).collect();
    let tau1: Vec<Option<f64>> = rows.iter().map(|r| r.decided.receipt.tau1).collect();
    let probs: Vec<serde_json::Value> = rows.iter().map(|r| r.probs.clone()).collect();
    let class: Vec<String> = rows.iter().map(|r| r.decided.class.as_str().to_owned()).collect();
    let passed: Vec<bool> = rows.iter().map(|r| r.decided.passed).collect();
    let audit: Vec<bool> = rows.iter().map(|r| r.decided.audit).collect();
    let model_id: Vec<String> = rows.iter().map(|r| r.decided.receipt.model_id.clone()).collect();
    let model_version: Vec<String> = rows
        .iter()
        .map(|r| r.decided.receipt.model_version.clone())
        .collect();
    let cal_version: Vec<String> = rows
        .iter()
        .map(|r| r.decided.receipt.calibration_version.clone())
        .collect();
    let seed: Vec<i64> = rows.iter().map(|r| r.decided.receipt.audit_seed as i64).collect();
    let decided_at: Vec<chrono::DateTime<chrono::Utc>> =
        rows.iter().map(|r| r.decided.receipt.decided_at).collect();
    let words: Vec<Option<String>> = rows.iter().map(|r| r.decided.distress_word.clone()).collect();

    let inserted: Vec<Uuid> = sqlx::query_scalar!(
        r#"
        INSERT INTO decisions (message_id, run_id, s0, s1, probs, class, g, passed, alpha, tau0, tau1,
                               model_id, model_version, calibration_version, audit, audit_rate,
                               audit_seed, latency_ms, decided_at, distress_word)
        SELECT * FROM UNNEST($1::uuid[], $2::uuid[], $3::float8[], $4::float8[], $5::jsonb[], $6::text[],
                             $7::float8[], $8::bool[], $9::float8[], $10::float8[], $11::float8[],
                             $12::text[], $13::text[], $14::text[], $15::bool[], $16::float8[],
                             $17::bigint[], $18::float8[], $19::timestamptz[], $20::text[])
        ON CONFLICT (message_id) DO NOTHING
        RETURNING message_id
        "#,
        &ids,
        &run_col,
        &s0,
        &s1,
        &probs,
        &class,
        &g,
        &passed,
        &alpha,
        &tau0 as &[Option<f64>],
        &tau1 as &[Option<f64>],
        &model_id,
        &model_version,
        &cal_version,
        &audit,
        &audit_rate,
        &seed,
        &latency,
        &decided_at,
        &words as &[Option<String>],
    )
    .fetch_all(&mut *tx)
    .await?;
    let inserted: std::collections::HashSet<Uuid> = inserted.into_iter().collect();

    // Audit lane: an audited replay message brings its dataset label.
    let (mut al_runs, mut al_msgs, mut al_class, mut al_p0) = (vec![], vec![], vec![], vec![]);
    // The LLM reads likely requests for help, which lead the queue, what the gate nearly passed, and
    // what someone typed and waits for. Every other queue card goes straight to the map: a run has
    // few LLM calls, and news of the death toll would use them up before the first request.
    let (mut x_runs, mut x_msgs, mut x_purpose) = (vec![], vec![], vec![]);
    let (mut map_runs, mut map_msgs) = (vec![], vec![]);
    let mut events: HashMap<Uuid, Vec<SseEvent>> = HashMap::new();
    for r in rows.iter().filter(|r| inserted.contains(&r.decided.id)) {
        let m = &messages[r.msg_idx];
        if r.decided.audit
            && let (Some(label), Some(is_p0)) = (&m.label, m.is_p0)
        {
            al_runs.push(m.run_id);
            al_msgs.push(m.id);
            al_class.push(label.clone());
            al_p0.push(is_p0);
        }
        let typed = m.source == ingest::CONSOLE;
        let purpose = if r.decided.passed {
            (typed || r.decided.s1 >= LIKELY_URGENT).then_some("queue")
        } else {
            (typed || r.decided.g >= state.config.doubt_band).then_some("promotion")
        };
        if let Some(purpose) = purpose {
            x_runs.push(m.run_id);
            x_msgs.push(m.id);
            x_purpose.push(Some(purpose.to_owned()));
        } else if state.geo.is_some() && (r.decided.passed || r.decided.distress_word.is_some()) {
            map_runs.push(m.run_id);
            map_msgs.push(m.id);
        }
        metrics::counter!("siaga_decisions_total", "passed" => r.decided.passed.to_string()).increment(1);
        events
            .entry(m.run_id)
            .or_default()
            .push(SseEvent::MessageDecided(r.decided.clone()));
    }
    if !al_msgs.is_empty() {
        sqlx::query!(
            "INSERT INTO audit_labels (run_id, message_id, source, class, is_p0)
             SELECT r, m, 'dataset', c, p FROM UNNEST($1::uuid[], $2::uuid[], $3::text[], $4::bool[]) AS u(r, m, c, p)
             ON CONFLICT DO NOTHING",
            &al_runs,
            &al_msgs,
            &al_class,
            &al_p0
        )
        .execute(&mut *tx)
        .await?;
    }
    jobs::enqueue(&mut tx, JobKind::Extract, &x_runs, &x_msgs, &x_purpose).await?;
    let no_purpose = vec![None; map_msgs.len()];
    jobs::enqueue(&mut tx, JobKind::Cluster, &map_runs, &map_msgs, &no_purpose).await?;
    for (run_id, evs) in &events {
        hub::append(&mut tx, *run_id, evs).await?;
    }
    jobs::complete(&mut tx, &job_ids).await?;
    tx.commit().await?;
    // These are placed on the map next, or may be after their extraction: keep their embeddings.
    let next: std::collections::HashSet<Uuid> = x_msgs.into_iter().chain(map_msgs).collect();
    for r in rows.into_iter().filter(|r| next.contains(&r.decided.id)) {
        state.embeddings.put(r.decided.id, r.embedding);
    }
    for run_id in events.keys() {
        state.hub.notify(*run_id);
    }
    if !next.is_empty() {
        state.jobs_ready.notify_waiters();
    }
    let per_message = started.elapsed().as_secs_f64() / messages.len() as f64;
    metrics::histogram!("siaga_stage_seconds", "stage" => "gate").record(per_message);
    tracing::debug!(
        decided = inserted.len(),
        batch = batch.len(),
        elapsed_ms = started.elapsed().as_secs_f64() * 1e3,
        "gate batch"
    );
    Ok(())
}
