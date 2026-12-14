//! Moving a run's line to another alpha.
//!
//! One transaction changes the alpha, queues the extraction of every card that moved up, re-draws
//! the queue from the stored scores, recounts the incidents and appends all of it to the run's
//! log. The caller holds the run row locked from the start, and every append takes that lock
//! first, so the snapshot holds exactly the decisions logged before it and no client ever sees a
//! queue at one alpha next to a guarantee at another.

use siaga_contract::{Alpha, SseEvent};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::error::AppResult;
use crate::extract_worker::{refresh_open_urgent, stored_incident};
use crate::hub;
use crate::jobs::{self, JobKind};
use crate::replay::audit_as;
use crate::run::{self, RunRow};
use crate::state::AppState;
use crate::view;

/// Who moved the line, as the audit log records it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Actor {
    /// Someone at the console (`PUT /v1/runs/{id}/alpha`).
    Operator,
    /// The shift-response guardrail, after an alarm (`guardrail`).
    Guardrail,
}

impl Actor {
    pub fn as_str(self) -> &'static str {
        match self {
            Actor::Operator => "operator",
            Actor::Guardrail => "guardrail",
        }
    }
}

/// What [`change`] did.
#[derive(Debug, Clone)]
pub struct Changed {
    /// The run after the change.
    pub run: RunRow,
    /// Extraction or clustering jobs were queued for cards that moved up; the caller wakes the
    /// workers.
    pub queued: bool,
}

/// Moves `run` to `to` inside `tx`. The caller loaded `run` with its row locked
/// (`run::load(.., true)`) in the same transaction, commits it, and then notifies the run's
/// streams. `details` are merged into the audit entry.
pub async fn change(
    state: &AppState,
    tx: &mut PgConnection,
    run: &RunRow,
    to: Alpha,
    actor: Actor,
    details: serde_json::Value,
) -> AppResult<Changed> {
    let entry = run::entry(state, run)?;
    sqlx::query!("UPDATE runs SET alpha = $2 WHERE id = $1", run.id, to.value())
        .execute(&mut *tx)
        .await?;
    let thresholds = run::thresholds(entry.gate.as_ref(), to);
    let mut payload = serde_json::json!({
        "from": run.alpha().value(), "to": to.value(),
        "tau0": thresholds.tau0, "tau1": thresholds.tau1,
        "calibration_version": entry.gate.calibration_version(),
    });
    if let (Some(fields), serde_json::Value::Object(extra)) = (payload.as_object_mut(), details) {
        fields.extend(extra);
    }
    audit_as(&mut *tx, run.id, actor.as_str(), "alpha", payload).await?;

    // A card that moved up gets its extraction now, and its place on the map after that. A card
    // already extracted, or waiting for it, is left alone.
    let moved_up: Vec<Uuid> = sqlx::query_scalar!(
        r#"SELECT d.message_id FROM decisions d
            WHERE d.run_id = $1
              AND ($4 OR coalesce(d.s0 >= $2, false) OR coalesce(d.s1 >= $3, false))
              AND NOT EXISTS (SELECT 1 FROM extractions e WHERE e.message_id = d.message_id)
            ORDER BY d.decided_at, d.message_id"#,
        run.id,
        thresholds.tau0,
        thresholds.tau1,
        thresholds.tau0.is_none() && thresholds.tau1.is_none()
    )
    .fetch_all(&mut *tx)
    .await?;
    let queued = if moved_up.is_empty() {
        false
    } else {
        let runs = vec![run.id; moved_up.len()];
        let purposes = vec![Some("queue".to_owned()); moved_up.len()];
        let added = jobs::enqueue(&mut *tx, JobKind::Extract, &runs, &moved_up, &purposes).await?;
        // A doubt-band message still waiting for its promotion check is a queue card now: it gets
        // a card's extraction, and its place on the map after that.
        sqlx::query!(
            "UPDATE jobs SET purpose = 'queue'
              WHERE kind = 'extract' AND status = 'queued' AND purpose = 'promotion'
                AND message_id = ANY($1)",
            &moved_up
        )
        .execute(&mut *tx)
        .await?;
        added > 0
    };
    // A doubt-band card the LLM checked and did not promote has its extraction already, but was
    // never placed on the map: it is a queue card now.
    let placed = if state.geo.is_some() {
        let to_place: Vec<Uuid> = sqlx::query_scalar!(
            r#"SELECT d.message_id FROM decisions d
                 JOIN extractions e ON e.message_id = d.message_id
                WHERE d.run_id = $1 AND NOT d.passed AND NOT e.promoted
                  AND ($4 OR coalesce(d.s0 >= $2, false) OR coalesce(d.s1 >= $3, false))
                  AND NOT EXISTS (SELECT 1 FROM incident_messages im WHERE im.message_id = d.message_id)
                  AND NOT EXISTS (SELECT 1 FROM places p WHERE p.message_id = d.message_id)
                ORDER BY d.decided_at, d.message_id"#,
            run.id,
            thresholds.tau0,
            thresholds.tau1,
            thresholds.tau0.is_none() && thresholds.tau1.is_none()
        )
        .fetch_all(&mut *tx)
        .await?;
        let runs = vec![run.id; to_place.len()];
        jobs::enqueue(
            &mut *tx,
            JobKind::Cluster,
            &runs,
            &to_place,
            &vec![None; to_place.len()],
        )
        .await?
            > 0
    } else {
        false
    };
    let queued = queued || placed;

    let updated = run::load(&mut *tx, run.id, false).await?;
    let snapshot = view::snapshot(state, &mut *tx, &updated).await?;
    let snapshot_seq = hub::append(&mut *tx, run.id, &[SseEvent::QueueSnapshot(snapshot)]).await?;
    let mut events = vec![SseEvent::GuaranteeUpdated(
        view::guarantee(state, &mut *tx, &updated).await?,
    )];
    // An incident whose urgent cards fell below the line is no longer urgent, and the other way.
    for incident_id in refresh_open_urgent(&mut *tx, run.id, None, &thresholds).await? {
        if let Some(incident) = stored_incident(&mut *tx, run.id, incident_id).await? {
            events.push(SseEvent::IncidentUpserted(incident));
        }
    }
    hub::append(&mut *tx, run.id, &events).await?;
    // A snapshot replaces the client's whole queue, so only the newest one is needed: a client
    // resuming before an older one still ends on the newest. Without this, toggling alpha would
    // add a full copy of the queue to the log every time.
    sqlx::query("DELETE FROM run_events WHERE run_id = $1 AND kind = 'queue.snapshot' AND seq < $2")
        .bind(run.id)
        .bind(snapshot_seq)
        .execute(&mut *tx)
        .await?;
    metrics::counter!("siaga_alpha_changes_total", "actor" => actor.as_str()).increment(1);
    Ok(Changed { run: updated, queued })
}
