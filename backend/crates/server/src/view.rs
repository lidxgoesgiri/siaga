//! Read models: cards, the queue snapshot, the guarantee panel, the summary search, incidents.
//!
//! The line is always drawn at the run's current alpha from the stored scores, so an alpha change
//! re-gates every message without touching a decision. A card is in the queue when it passes at
//! the current alpha, was promoted by the LLM, holds a word of distress, or was already acted on
//! (actioned cards stay).

use std::collections::HashMap;

use siaga_contract::{
    ActionApplied, ActionKind, Card, ClassCounts, ClassProbabilities, DemoRole, Draft, Extraction,
    ExtractionStatus, GuaranteeState, GuaranteeUpdated, HumaidClass, Incident, IncidentPriority, LabelSource,
    MessageDetail, Need, Origin, QueueSnapshot, QueueSummary, Reading, Receipt, ScoreName, SummaryPage,
    Timestamp, Urgency,
};
use siaga_core::{Gate, LIKELY_URGENT, Scores, Thresholds};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

use crate::error::{AppError, AppResult};
use crate::run::{self, RunRow};
use crate::state::AppState;
use siaga_core::stats::MissMonitor;

/// How urgent a card is: the model's probability (s0), and at least [`LIKELY_URGENT`] for a card that
/// the LLM promoted or called highly urgent, and for a message with a word of distress that somebody
/// sent to the desk. In a replayed post such a word is mostly news or a prayer. Nothing moves a card
/// down.
///
/// Not g: g takes the larger of two ratios, and the requests threshold lies so low that a post the
/// model finds 10% urgent can stand above one it finds 90% urgent.
pub(crate) fn priority(card: &Card) -> f64 {
    let urgency = card.extraction.as_ref().and_then(|e| e.urgency);
    let cry = card.origin != Origin::Replay && card.distress_word.is_some();
    if card.promoted || urgency == Some(Urgency::High) || cry {
        card.s0.max(LIKELY_URGENT)
    } else {
        card.s0
    }
}

/// Likely requests for help (s1) first, then most urgent first, then oldest first. By s0 alone the
/// first cards of a flood are news of its death toll: the model is surest of those. The console
/// orders cards the same way (`frontend/src/console/data/store.ts`, `compareCards`).
fn compare_cards(a: &Card, b: &Card) -> std::cmp::Ordering {
    let asks = |card: &Card| card.s1 >= LIKELY_URGENT;
    asks(b)
        .cmp(&asks(a))
        .then(priority(b).total_cmp(&priority(a)))
        .then(a.received_at.cmp(&b.received_at))
}

pub fn parse_class(s: &str) -> Option<HumaidClass> {
    HumaidClass::ALL.into_iter().find(|c| c.as_str() == s)
}

pub fn parse_origin(s: &str) -> Origin {
    match s {
        "replay" => Origin::Replay,
        "cache" => Origin::Cache,
        "fallback" => Origin::Fallback,
        _ => Origin::Live,
    }
}

fn parse_extraction_status(s: &str) -> ExtractionStatus {
    match s {
        "ok" => ExtractionStatus::Ok,
        "quota" => ExtractionStatus::Quota,
        "breaker" => ExtractionStatus::Breaker,
        _ => ExtractionStatus::Failed,
    }
}

fn parse_urgency(s: &str) -> Option<Urgency> {
    match s {
        "high" => Some(Urgency::High),
        "medium" => Some(Urgency::Medium),
        "low" => Some(Urgency::Low),
        _ => None,
    }
}

pub fn parse_action(s: &str) -> ActionKind {
    match s {
        "assign" => ActionKind::Assign,
        "wrong_class" => ActionKind::WrongClass,
        "take" => ActionKind::Take,
        "finish" => ActionKind::Finish,
        _ => ActionKind::Acknowledge,
    }
}

pub fn parse_role(s: &str) -> Option<DemoRole> {
    match s {
        "sar" => Some(DemoRole::Sar),
        "medical" => Some(DemoRole::Medical),
        "logistics" => Some(DemoRole::Logistics),
        _ => None,
    }
}

/// One row of the card query.
#[derive(Debug, Clone)]
pub struct CardRow {
    pub id: Uuid,
    pub text_masked: String,
    pub t: f64,
    pub received_at: Timestamp,
    pub origin: String,
    pub s0: f64,
    pub s1: f64,
    pub class: String,
    pub audit: bool,
    pub distress_word: Option<String>,
    pub e_status: Option<String>,
    pub e_needs: Option<serde_json::Value>,
    pub e_location: Option<String>,
    pub e_people: Option<i32>,
    pub e_urgency: Option<String>,
    pub e_contact: Option<bool>,
    pub e_summary: Option<String>,
    pub e_origin: Option<String>,
    pub e_model: Option<String>,
    pub promoted: bool,
    pub incident_id: Option<Uuid>,
    pub a_id: Option<Uuid>,
    pub a_action: Option<String>,
    pub a_role: Option<String>,
    pub a_class: Option<String>,
    pub a_at: Option<Timestamp>,
    pub a_person: Option<String>,
}

impl CardRow {
    fn extraction(&self) -> Option<Extraction> {
        let status = self.e_status.as_deref()?;
        Some(Extraction {
            status: parse_extraction_status(status),
            needs: self
                .e_needs
                .clone()
                .and_then(|v| serde_json::from_value::<Vec<Need>>(v).ok())
                .unwrap_or_default(),
            location: self.e_location.clone(),
            people: self.e_people.and_then(|p| u64::try_from(p).ok()),
            urgency: self.e_urgency.as_deref().and_then(parse_urgency),
            contact: self.e_contact,
            summary: self.e_summary.clone(),
            origin: parse_origin(self.e_origin.as_deref().unwrap_or("live")),
            model: self.e_model.clone(),
        })
    }

    fn action(&self) -> Option<ActionApplied> {
        Some(ActionApplied {
            id: self.a_id?,
            message_id: self.id,
            action: parse_action(self.a_action.as_deref()?),
            role: self.a_role.as_deref().and_then(parse_role),
            class: self.a_class.as_deref().and_then(parse_class),
            at: self.a_at?,
            by: self.a_person.clone(),
        })
    }

    /// The card at `thresholds`, and whether it is in the queue.
    pub fn card(&self, gate: &dyn Gate, thresholds: &Thresholds) -> (Card, bool) {
        let scores = Scores {
            probs: ClassProbabilities::default(),
            s0: self.s0,
            s1: self.s1,
        };
        let decision = gate.decide(&scores, thresholds);
        let action = self.action();
        let in_queue = decision.passed || self.promoted || self.distress_word.is_some() || action.is_some();
        let card = Card {
            id: self.id,
            text: self.text_masked.clone(),
            t: self.t,
            received_at: self.received_at,
            s0: self.s0,
            s1: self.s1,
            g: decision.g.max(0.0),
            passed: decision.passed,
            promoted: self.promoted,
            class: parse_class(&self.class).unwrap_or(HumaidClass::NotHumanitarian),
            origin: parse_origin(&self.origin),
            audit: self.audit,
            extraction: self.extraction(),
            incident_id: self.incident_id,
            action,
            distress_word: self.distress_word.clone(),
        };
        (card, in_queue)
    }
}

/// Card rows of a run, optionally only the given messages.
pub async fn card_rows<'e>(
    exec: impl sqlx::PgExecutor<'e>,
    run_id: Uuid,
    only: Option<&[Uuid]>,
) -> sqlx::Result<Vec<CardRow>> {
    sqlx::query_as!(
        CardRow,
        r#"
        SELECT m.id, m.text_masked, m.t, m.received_at, m.origin, d.s0, d.s1, d.class, d.audit,
               d.distress_word,
               e.status AS "e_status?", e.needs AS "e_needs?", e.location AS "e_location?",
               e.people AS "e_people?", e.urgency AS "e_urgency?", e.contact AS "e_contact?",
               e.summary AS "e_summary?", e.origin AS "e_origin?", e.model AS "e_model?",
               coalesce(e.promoted, false) AS "promoted!",
               im.incident_id AS "incident_id?",
               a.id AS "a_id?", a.action AS "a_action?", a.role AS "a_role?", a.class AS "a_class?",
               a.at AS "a_at?", a.person AS "a_person?"
          FROM decisions d
          JOIN messages m ON m.id = d.message_id
          LEFT JOIN extractions e ON e.message_id = d.message_id
          LEFT JOIN incident_messages im ON im.message_id = d.message_id
          LEFT JOIN LATERAL (
               SELECT x.id, x.action, x.role, x.class, x.at, x.person FROM actions x
                WHERE x.message_id = d.message_id
                ORDER BY x.at DESC, x.id DESC LIMIT 1) a ON true
         WHERE d.run_id = $1 AND ($2::uuid[] IS NULL OR d.message_id = ANY($2))
        "#,
        run_id,
        only as Option<&[Uuid]>
    )
    .fetch_all(exec)
    .await
}

/// The whole queue at the run's current alpha (`queue.snapshot`, `GET /queue`). Read on `conn`, so
/// a caller that holds the run row locked gets the queue exactly as of the run's last sequence id.
pub async fn snapshot(state: &AppState, conn: &mut PgConnection, run: &RunRow) -> AppResult<QueueSnapshot> {
    let entry = run::entry(state, run)?;
    let gate = entry.gate.as_ref();
    let thresholds = run::thresholds(gate, run.alpha());
    let rows = card_rows(&mut *conn, run.id, None).await?;
    let decided = rows.len() as u64;
    let mut cards = Vec::new();
    let mut audit = Vec::new();
    let mut by_class = ClassCounts::default();
    let mut below = 0u64;
    for row in &rows {
        let (card, in_queue) = row.card(gate, &thresholds);
        if in_queue {
            cards.push(card);
        } else {
            below += 1;
            *by_class.get_mut(card.class) += 1;
            if card.audit {
                audit.push(card);
            }
        }
    }
    cards.sort_by(compare_cards);
    audit.sort_by(|a, b| b.received_at.cmp(&a.received_at).then(b.id.cmp(&a.id)));
    Ok(QueueSnapshot {
        alpha: run.alpha(),
        cards,
        audit,
        summary: QueueSummary {
            total: below,
            by_class,
        },
        decided,
    })
}

/// Both guarantees with their running miss rates (`guarantee.updated`).
///
/// The rates are measured on the messages that carry a dataset label (a replay labels every one):
/// that population is not chosen by anyone, so the rate on it estimates the miss rate. A
/// dispatcher's correction (action `wrong_class`, the newest wins) replaces the dataset label of
/// its message. A message without a dataset label (typed, or sent through the webhook) is not
/// measured even when corrected: dispatchers correct only what they disagree with, so corrections
/// alone are no random sample and would read as a miss rate near 100%. They are counted
/// (`corrections`), and a run with no dataset label reports `label_source: audit` with nothing
/// measured.
pub async fn guarantee(
    state: &AppState,
    conn: &mut PgConnection,
    run: &RunRow,
) -> AppResult<GuaranteeUpdated> {
    let entry = run::entry(state, run)?;
    let alpha = run.alpha();
    let thresholds = run::thresholds(entry.gate.as_ref(), alpha);
    let c = sqlx::query!(
        r#"
        WITH corrected AS (
            SELECT DISTINCT ON (l.message_id) l.message_id, l.class, l.is_p0
              FROM audit_labels l
             WHERE l.run_id = $1 AND l.source = 'dispatcher'
             ORDER BY l.message_id, l.id DESC
        ), q AS (
            SELECT CASE WHEN m.label IS NOT NULL THEN coalesce(c.is_p0, m.is_p0) END AS is_p0,
                   CASE WHEN m.label IS NOT NULL THEN coalesce(c.class, m.label) END AS label,
                   c.message_id IS NOT NULL AS corrected,
                   m.label IS NOT NULL AS dataset,
                   d.audit,
                   coalesce(e.promoted, false) AS promoted,
                   -- The gate alone; with no certified threshold every message goes to a human.
                   ($4 OR coalesce(d.s0 >= $2, false) OR coalesce(d.s1 >= $3, false)) AS passed,
                   ($4 OR coalesce(d.s0 >= $2, false) OR coalesce(d.s1 >= $3, false)
                    OR coalesce(e.promoted, false) OR d.distress_word IS NOT NULL
                    OR EXISTS (SELECT 1 FROM actions a WHERE a.message_id = d.message_id)) AS in_queue,
                   -- The queue's order (`compare_cards`).
                   d.s1 >= $5 AS asks,
                   CASE WHEN e.promoted OR e.urgency = 'high'
                          OR (m.origin <> 'replay' AND d.distress_word IS NOT NULL)
                        THEN greatest(d.s0, $5) ELSE d.s0 END AS priority,
                   m.received_at, m.t, m.id
              FROM decisions d
              JOIN messages m ON m.id = d.message_id
              LEFT JOIN extractions e ON e.message_id = d.message_id
              LEFT JOIN corrected c ON c.message_id = d.message_id
             WHERE d.run_id = $1
        ), ranked AS (
            SELECT q.*,
                   row_number() OVER (ORDER BY in_queue DESC, asks DESC, priority DESC, received_at, t, id) AS from_top,
                   row_number() OVER (ORDER BY received_at, t, id) AS in_order
              FROM q
        )
        SELECT count(*) AS "decided!",
               count(*) FILTER (WHERE in_queue) AS "queued!",
               count(*) FILTER (WHERE promoted) AS "promoted!",
               count(*) FILTER (WHERE audit AND NOT in_queue) AS "audited!",
               count(*) FILTER (WHERE is_p0) AS "p0_n!",
               -- A miss is the gate's: a word of distress, a later LLM promotion or a dispatcher's
               -- action does not undo it.
               count(*) FILTER (WHERE is_p0 AND NOT passed) AS "p0_missed!",
               count(*) FILTER (WHERE label = 'requests_or_urgent_needs') AS "req_n!",
               count(*) FILTER (WHERE label = 'requests_or_urgent_needs' AND NOT passed) AS "req_missed!",
               count(*) FILTER (WHERE corrected) AS "corrections!",
               count(*) FILTER (WHERE dataset) AS "dataset_labels!",
               percentile_disc(0.9) WITHIN GROUP (ORDER BY from_top) FILTER (WHERE is_p0) AS from_top,
               percentile_disc(0.9) WITHIN GROUP (ORDER BY in_order) FILTER (WHERE is_p0) AS in_order
          FROM ranked
        "#,
        run.id,
        thresholds.tau0,
        thresholds.tau1,
        thresholds.tau0.is_none() && thresholds.tau1.is_none(),
        LIKELY_URGENT
    )
    .fetch_one(&mut *conn)
    .await?;
    let calibration = &entry.calibration;
    let label_source = if c.dataset_labels > 0 {
        LabelSource::Dataset
    } else {
        LabelSource::Audit
    };
    let state_for = |score: ScoreName, n: i64, missed: i64| {
        let e = calibration.entry(score, alpha);
        let delta = e.map_or(calibration.delta / 2.0, |e| e.delta);
        let running = MissMonitor {
            n: n.max(0) as u64,
            missed: missed.max(0) as u64,
        }
        .snapshot(alpha.value(), delta);
        GuaranteeState {
            score,
            active: e.is_some_and(|e| e.certifiable),
            alpha,
            delta,
            n: e.map_or(0, |e| e.n),
            k: e.and_then(|e| e.k),
            tau: e.and_then(|e| e.tau),
            ucb: e.and_then(|e| e.ucb),
            label_source,
            running_n: running.n,
            running_missed: running.missed,
            fnr_running: running.fnr,
            fnr_lcb: running.lcb,
            fnr_ucb: running.ucb,
            alarm: running.alarm,
        }
    };
    let decided = c.decided.max(0) as u64;
    let queued = c.queued.max(0) as u64;
    Ok(GuaranteeUpdated {
        alpha,
        delta: calibration.delta,
        guarantees: [
            state_for(ScoreName::S0, c.p0_n, c.p0_missed),
            state_for(ScoreName::S1, c.req_n, c.req_missed),
        ],
        decided,
        queued,
        promoted: c.promoted.max(0) as u64,
        audited: c.audited.max(0) as u64,
        read_share: (decided > 0).then(|| queued as f64 / decided as f64),
        corrections: Some(c.corrections.max(0) as u64),
        // A place past the queue's end is a message below the line, which nobody reads.
        reading: c.in_order.map(|in_order| Reading {
            from_top: c.from_top.filter(|&n| n <= c.queued).map(|n| n as u64),
            in_order: in_order as u64,
        }),
    })
}

/// Escapes `%`, `_` and `\` for ILIKE.
pub(crate) fn like_pattern(q: &str) -> String {
    let mut out = String::with_capacity(q.len() + 2);
    out.push('%');
    for c in q.chars() {
        if matches!(c, '%' | '_' | '\\') {
            out.push('\\');
        }
        out.push(c);
    }
    out.push('%');
    out
}

/// One page of the messages below the line, newest first.
pub async fn summary(
    state: &AppState,
    run: &RunRow,
    q: Option<&str>,
    class: Option<HumaidClass>,
    cursor: Option<Uuid>,
    limit: i64,
) -> AppResult<SummaryPage> {
    let entry = run::entry(state, run)?;
    let thresholds = run::thresholds(entry.gate.as_ref(), run.alpha());
    let pattern = q.map(like_pattern);
    let class = class.map(|c| c.as_str().to_owned());
    let rows = sqlx::query!(
        r#"
        WITH below AS (
            SELECT d.message_id
              FROM decisions d
              JOIN messages m ON m.id = d.message_id
              LEFT JOIN extractions e ON e.message_id = d.message_id
             WHERE d.run_id = $1
               -- With no certified threshold every message goes to a human: nothing is below.
               AND NOT ($8 OR coalesce(d.s0 >= $2, false) OR coalesce(d.s1 >= $3, false)
                        OR coalesce(e.promoted, false) OR d.distress_word IS NOT NULL
                        OR EXISTS (SELECT 1 FROM actions a WHERE a.message_id = d.message_id))
               AND ($4::text IS NULL OR m.text_masked ILIKE $4 ESCAPE '\')
               AND ($5::text IS NULL OR d.class = $5)
        )
        SELECT message_id AS "id!", (SELECT count(*) FROM below) AS "total!"
          FROM below
         WHERE ($6::uuid IS NULL OR message_id < $6)
         ORDER BY message_id DESC
         LIMIT $7
        "#,
        run.id,
        thresholds.tau0,
        thresholds.tau1,
        pattern,
        class,
        cursor,
        limit + 1,
        thresholds.tau0.is_none() && thresholds.tau1.is_none()
    )
    .fetch_all(&state.pool)
    .await?;
    let total = rows.first().map_or(0, |r| r.total.max(0) as u64);
    let mut ids: Vec<Uuid> = rows.iter().map(|r| r.id).collect();
    let next_cursor = if ids.len() as i64 > limit {
        ids.truncate(limit as usize);
        ids.last().map(Uuid::to_string)
    } else {
        None
    };
    // A page past the last match still reports how many matches there are.
    let total = if rows.is_empty() && cursor.is_some() {
        count_below(state, run, &thresholds, pattern.as_deref(), class.as_deref()).await?
    } else {
        total
    };
    let card_rows = card_rows(&state.pool, run.id, Some(&ids)).await?;
    let mut by_id: HashMap<Uuid, Card> = card_rows
        .iter()
        .map(|r| (r.id, r.card(entry.gate.as_ref(), &thresholds).0))
        .collect();
    let items = ids.iter().filter_map(|id| by_id.remove(id)).collect();
    Ok(SummaryPage {
        items,
        total,
        next_cursor,
    })
}

/// Messages below the line that match the search (`pattern` for ILIKE, `class`).
async fn count_below(
    state: &AppState,
    run: &RunRow,
    thresholds: &Thresholds,
    pattern: Option<&str>,
    class: Option<&str>,
) -> AppResult<u64> {
    let n = sqlx::query_scalar!(
        r#"SELECT count(*) AS "n!" FROM decisions d
              JOIN messages m ON m.id = d.message_id
              LEFT JOIN extractions e ON e.message_id = d.message_id
            WHERE d.run_id = $1
              AND NOT ($4 OR coalesce(d.s0 >= $2, false) OR coalesce(d.s1 >= $3, false)
                       OR coalesce(e.promoted, false) OR d.distress_word IS NOT NULL
                       OR EXISTS (SELECT 1 FROM actions a WHERE a.message_id = d.message_id))
              AND ($5::text IS NULL OR m.text_masked ILIKE $5 ESCAPE '\')
              AND ($6::text IS NULL OR d.class = $6)"#,
        run.id,
        thresholds.tau0,
        thresholds.tau1,
        thresholds.tau0.is_none() && thresholds.tau1.is_none(),
        pattern,
        class
    )
    .fetch_one(&state.pool)
    .await?;
    Ok(n.max(0) as u64)
}

/// Every incident of the run.
pub async fn incidents(pool: &PgPool, run_id: Uuid) -> sqlx::Result<Vec<Incident>> {
    let rows = sqlx::query!(
        r#"
        SELECT i.id, i.lat, i.lon, i.place, i.count, i.priority, i.open_urgent, i.first_at, i.last_at,
               coalesce(array_agg(im.message_id ORDER BY im.message_id)
                        FILTER (WHERE im.message_id IS NOT NULL), '{}') AS "message_ids!"
          FROM incidents i
          LEFT JOIN incident_messages im ON im.incident_id = i.id
         WHERE i.run_id = $1
         GROUP BY i.id
         ORDER BY i.first_at, i.id
        "#,
        run_id
    )
    .fetch_all(pool)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| Incident {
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
        })
        .collect())
}

/// The run's drafts, newest first.
pub async fn drafts(pool: &PgPool, run_id: Uuid) -> AppResult<Vec<Draft>> {
    sqlx::query_scalar!(
        "SELECT body FROM drafts WHERE run_id = $1 ORDER BY id DESC",
        run_id
    )
    .fetch_all(pool)
    .await?
    .into_iter()
    .map(crate::drafts::from_json)
    .collect()
}

/// One incident, as `incident.upserted` sends it.
pub async fn incident(pool: &PgPool, run_id: Uuid, id: Uuid) -> sqlx::Result<Option<Incident>> {
    Ok(incidents(pool, run_id).await?.into_iter().find(|i| i.id == id))
}

/// Every action on a message, oldest first.
pub async fn actions(pool: &PgPool, message_id: Uuid) -> sqlx::Result<Vec<ActionApplied>> {
    let rows = sqlx::query!(
        "SELECT id, message_id, action, role, class, at, person FROM actions WHERE message_id = $1 ORDER BY at, id",
        message_id
    )
    .fetch_all(pool)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| ActionApplied {
            id: r.id,
            message_id: r.message_id,
            action: parse_action(&r.action),
            role: r.role.as_deref().and_then(parse_role),
            class: r.class.as_deref().and_then(parse_class),
            at: r.at,
            by: r.person,
        })
        .collect())
}

/// `GET /v1/messages/{id}`.
pub async fn message_detail(state: &AppState, message_id: Uuid) -> AppResult<MessageDetail> {
    let m = sqlx::query!(
        r#"
        SELECT m.run_id, m.source, m.external_id, m.sent_at,
               d.probs, d.model_id, d.model_version, d.calibration_version, d.alpha, d.tau0, d.tau1,
               d.s0, d.s1, d.g, d.passed, d.decided_at, d.latency_ms, d.audit_rate, d.audit_seed
          FROM messages m
          JOIN runs r ON r.id = m.run_id AND r.expires_at > now()
          JOIN decisions d ON d.message_id = m.id
         WHERE m.id = $1
        "#,
        message_id
    )
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::not_found("message"))?;
    let run = run::load(&state.pool, m.run_id, false).await?;
    let entry = run::entry(state, &run)?;
    let thresholds = run::thresholds(entry.gate.as_ref(), run.alpha());
    let row = card_rows(&state.pool, run.id, Some(&[message_id]))
        .await?
        .into_iter()
        .next()
        .ok_or_else(|| AppError::not_found("message"))?;
    let (card, _) = row.card(entry.gate.as_ref(), &thresholds);
    let probs: ClassProbabilities =
        serde_json::from_value(m.probs).map_err(|e| AppError::internal(format!("stored probs: {e}")))?;
    Ok(MessageDetail {
        card,
        receipt: Receipt {
            model_id: m.model_id,
            model_version: m.model_version,
            calibration_version: m.calibration_version,
            alpha: siaga_contract::Alpha::from_value(m.alpha).unwrap_or(run.alpha()),
            tau0: m.tau0,
            tau1: m.tau1,
            s0: m.s0,
            s1: m.s1,
            g: m.g,
            passed: m.passed,
            decided_at: m.decided_at,
            latency_ms: m.latency_ms,
            audit_rate: m.audit_rate,
            audit_seed: m.audit_seed.max(0) as u64,
        },
        probs,
        run_id: m.run_id,
        source: m.source,
        external_id: m.external_id,
        sent_at: m.sent_at,
        actions: actions(&state.pool, message_id).await?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn card(s0: f64, second: i64, urgency: Option<Urgency>) -> Card {
        Card {
            id: Uuid::now_v7(),
            text: String::new(),
            t: 0.0,
            received_at: chrono::DateTime::from_timestamp(second, 0).expect("time"),
            s0,
            s1: 0.0,
            g: 1.0,
            passed: true,
            promoted: false,
            class: HumaidClass::RequestsOrUrgentNeeds,
            origin: Origin::Replay,
            audit: false,
            extraction: urgency.map(|u| Extraction {
                status: ExtractionStatus::Ok,
                needs: Vec::new(),
                location: None,
                people: None,
                urgency: Some(u),
                contact: None,
                summary: None,
                origin: Origin::Live,
                model: None,
            }),
            incident_id: None,
            action: None,
            distress_word: None,
        }
    }

    #[test]
    fn the_most_urgent_card_comes_first_and_the_llm_can_only_raise_one() {
        let promoted = Card {
            promoted: true,
            ..card(0.02, 0, None)
        };
        let mut cards = [
            card(0.3, 1, None),
            card(0.9, 2, Some(Urgency::Low)),
            card(0.1, 3, Some(Urgency::High)),
            promoted,
            card(0.5, 4, None),
        ];
        cards.sort_by(compare_cards);
        let order: Vec<i64> = cards.iter().map(|c| c.received_at.timestamp()).collect();
        // The promoted card and the one called highly urgent stand at 0.5: the oldest goes first.
        assert_eq!(order, vec![2, 0, 3, 4, 1]);
    }

    #[test]
    fn a_word_of_distress_raises_what_people_send_and_no_replayed_post() {
        let cry = |origin, second| Card {
            origin,
            distress_word: Some("trapped".to_owned()),
            ..card(0.1, second, None)
        };
        let mut cards = [
            card(0.4, 0, None),
            cry(Origin::Replay, 1),
            cry(Origin::Live, 2),
            card(0.6, 3, None),
        ];
        cards.sort_by(compare_cards);
        let order: Vec<i64> = cards.iter().map(|c| c.received_at.timestamp()).collect();
        assert_eq!(order, vec![3, 2, 0, 1]);
    }

    #[test]
    fn a_request_for_help_comes_before_news_of_the_death_toll() {
        let request = |s0, second| Card {
            s1: LIKELY_URGENT,
            ..card(s0, second, None)
        };
        let mut cards = [
            card(1.0, 0, None),
            request(0.6, 1),
            card(0.2, 2, None),
            request(0.9, 3),
        ];
        cards.sort_by(compare_cards);
        let order: Vec<i64> = cards.iter().map(|c| c.received_at.timestamp()).collect();
        assert_eq!(order, vec![3, 1, 0, 2]);
    }
}
