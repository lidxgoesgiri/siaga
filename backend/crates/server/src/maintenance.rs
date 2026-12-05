//! Periodic work: the guarantee and LLM tickers, run expiry and idle stop, queue depth sampling.

use std::collections::HashMap;
use std::sync::atomic::Ordering;
use std::time::Duration;

use siaga_contract::{LlmState, SseEvent};
use uuid::Uuid;

use crate::error::AppError;
use crate::hub;
use crate::jobs;
use crate::run;
use crate::state::SharedState;
use crate::view;

/// Sends `guarantee.updated` at most 4 times a second per run, when decisions changed, and
/// `llm.state` when the extractor's state for a run changed.
pub async fn tickers(state: SharedState) {
    let mut last_decided: HashMap<Uuid, i64> = HashMap::new();
    let mut last_llm: HashMap<Uuid, LlmState> = HashMap::new();
    let mut interval = tokio::time::interval(Duration::from_millis(250));
    interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tokio::select! {
            _ = interval.tick() => {}
            () = state.shutdown.cancelled() => break,
        }
        if let Err(error) = guarantee_tick(&state, &mut last_decided, &mut last_llm).await {
            tracing::warn!(%error, "guarantee tick failed");
        }
    }
}

async fn guarantee_tick(
    state: &SharedState,
    last_decided: &mut HashMap<Uuid, i64>,
    last_llm: &mut HashMap<Uuid, LlmState>,
) -> Result<(), AppError> {
    // Runs that are live, or stopped less than a minute ago (their last decisions still land).
    let runs = sqlx::query!(
        r#"SELECT r.id, (SELECT count(*) FROM decisions d WHERE d.run_id = r.id) AS "decided!"
             FROM runs r
            WHERE r.expires_at > now()
              AND (r.status <> 'stopped' OR r.stopped_at > now() - interval '1 minute')"#
    )
    .fetch_all(&state.pool)
    .await?;
    let live: Vec<Uuid> = runs.iter().map(|r| r.id).collect();
    last_decided.retain(|id, _| live.contains(id));
    last_llm.retain(|id, _| live.contains(id));
    for r in runs {
        let mut events = Vec::new();
        if last_decided.get(&r.id) != Some(&r.decided) {
            let mut conn = state.pool.acquire().await?;
            let run = run::load(&mut *conn, r.id, false).await?;
            events.push(SseEvent::GuaranteeUpdated(
                view::guarantee(state, &mut conn, &run).await?,
            ));
            last_decided.insert(r.id, r.decided);
        }
        let llm = state.extractor.state(r.id);
        match last_llm.get(&r.id) {
            None => {
                last_llm.insert(r.id, llm);
            }
            Some(prev) if *prev != llm => {
                events.push(SseEvent::LlmState(llm.clone()));
                last_llm.insert(r.id, llm);
            }
            Some(_) => {}
        }
        if !events.is_empty() {
            let mut tx = state.pool.begin().await?;
            hub::append(&mut tx, r.id, &events).await?;
            tx.commit().await?;
            state.hub.notify(r.id);
        }
    }
    Ok(())
}

/// Deletes expired runs, stops runs paused for too long, and samples the job queue.
pub async fn housekeeping(state: SharedState) {
    let mut interval = tokio::time::interval(Duration::from_secs(1));
    interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let mut n: u64 = 0;
    loop {
        tokio::select! {
            _ = interval.tick() => {}
            () = state.shutdown.cancelled() => break,
        }
        if let Err(error) = sample_depth(&state).await {
            tracing::warn!(%error, "cannot sample the job queue");
        }
        if n.is_multiple_of(60) {
            if let Err(error) = expire(&state).await {
                tracing::warn!(%error, "run expiry failed");
            }
            state.hub.prune();
        }
        n += 1;
    }
}

async fn sample_depth(state: &SharedState) -> sqlx::Result<()> {
    let mut gate_queued = 0;
    for kind in ["gate", "extract", "cluster"] {
        for status in ["queued", "running", "failed"] {
            metrics::gauge!("siaga_jobs", "kind" => kind, "status" => status).set(0.0);
        }
    }
    for (kind, status, count) in jobs::depth(&state.pool).await? {
        if kind == "gate" && status == "queued" {
            gate_queued = count;
        }
        metrics::gauge!("siaga_jobs", "kind" => kind, "status" => status).set(count as f64);
    }
    state.queue_depth.store(gate_queued, Ordering::Relaxed);
    metrics::gauge!("siaga_sse_streams").set(state.hub.streams() as f64);
    Ok(())
}

/// Deletes runs past their expiry (cascading to all their rows) and old LLM answers, and stops
/// idle paused runs.
pub async fn expire(state: &SharedState) -> sqlx::Result<()> {
    let idle_s = state.config.run_idle.as_secs_f64();
    let max_play_s = state.config.run_max_play.as_secs_f64();
    // Paused too long, or playing too long (a 1x replay would otherwise hold a slot for a day).
    let stopped = sqlx::query_scalar!(
        "UPDATE runs SET status = 'stopped', stopped_at = now(), ticked_at = NULL
          WHERE (status = 'paused' AND paused_at < now() - make_interval(secs => $1))
             OR (status = 'playing' AND created_at < now() - make_interval(secs => $2))
          RETURNING id",
        idle_s,
        max_play_s
    )
    .fetch_all(&state.pool)
    .await?;
    for run_id in stopped {
        let mut tx = state.pool.begin().await?;
        if let Ok(run) = run::load(&mut *tx, run_id, false).await {
            hub::append(&mut tx, run_id, &[SseEvent::RunState(run.run_state())]).await?;
            crate::replay::audit(&mut tx, run_id, "idle_stop", serde_json::json!({})).await?;
        }
        tx.commit().await?;
        state.hub.notify(run_id);
    }
    // LLM answers are kept for 30 days: through a demo's judging, not for ever.
    sqlx::query("DELETE FROM llm_answers WHERE created_at < now() - interval '30 days'")
        .execute(&state.pool)
        .await?;
    let deleted = sqlx::query_scalar!("DELETE FROM runs WHERE expires_at <= now() RETURNING id")
        .fetch_all(&state.pool)
        .await?;
    if !deleted.is_empty() {
        tracing::info!(runs = deleted.len(), "expired runs deleted");
        if let Some(geo) = &state.geo {
            let mut c = geo.clusterers.lock().unwrap_or_else(|p| p.into_inner());
            for id in &deleted {
                c.remove(id);
            }
        }
        for id in &deleted {
            state.extractor.forget_run(*id);
            state.hub.notify(*id);
        }
    }
    Ok(())
}
