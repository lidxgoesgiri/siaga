//! The page of a team: what the desk has assigned to it, and what the team says became of it.
//!
//! A team has no sign-in. Its key, one per team and run, opens its page and nothing else: no id on the
//! page leads to the run.
//!
//! What stands assigned to a team follows from the actions on the reports. The newest `assign` or
//! `wrong_class` is the desk's last word on a report, and the newest `take` or `finish` of that team
//! after it is the team's.

use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use siaga_contract::{
    ActionApplied, ActionKind, Assignment, AssignmentState, AssignmentUpdate, DemoRole, DraftStepKind,
    RunStatus, SseEvent, TeamBoard, Timestamp,
};
use siaga_core::agent::team_name;
use sqlx::PgConnection;
use uuid::Uuid;

use crate::api::{action_str, role_str};
use crate::body::JsonBody;
use crate::drafts;
use crate::error::{AppError, AppResult};
use crate::hub;
use crate::replay::audit_as;
use crate::run;
use crate::state::SharedState;
use crate::view::parse_role;

/// The run and the team that a key belongs to.
async fn team_of(conn: &mut PgConnection, key: Uuid) -> AppResult<(Uuid, DemoRole)> {
    let row = sqlx::query!(
        r#"SELECT id, CASE WHEN sar_key = $1 THEN 'sar' WHEN medical_key = $1 THEN 'medical'
                       ELSE 'logistics' END AS "team!"
             FROM runs WHERE $1 IN (sar_key, medical_key, logistics_key) AND expires_at > now()"#,
        key
    )
    .fetch_optional(conn)
    .await?;
    row.and_then(|r| Some((r.id, parse_role(&r.team)?)))
        .ok_or_else(|| AppError::not_found("team page"))
}

/// One report that stands assigned to a team.
struct Assigned {
    /// The id of the assignment on the team's page. The reports of one draft are one assignment.
    id: Uuid,
    message_id: Uuid,
    /// The draft whose approval assigned it; none when a person did it by hand.
    draft_id: Option<Uuid>,
    text: String,
    instruction: Option<String>,
    place: Option<String>,
    at: Timestamp,
    answer: Option<String>,
    answer_at: Option<Timestamp>,
}

impl Assigned {
    fn state(&self) -> AssignmentState {
        match self.answer.as_deref() {
            Some("take") => AssignmentState::Taken,
            Some("finish") => AssignmentState::Finished,
            _ => AssignmentState::New,
        }
    }
}

/// What stands assigned to the team, the newest first and the reports of one draft together.
async fn assigned(conn: &mut PgConnection, run_id: Uuid, team: DemoRole) -> sqlx::Result<Vec<Assigned>> {
    // The key of an action by `drafts::decide` names its draft. The page gets a digest as its id: the API
    // answers the id of a report or a draft with that of the run.
    sqlx::query_as!(
        Assigned,
        r#"SELECT md5(coalesce(d.id, a.message_id)::text)::uuid AS "id!",
                  a.message_id AS "message_id!", d.id AS "draft_id?", m.text_masked AS text,
                  d.body ->> 'summary' AS instruction,
                  coalesce(d.body ->> 'place', nullif(i.place, ''), e.location) AS place,
                  a.at AS "at!", t.action AS "answer?", t.at AS "answer_at?"
             FROM (SELECT DISTINCT ON (message_id) message_id, action, role, idempotency_key, at
                     FROM actions
                    WHERE run_id = $1 AND action IN ('assign', 'wrong_class')
                    ORDER BY message_id, at DESC, id DESC) a
             JOIN messages m ON m.id = a.message_id
             LEFT JOIN drafts d ON d.run_id = $1
                                AND a.idempotency_key = 'draft:' || d.id || ':' || a.message_id
             LEFT JOIN extractions e ON e.message_id = a.message_id
             LEFT JOIN incident_messages im ON im.message_id = a.message_id
             LEFT JOIN incidents i ON i.id = im.incident_id
             LEFT JOIN LATERAL (
                  SELECT x.action, x.at FROM actions x
                   WHERE x.message_id = a.message_id AND x.action IN ('take', 'finish') AND x.role = a.role
                     AND x.at >= a.at
                   ORDER BY x.at DESC, x.id DESC LIMIT 1) t ON true
            WHERE a.action = 'assign' AND a.role = $2
            ORDER BY a.at DESC, d.id, m.t, m.id"#,
        run_id,
        role_str(team)
    )
    .fetch_all(conn)
    .await
}

/// `GET /v1/teams/{team_key}`.
pub async fn board(State(state): State<SharedState>, Path(key): Path<Uuid>) -> AppResult<Json<TeamBoard>> {
    let mut conn = state.pool.acquire().await?;
    let (run_id, team) = team_of(&mut conn, key).await?;
    let run = run::load(&mut *conn, run_id, false).await?;
    let entry = run::entry(&state, &run)?;
    let reports = assigned(&mut conn, run_id, team).await?;
    let assignments = reports.chunk_by(|a, b| a.id == b.id).filter_map(|reports| {
        let first = reports.first()?;
        Some(Assignment {
            id: first.id,
            assigned_at: first.at,
            instruction: first.instruction.clone(),
            place: first.place.clone(),
            reports: reports.iter().map(|r| r.text.clone()).collect(),
            state: first.state(),
            state_at: first.answer_at,
        })
    });
    Ok(Json(TeamBoard {
        team,
        event_name: entry.event.name.clone(),
        replay: !entry.is_own_messages(),
        open: run.status() != RunStatus::Stopped,
        assignments: assignments.collect(),
    }))
}

/// `POST /v1/teams/{team_key}/assignments/{assignment_id}`: the team takes an assignment, or is done
/// with it. The desk sees it on the cards and on the draft. This works after the run has stopped too: a
/// team may still be out.
pub async fn answer(
    State(state): State<SharedState>,
    Path((key, id)): Path<(Uuid, Uuid)>,
    JsonBody(update): JsonBody<AssignmentUpdate>,
) -> AppResult<StatusCode> {
    let mut tx = state.pool.begin().await?;
    let (run_id, team) = team_of(&mut tx, key).await?;
    state.limits.check_action(run_id)?;
    // Whatever else changes the assignment, the desk or a second phone, goes before or after this.
    run::load(&mut *tx, run_id, true).await?;
    let mut reports = assigned(&mut tx, run_id, team).await?;
    reports.retain(|r| r.id == id);
    let first = reports
        .first()
        .ok_or_else(|| AppError::not_found("assignment of this team"))?;
    let name = team_name(team);
    let (says, action, step, text) = match update {
        AssignmentUpdate::Taken {} => (
            AssignmentState::Taken,
            ActionKind::Take,
            DraftStepKind::Taken,
            format!("The {name} team took it."),
        ),
        AssignmentUpdate::Finished {} => (
            AssignmentState::Finished,
            ActionKind::Finish,
            DraftStepKind::Finished,
            format!("The {name} team is done."),
        ),
    };
    if first.state() == says {
        return Ok(StatusCode::NO_CONTENT);
    }
    let messages: Vec<Uuid> = reports.iter().map(|r| r.message_id).collect();
    let ids: Vec<Uuid> = messages.iter().map(|_| Uuid::now_v7()).collect();
    // The time after the lock, not that of the transaction's start: it comes after every action that
    // this one answers.
    let stored = sqlx::query!(
        "INSERT INTO actions (id, run_id, message_id, idempotency_key, request_hash, action, role, at)
         SELECT u.id, $1, u.message_id, 'team:' || u.id, '', $4, $5, clock_timestamp()
           FROM UNNEST($2::uuid[], $3::uuid[]) AS u(id, message_id)
         RETURNING id, message_id, at",
        run_id,
        &ids,
        &messages,
        action_str(action),
        role_str(team)
    )
    .fetch_all(&mut *tx)
    .await?;
    let mut events: Vec<SseEvent> = stored
        .into_iter()
        .map(|r| {
            SseEvent::ActionApplied(ActionApplied {
                id: r.id,
                message_id: r.message_id,
                action,
                role: Some(team),
                class: None,
                at: r.at,
                by: None,
            })
        })
        .collect();
    if let Some(draft_id) = first.draft_id {
        events.push(drafts::add_step(&mut tx, draft_id, step, text).await?);
    }
    audit_as(
        &mut tx,
        run_id,
        role_str(team),
        "team",
        serde_json::json!({ "draft_id": first.draft_id, "message_ids": messages, "state": says }),
    )
    .await?;
    hub::append(&mut tx, run_id, &events).await?;
    tx.commit().await?;
    state.hub.notify(run_id);
    metrics::counter!("siaga_actions_total", "action" => action_str(action)).increment(messages.len() as u64);
    Ok(StatusCode::NO_CONTENT)
}
