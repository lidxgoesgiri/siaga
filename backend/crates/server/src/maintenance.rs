//! Periodic work: the guarantee and LLM tickers, run expiry and idle stop, queue depth sampling.

use std::collections::HashMap;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use siaga_contract::{LlmState, RunStatus, SseEvent};
use uuid::Uuid;

use crate::error::AppError;
use crate::guardrail;
use crate::hub;
use crate::jobs;
use crate::run;
use crate::state::{IDLE_POLL, SharedState};
use crate::view;

/// What the guarantee panel is computed from: decisions, promotions, actions and labels. A change
/// in any of them changes the panel, also after the replay has decided its last message.
type Inputs = (i64, i64, i64, i64);

/// Sends `guarantee.updated` at most 4 times a second per run, when its inputs changed, and
/// `llm.state` when the extractor's state for a run changed. With no live run it rests until one
/// starts.
pub async fn tickers(state: SharedState) {
    let mut last_decided: HashMap<Uuid, Inputs> = HashMap::new();
    let mut last_llm: HashMap<Uuid, LlmState> = HashMap::new();
    let mut last_tightened: HashMap<Uuid, Instant> = HashMap::new();
    let mut interval = tokio::time::interval(Duration::from_millis(250));
    interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tokio::select! {
            _ = interval.tick() => {}
            () = state.shutdown.cancelled() => break,
        }
        // Taken before the look, so a run created during it still ends the rest.
        let started = state.run_started.notified();
        match guarantee_tick(&state, &mut last_decided, &mut last_llm, &mut last_tightened).await {
            Ok(live) => state.live.store(live, Ordering::Relaxed),
            Err(error) => tracing::warn!(%error, "guarantee tick failed"),
        }
        if !state.live.load(Ordering::Relaxed) {
            tokio::select! {
                () = started => {}
                () = tokio::time::sleep(IDLE_POLL) => {}
                () = state.shutdown.cancelled() => break,
            }
        }
    }
}

/// One look at every live run; tells whether there is one.
async fn guarantee_tick(
    state: &SharedState,
    last_decided: &mut HashMap<Uuid, Inputs>,
    last_llm: &mut HashMap<Uuid, LlmState>,
    last_tightened: &mut HashMap<Uuid, Instant>,
) -> Result<bool, AppError> {
    // Runs that are live, or stopped less than a minute ago (their last decisions still land).
    let runs = sqlx::query!(
        r#"SELECT r.id,
                  (SELECT count(*) FROM decisions d WHERE d.run_id = r.id) AS "decided!",
                  (SELECT count(*) FROM extractions e WHERE e.run_id = r.id AND e.promoted) AS "promoted!",
                  (SELECT count(*) FROM actions a WHERE a.run_id = r.id) AS "actions!",
                  (SELECT count(*) FROM audit_labels l WHERE l.run_id = r.id) AS "labels!"
             FROM runs r
            WHERE r.expires_at > now()
              AND (r.status <> 'stopped' OR r.stopped_at > now() - interval '1 minute')"#
    )
    .fetch_all(&state.pool)
    .await?;
    let live: Vec<Uuid> = runs.iter().map(|r| r.id).collect();
    last_decided.retain(|id, _| live.contains(id));
    last_llm.retain(|id, _| live.contains(id));
    last_tightened.retain(|id, _| live.contains(id));
    for r in runs {
        let inputs = (r.decided, r.promoted, r.actions, r.labels);
        // One run's trouble does not hold up the others.
        if last_decided.get(&r.id) != Some(&inputs)
            && let Err(error) = guarantee_for(state, r.id, inputs, last_decided, last_tightened).await
        {
            tracing::warn!(%error, run_id = %r.id, "guarantee tick failed for a run");
        }
        let llm = state.extractor.state(r.id);
        let changed = match last_llm.get(&r.id) {
            None => {
                last_llm.insert(r.id, llm);
                None
            }
            Some(prev) if *prev != llm => {
                last_llm.insert(r.id, llm.clone());
                Some(llm)
            }
            Some(_) => None,
        };
        if let Some(llm) = changed {
            let mut tx = state.pool.begin().await?;
            hub::append(&mut tx, r.id, &[SseEvent::LlmState(llm)]).await?;
            tx.commit().await?;
            state.hub.notify(r.id);
        }
    }
    Ok(!live.is_empty())
}

/// Computes the run's guarantee and appends it, with the run row locked from the read to the
/// append: an alpha change cannot land in between, so the log never shows a guarantee at an alpha
/// the run has already left. When it is in alarm, the guardrail answers in the same transaction.
async fn guarantee_for(
    state: &SharedState,
    run_id: Uuid,
    inputs: Inputs,
    last_decided: &mut HashMap<Uuid, Inputs>,
    last_tightened: &mut HashMap<Uuid, Instant>,
) -> Result<(), AppError> {
    let mut tx = state.pool.begin().await?;
    let run = run::load(&mut *tx, run_id, true).await?;
    let guarantee = view::guarantee(state, &mut tx, &run).await?;
    if guardrail::in_alarm(&guarantee).is_some() && run.auto_guardrail && run.status() != RunStatus::Stopped {
        let cooling = last_tightened
            .get(&run_id)
            .is_some_and(|at| at.elapsed() < guardrail::COOLDOWN);
        if cooling {
            // Not recorded as seen: the next tick looks again once the cooldown is over.
            tx.rollback().await?;
            return Ok(());
        }
        if let guardrail::Response::Tightened { queued, .. } =
            guardrail::respond_locked(state, &mut tx, &run, &guarantee).await?
        {
            tx.commit().await?;
            state.hub.notify(run_id);
            if queued {
                state.jobs_ready.notify_waiters();
            }
            // The change sent the guarantee at the new alpha; read it again next tick.
            last_tightened.insert(run_id, Instant::now());
            last_decided.remove(&run_id);
            return Ok(());
        }
    }
    hub::append(&mut tx, run_id, &[SseEvent::GuaranteeUpdated(guarantee)]).await?;
    tx.commit().await?;
    state.hub.notify(run_id);
    last_decided.insert(run_id, inputs);
    Ok(())
}

/// How long a run waits for a page that said it closes: a reload closes the page too, and opens the
/// run again.
pub const RELOAD: Duration = Duration::from_secs(20);

/// Deletes expired runs, stops runs that were left or paused for too long, and samples the job queue.
pub async fn housekeeping(state: SharedState) {
    let mut interval = tokio::time::interval(Duration::from_secs(1));
    interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let mut n: u64 = 0;
    loop {
        tokio::select! {
            _ = interval.tick() => {}
            () = state.shutdown.cancelled() => break,
        }
        // Replays and ingest go by the depth while a run is live; the metrics can wait.
        if (state.live.load(Ordering::Relaxed) || n.is_multiple_of(10))
            && let Err(error) = sample_depth(&state).await
        {
            tracing::warn!(%error, "cannot sample the job queue");
        }
        if n.is_multiple_of(if state.live.load(Ordering::Relaxed) {
            10
        } else {
            60
        }) && let Err(error) = stop_idle(&state).await
        {
            tracing::warn!(%error, "cannot stop idle runs");
        }
        if n.is_multiple_of(60) {
            if let Err(error) = expire(&state).await {
                tracing::warn!(%error, "run expiry failed");
            }
            if let Err(error) = drop_idle_clusterers(&state).await {
                tracing::warn!(%error, "cannot drop the clusterers of stopped runs");
            }
        }
        n += 1;
    }
}

/// Frees the clustering state of runs stopped more than two minutes ago (their last cluster jobs
/// are done by then) instead of keeping it until the run expires a day later.
pub async fn drop_idle_clusterers(state: &SharedState) -> sqlx::Result<usize> {
    let Some(geo) = &state.geo else {
        return Ok(0);
    };
    let held: Vec<Uuid> = {
        let c = geo.clusterers.lock().unwrap_or_else(|p| p.into_inner());
        c.keys().copied().collect()
    };
    if held.is_empty() {
        return Ok(0);
    }
    let idle = sqlx::query_scalar!(
        "SELECT id FROM runs
          WHERE id = ANY($1) AND status = 'stopped' AND stopped_at < now() - interval '2 minutes'",
        &held
    )
    .fetch_all(&state.pool)
    .await?;
    let mut c = geo.clusterers.lock().unwrap_or_else(|p| p.into_inner());
    for id in &idle {
        c.remove(id);
    }
    Ok(idle.len())
}

async fn sample_depth(state: &SharedState) -> sqlx::Result<()> {
    let mut gate_queued = 0;
    for kind in ["gate", "extract", "cluster", "draft"] {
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

/// Stops the runs that hold a slot for nobody: paused for too long, playing for too long (a 1x replay
/// would hold one for a day), or left by their viewers. A run that nobody ever streamed is not left:
/// a program may follow it over the API alone.
pub async fn stop_idle(state: &SharedState) -> sqlx::Result<()> {
    sqlx::query!(
        "UPDATE runs SET seen_at = now() WHERE id = ANY($1)",
        &state.hub.watched()
    )
    .execute(&state.pool)
    .await?;
    let stopped = sqlx::query_scalar!(
        "UPDATE runs SET status = 'stopped', stopped_at = now(), ticked_at = NULL
          WHERE (status = 'paused' AND paused_at < now() - make_interval(secs => $1))
             OR (status = 'playing' AND created_at < now() - make_interval(secs => $2))
             OR (status <> 'stopped' AND seen_at < now() - make_interval(secs => $3))
          RETURNING id",
        state.config.run_idle.as_secs_f64(),
        state.config.run_max_play.as_secs_f64(),
        state.config.run_left.map(|after| after.as_secs_f64()) as Option<f64>
    )
    .fetch_all(&state.pool)
    .await?;
    for run_id in stopped {
        let mut tx = state.pool.begin().await?;
        if let Ok(run) = run::load(&mut *tx, run_id, false).await {
            hub::append(&mut tx, run_id, &[SseEvent::RunState(run.run_state())]).await?;
            crate::replay::audit_as(&mut tx, run_id, "server", "idle_stop", serde_json::json!({})).await?;
        }
        tx.commit().await?;
        state.hub.notify(run_id);
    }
    Ok(())
}

/// Deletes runs past their expiry (cascading to all their rows) and old LLM answers.
pub async fn expire(state: &SharedState) -> sqlx::Result<()> {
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
