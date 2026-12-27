//! Replay: sends each playing run's corpus messages at their original pace, sped up. Only a silence
//! longer than [`MAX_SILENCE_S`] is cut short.
//!
//! Every tick advances the run's event time by the wall time since the last tick times its speed,
//! and stores the messages whose time has come together with the new position, in one
//! transaction. After a crash the replay continues from the stored position; the content hash
//! keeps a message from being stored twice. A tick plays at most [`MAX_TICK_GAP_S`] of wall time,
//! so a restart does not send everything the downtime would have played at once. While the gate
//! has more than [`BACKLOG_BATCHES`] batches queued, a tick plays nothing: a run faster than the
//! gate plays at the gate's pace.

use std::collections::HashMap;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use chrono::Utc;
use siaga_contract::{Origin, RunStatus, SseEvent};
use uuid::Uuid;

use crate::error::AppError;
use crate::hub;
use crate::ingest::{self, NewMessage};
use crate::run;
use crate::state::SharedState;

/// Most messages one tick stores for one run; the rest wait for the next tick.
const MAX_PER_TICK: usize = 1000;

/// Most wall time, in seconds, one tick plays for a run. A longer gap since its last tick (the
/// server was down or stalled) is not made up: the run goes on from where it stopped. Without
/// this, a 120x run back after 3 minutes down would store 6 hours of posts at once.
pub const MAX_TICK_GAP_S: f64 = 2.0;

/// Longest silence, in seconds of event time, that a replay plays. The datasets have holes of up to
/// two days in which nothing was collected: at 300x one of 20 hours would stand still for four
/// minutes. After this time the run goes on with the next message.
pub const MAX_SILENCE_S: f64 = 1800.0;

/// Gate batches that may be queued before replays wait. Above that a run sends faster than the
/// gate decides: decisions would arrive ever later and the backlog would grow without bound.
pub const BACKLOG_BATCHES: i64 = 2;

/// Runs the replay driver until shutdown.
pub async fn run(state: SharedState) {
    let mut last_state_event: HashMap<Uuid, Instant> = HashMap::new();
    let mut interval = tokio::time::interval(state.config.replay_tick);
    interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tokio::select! {
            _ = interval.tick() => {}
            () = state.shutdown.cancelled() => break,
        }
        // With no live run, none is playing.
        if !state.live.load(Ordering::Relaxed) {
            continue;
        }
        if let Err(error) = tick(&state, &mut last_state_event).await {
            tracing::warn!(%error, "replay tick failed");
        }
    }
    tracing::info!("replay driver stopped");
}

/// One tick over every playing run.
pub async fn tick(
    state: &SharedState,
    last_state_event: &mut HashMap<Uuid, Instant>,
) -> Result<(), AppError> {
    // A run of own messages has no posts, so nothing to play and no end.
    let playing: Vec<Uuid> = sqlx::query_scalar!(
        "SELECT id FROM runs WHERE status = 'playing' AND duration_s > 0 AND expires_at > now()
          ORDER BY created_at"
    )
    .fetch_all(&state.pool)
    .await?;
    last_state_event.retain(|id, _| playing.contains(id));
    for run_id in playing {
        if let Err(error) = advance(state, run_id, last_state_event).await {
            tracing::warn!(%error, %run_id, "replay of run failed");
        }
    }
    Ok(())
}

async fn advance(
    state: &SharedState,
    run_id: Uuid,
    last_state_event: &mut HashMap<Uuid, Instant>,
) -> Result<(), AppError> {
    let mut tx = state.pool.begin().await?;
    // SKIP LOCKED: another instance (or an API request) holding the run just skips this tick.
    let locked = sqlx::query!(
        r#"SELECT ticked_at FROM runs WHERE id = $1 AND status = 'playing' FOR UPDATE SKIP LOCKED"#,
        run_id
    )
    .fetch_optional(&mut *tx)
    .await?;
    let Some(locked) = locked else { return Ok(()) };
    let run = run::load(&mut *tx, run_id, false).await?;
    let entry = run::entry(state, &run)?.clone();
    let now = Utc::now();
    let elapsed = locked.ticked_at.map_or(0.0, |t| {
        ((now - t).num_microseconds().unwrap_or(0).max(0) as f64 / 1e6).min(MAX_TICK_GAP_S)
    });
    // The gate is behind: this tick plays nothing, and the wait is not made up later.
    let held = state.queue_depth.load(Ordering::Relaxed) > BACKLOG_BATCHES * state.config.gate_batch;
    if held {
        metrics::counter!("siaga_replay_held_ticks_total").increment(1);
    }
    let elapsed = if held { 0.0 } else { elapsed };
    let corpus = &entry.corpus;
    let total = corpus.messages.len();
    let mut pos = usize::try_from(run.replay_pos).unwrap_or(0).min(total);
    let mut event_t = (run.event_t + elapsed * run.speed).min(entry.duration_s.max(run.event_t));
    if let Some(next) = corpus.messages.get(pos) {
        let last = pos.checked_sub(1).map_or(0.0, |p| corpus.messages[p].t);
        if event_t - last > MAX_SILENCE_S {
            event_t = event_t.max(next.t);
        }
    }
    let mut batch = Vec::new();
    while pos < total && corpus.messages[pos].t <= event_t && batch.len() < MAX_PER_TICK {
        let m = &corpus.messages[pos];
        let sent_at = corpus.start_at + chrono::Duration::microseconds((m.t * 1e6).round() as i64);
        batch.push(NewMessage {
            id: Uuid::now_v7(),
            run_id,
            source: "humaid".to_owned(),
            external_id: Some(m.id.clone()),
            text: m.text.clone(),
            sent_at,
            t: m.t,
            origin: Origin::Replay,
            label: Some(m.label),
        });
        pos += 1;
    }
    if batch.len() == MAX_PER_TICK && pos < total {
        // Cut short: keep the clock at the last message sent so none is skipped.
        event_t = corpus.messages[pos - 1].t;
    }
    if !batch.is_empty() {
        ingest::store(&mut tx, &state.dedup_key, &batch).await?;
    }
    let finished = pos >= total;
    let event_t = if finished {
        entry.duration_s.max(event_t)
    } else {
        event_t
    };
    let mut events = Vec::new();
    if finished {
        sqlx::query!(
            "UPDATE runs SET replay_pos = $2, event_t = $3, ticked_at = NULL, status = 'stopped',
                    stopped_at = now() WHERE id = $1",
            run_id,
            pos as i32,
            event_t
        )
        .execute(&mut *tx)
        .await?;
        events.push(SseEvent::RunState(siaga_contract::RunState {
            status: RunStatus::Stopped,
            progress: 1.0,
            ..run.run_state()
        }));
        audit_as(
            &mut tx,
            run_id,
            "server",
            "replay_finished",
            serde_json::json!({ "messages": total }),
        )
        .await?;
    } else {
        sqlx::query!(
            "UPDATE runs SET replay_pos = $2, event_t = $3, ticked_at = $4 WHERE id = $1",
            run_id,
            pos as i32,
            event_t,
            now
        )
        .execute(&mut *tx)
        .await?;
        let due = last_state_event
            .get(&run_id)
            .is_none_or(|t| t.elapsed() >= Duration::from_secs(1));
        if due && elapsed > 0.0 {
            events.push(SseEvent::RunState(siaga_contract::RunState {
                status: RunStatus::Playing,
                progress: pos as f64 / total as f64,
                ..run.run_state()
            }));
            last_state_event.insert(run_id, Instant::now());
        }
    }
    hub::append(&mut tx, run_id, &events).await?;
    tx.commit().await?;
    if !events.is_empty() {
        state.hub.notify(run_id);
    }
    if !batch.is_empty() {
        state.jobs_ready.notify_waiters();
    }
    Ok(())
}

/// Appends to the audit log, under the name of whoever sent the request (`operator` without a sign-in).
/// The entry takes the run row, so it comes after every other lock, right before `hub::append`.
pub async fn audit(
    conn: &mut sqlx::PgConnection,
    run_id: Uuid,
    kind: &str,
    payload: serde_json::Value,
) -> sqlx::Result<()> {
    let person = crate::person::current();
    audit_as(
        conn,
        run_id,
        person.as_deref().unwrap_or("operator"),
        kind,
        payload,
    )
    .await
}

/// [`audit`] with another actor, such as `guardrail`, `agents` or `server`.
pub async fn audit_as(
    conn: &mut sqlx::PgConnection,
    run_id: Uuid,
    actor: &str,
    kind: &str,
    payload: serde_json::Value,
) -> sqlx::Result<()> {
    sqlx::query!(
        "INSERT INTO audit_log (run_id, actor, kind, payload) VALUES ($1, $2, $3, $4)",
        run_id,
        actor,
        kind,
        payload
    )
    .execute(conn)
    .await?;
    Ok(())
}
