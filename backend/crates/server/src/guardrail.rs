//! The shift-response guardrail: the server's own response when the incoming messages stop
//! resembling the calibration data.
//!
//! The guarantee monitor recomputes each run's running miss rates as labels arrive. When an
//! active guarantee is in alarm (its anytime-valid lower bound is above alpha: evidence, not
//! noise), the guardrail moves the run to the next certified alpha below, in one transaction with
//! the audit entry that records the evidence and the `guardrail.tightened` event that tells the
//! console why. It only ever lowers alpha, so it can only move messages into the queue; it never
//! touches a receipt, and it stops at the lowest certified alpha. An operator can turn it off per
//! run (`PUT /v1/runs/{id}/guardrail`).

use std::time::Duration;

use siaga_contract::{
    Alpha, GuaranteeState, GuaranteeUpdated, GuardrailTightened, LabelSource, RunStatus, SseEvent,
};
use uuid::Uuid;

use sqlx::PgConnection;

use crate::alpha::{self, Actor};
use crate::error::AppResult;
use crate::hub;
use crate::run::{self, RunRow};
use crate::state::AppState;

/// Least time between two tightenings of one run, so each step is visible on its own and the
/// evidence at the new alpha is read before the next.
pub const COOLDOWN: Duration = Duration::from_secs(5);

/// The next certified alpha below `current`, from `(alpha, selectable)` options.
pub fn tighter(options: impl IntoIterator<Item = (Alpha, bool)>, current: Alpha) -> Option<Alpha> {
    options
        .into_iter()
        .filter(|(alpha, selectable)| *selectable && alpha.value() < current.value())
        .map(|(alpha, _)| alpha)
        .max_by(|a, b| a.value().total_cmp(&b.value()))
}

/// The guarantee that calls for a response: active and in alarm on dataset labels, the strongest
/// evidence first. Never on dispatcher labels alone, which are no random sample.
pub fn in_alarm(guarantee: &GuaranteeUpdated) -> Option<&GuaranteeState> {
    guarantee
        .guarantees
        .iter()
        .filter(|g| g.active && g.alarm && g.label_source == LabelSource::Dataset)
        .max_by(|a, b| {
            let excess = |g: &GuaranteeState| g.fnr_lcb.unwrap_or(0.0) - g.alpha.value();
            excess(a).total_cmp(&excess(b))
        })
}

/// What [`respond`] did.
#[derive(Debug, Clone, PartialEq)]
pub enum Response {
    /// The run moved to a lower alpha; `queued` when extraction jobs were queued for the cards that
    /// moved up (the caller wakes the workers after the commit).
    Tightened { event: GuardrailTightened, queued: bool },
    /// Nothing to do: no alarm, the guardrail is off, the run is stopped, alpha changed meanwhile,
    /// or there is no certified alpha below.
    Held,
}

/// Lowers `run_id`'s alpha one step when `seen`, a guarantee read earlier, is in alarm. Takes the
/// run's row lock and rechecks everything under it, so an operator's change in between wins.
pub async fn respond(state: &AppState, run_id: Uuid, seen: &GuaranteeUpdated) -> AppResult<Response> {
    if in_alarm(seen).is_none() {
        return Ok(Response::Held);
    }
    let mut tx = state.pool.begin().await?;
    let run = run::load(&mut *tx, run_id, true).await?;
    if run.alpha() != seen.alpha {
        tx.rollback().await?;
        return Ok(Response::Held);
    }
    let response = respond_locked(state, &mut tx, &run, seen).await?;
    match &response {
        Response::Tightened { queued, .. } => {
            tx.commit().await?;
            state.hub.notify(run_id);
            if *queued {
                state.jobs_ready.notify_waiters();
            }
        }
        Response::Held => tx.rollback().await?,
    }
    Ok(response)
}

/// [`respond`] inside the caller's transaction: the caller holds `run`'s row locked and computed
/// `seen` at the run's alpha in the same transaction, then commits and notifies.
pub async fn respond_locked(
    state: &AppState,
    tx: &mut PgConnection,
    run: &RunRow,
    seen: &GuaranteeUpdated,
) -> AppResult<Response> {
    let Some(alarm) = in_alarm(seen) else {
        return Ok(Response::Held);
    };
    let entry = run::entry(state, run)?;
    let options = entry.gate.alpha_options();
    // Only to an alpha where both guarantees are certified: with a threshold missing there, a
    // message the other threshold let through could fall below the line.
    let to = tighter(
        options
            .iter()
            .map(|o| (o.alpha, o.entries.iter().all(|e| e.certifiable))),
        run.alpha(),
    );
    let to = match to {
        Some(to) if run.auto_guardrail && run.status() != RunStatus::Stopped && run.alpha() == seen.alpha => {
            to
        }
        _ => return Ok(Response::Held),
    };
    let fnr_lcb = alarm.fnr_lcb.unwrap_or(0.0);
    let event = GuardrailTightened {
        score: alarm.score,
        from: run.alpha(),
        to,
        running_n: alarm.running_n,
        running_missed: alarm.running_missed,
        fnr_lcb,
        at: chrono::Utc::now(),
    };
    // The reason first, then the queue, the guarantee and the incidents at the new alpha.
    hub::append(&mut *tx, run.id, &[SseEvent::GuardrailTightened(event.clone())]).await?;
    let changed = alpha::change(
        state,
        &mut *tx,
        run,
        to,
        Actor::Guardrail,
        serde_json::json!({
            "reason": "alarm",
            "score": alarm.score,
            "running_n": alarm.running_n,
            "running_missed": alarm.running_missed,
            "fnr_running": alarm.fnr_running,
            "fnr_lcb": fnr_lcb,
            "delta": alarm.delta,
        }),
    )
    .await?;
    metrics::counter!("siaga_guardrail_tightenings_total").increment(1);
    tracing::info!(
        run_id = %run.id,
        from = event.from.value(),
        to = event.to.value(),
        running_n = event.running_n,
        running_missed = event.running_missed,
        fnr_lcb,
        "guardrail lowered alpha"
    );
    Ok(Response::Tightened {
        event,
        queued: changed.queued,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tighter_is_the_next_selectable_alpha_below() {
        let all = [(Alpha::Two, true), (Alpha::Five, true), (Alpha::Ten, true)];
        assert_eq!(tighter(all, Alpha::Ten), Some(Alpha::Five));
        assert_eq!(tighter(all, Alpha::Five), Some(Alpha::Two));
        assert_eq!(tighter(all, Alpha::Two), None);
        let no_two = [(Alpha::Two, false), (Alpha::Five, true), (Alpha::Ten, true)];
        assert_eq!(tighter(no_two, Alpha::Five), None);
        assert_eq!(tighter(no_two, Alpha::Ten), Some(Alpha::Five));
    }
}
