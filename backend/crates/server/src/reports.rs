//! What people send through a run's report link: from the page behind it, or by SMS through a gateway.
//!
//! A report that names no town the map knows is answered with a question: where are you? The answer goes
//! onto the card of the report, which brings it to the map and to the agents.
//!
//! The key adds to its run and opens nothing. An answer to the sender holds no text and no id that leads
//! to the run, only where the map puts what they wrote.

use axum::extract::{FromRequest, Path, Request, State};
use axum::http::{StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::{Extension, Form, Json};
use hmac::{Hmac, Mac};
use sha2::Sha256;
use siaga_contract::{ErrorCode, MessageAnswered, ReportReceipt, RunStatus, SseEvent, TryMessage};
use siaga_core::privacy::mask_phones;
use siaga_core::{LIKELY_URGENT, Place, distress_word};
use uuid::Uuid;

use crate::api::{add_one, check_text};
use crate::body::JsonBody;
use crate::error::{AppError, AppResult};
use crate::hub;
use crate::ingest::{MAX_TEXT_BYTES, REPORT};
use crate::jobs::{self, JobKind};
use crate::ratelimit::ClientIp;
use crate::replay::audit_as;
use crate::run::{self, RunRow};
use crate::state::SharedState;
use crate::view;

/// Stands between a report and each answer of its sender.
const WHERE: &str = "\nWhere: ";
/// Most questions by SMS to one sender within half an hour, so that two machines do not talk to each other.
const MAX_QUESTIONS: usize = 2;
const QUESTION: &str =
    "Your report has arrived. Where are you? Answer with the nearest town, then a street or a landmark.";
const AGAIN: &str = "The map does not know that place. Answer with the name of a larger town nearby.";

/// What an SMS gateway posts for an incoming message, in the form Twilio gave it.
#[derive(Debug, serde::Deserialize)]
struct IncomingSms {
    #[serde(rename = "Body")]
    text: String,
    #[serde(rename = "From")]
    from: Option<String>,
}

/// `POST /v1/reports/{report_key}`, as JSON from the page behind the link or as a gateway's form.
pub async fn send(
    State(state): State<SharedState>,
    Path(key): Path<Uuid>,
    client: Option<Extension<ClientIp>>,
    request: Request,
) -> AppResult<Response> {
    let form = request
        .headers()
        .get(header::CONTENT_TYPE)
        .is_some_and(|t| t.as_bytes().starts_with(b"application/x-www-form-urlencoded"));
    if form {
        let Form(sms) = Form::<IncomingSms>::from_request(request, &state)
            .await
            .map_err(|e| AppError::bad_request(e.body_text()))?;
        let run_id = run_of(&state, key).await?;
        return incoming_sms(&state, run_id, client, sms).await.map_err(closed);
    }
    let JsonBody(body) = JsonBody::<TryMessage>::from_request(request, &state).await?;
    let run_id = run_of(&state, key).await?;
    let id = add_one(state.clone(), run_id, client, body.text.clone(), REPORT, None)
        .await
        .map_err(closed)?;
    receipt(&state, run_id, id, &body.text).await
}

/// `POST /v1/reports/{report_key}/{report}`: where the sender of a report says they are.
pub async fn answer(
    State(state): State<SharedState>,
    Path((key, report)): Path<(Uuid, Uuid)>,
    client: Option<Extension<ClientIp>>,
    JsonBody(body): JsonBody<TryMessage>,
) -> AppResult<Response> {
    let run_id = run_of(&state, key).await?;
    let asked = sqlx::query_scalar!(
        "SELECT id FROM messages WHERE run_id = $1 AND source = $2 AND md5(id::text)::uuid = $3",
        run_id,
        REPORT,
        report
    )
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::not_found("report"))?;
    let (id, text) = attach(&state, run_id, asked, client, body.text, None)
        .await
        .map_err(closed)?;
    receipt(&state, run_id, id, &text).await
}

async fn run_of(state: &SharedState, key: Uuid) -> AppResult<Uuid> {
    sqlx::query_scalar!("SELECT id FROM runs WHERE report_key = $1", key)
        .fetch_optional(&state.pool)
        .await?
        .ok_or_else(|| AppError::not_found("report link"))
}

/// The usual words for a run that has ended name it.
fn closed(error: AppError) -> AppError {
    match error {
        AppError::Api {
            code: ErrorCode::Conflict,
            ..
        } => AppError::conflict("the run has ended, its link takes no more reports"),
        error => error,
    }
}

/// The place that a report names, as the map will look it up. `None` when the run has no map.
fn look_up(state: &SharedState, run: &RunRow, text: &str) -> AppResult<Option<Option<Place>>> {
    let entry = run::entry(state, run)?;
    let Some(geo) = &state.geo else {
        return Ok(None);
    };
    if run.country.is_none() && entry.is_own_messages() {
        return Ok(None);
    }
    Ok(Some(run::find_place(geo, run, entry, &mask_phones(text))))
}

/// Tells the page where the map puts the report, and the id to answer it with. The id is a digest: that of
/// the message would lead to the run, which opens the console.
async fn receipt(state: &SharedState, run_id: Uuid, message_id: Uuid, text: &str) -> AppResult<Response> {
    let run = run::load(&state.pool, run_id, false).await?;
    let Some(place) = look_up(state, &run, text)? else {
        return Ok(StatusCode::NO_CONTENT.into_response());
    };
    let report = sqlx::query_scalar!(r#"SELECT md5($1::text)::uuid AS "id!""#, message_id.to_string())
        .fetch_one(&state.pool)
        .await?;
    let place = place.map(|p| p.name);
    Ok(Json(ReportReceipt { report, place }).into_response())
}

/// Puts an answer onto the card of its report. When nobody reads that card, when it has no room left, or
/// when the answer is a cry for help and the card is a calm one, the two come in as a report of their own,
/// which the gate decides on. Returns the message that holds the answer, and its text.
///
/// shortcut: a card keeps its place in the queue unless the answer holds a word of distress, have the
/// model score each answer when people write more than a place.
async fn attach(
    state: &SharedState,
    run_id: Uuid,
    asked: Uuid,
    client: Option<Extension<ClientIp>>,
    answer: String,
    sender: Option<Vec<u8>>,
) -> AppResult<(Uuid, String)> {
    check_text(&answer)?;
    let mut tx = state.pool.begin().await?;
    let run = run::load(&mut *tx, run_id, true).await?;
    if run.status() == RunStatus::Stopped {
        return Err(AppError::conflict("the run has ended"));
    }
    let gate = run::entry(state, &run)?.gate.as_ref();
    let rows = view::card_rows(&mut *tx, run_id, Some(&[asked])).await?;
    let read = rows.first().is_some_and(|row| {
        let (card, in_queue) = row.card(gate, &run::thresholds(gate, run.alpha()));
        in_queue && (view::priority(&card) >= LIKELY_URGENT || distress_word(&answer).is_none())
    });
    let report = sqlx::query_scalar!("SELECT text_masked FROM messages WHERE id = $1", asked)
        .fetch_one(&mut *tx)
        .await?;
    let whole = format!("{report}{WHERE}{}", mask_phones(answer.trim()));
    if !read || whole.len() > MAX_TEXT_BYTES {
        drop(tx);
        let text = if whole.len() > MAX_TEXT_BYTES {
            answer
        } else {
            whole
        };
        let id = add_one(state.clone(), run_id, client, text.clone(), REPORT, sender).await?;
        return Ok((id, text));
    }
    state.limits.check_try(run_id, crate::api::ip(client))?;
    sqlx::query!("UPDATE messages SET text_masked = $2 WHERE id = $1", asked, whole)
        .execute(&mut *tx)
        .await?;
    // The map finds its place now. A card that stands there already stays where it is.
    if state.geo.is_some() {
        // A worker may be reading the report without its answer: that job makes way for a new one.
        sqlx::query!(
            "DELETE FROM jobs WHERE kind = 'cluster' AND message_id = $1",
            asked
        )
        .execute(&mut *tx)
        .await?;
        jobs::enqueue(&mut tx, JobKind::Cluster, &[run_id], &[asked], &[None]).await?;
    }
    audit_as(
        &mut tx,
        run_id,
        "reporter",
        "answer",
        serde_json::json!({ "message_id": asked }),
    )
    .await?;
    let event = SseEvent::MessageAnswered(MessageAnswered {
        id: asked,
        text: whole.clone(),
    });
    hub::append(&mut tx, run_id, &[event]).await?;
    tx.commit().await?;
    state.hub.notify(run_id);
    state.jobs_ready.notify_waiters();
    Ok((asked, whole))
}

/// Takes an SMS as the answer to the question that its sender was asked last, or as a report of its own.
/// The reply goes back to the sender through the gateway.
async fn incoming_sms(
    state: &SharedState,
    run_id: Uuid,
    client: Option<Extension<ClientIp>>,
    sms: IncomingSms,
) -> AppResult<Response> {
    let run = run::load(&state.pool, run_id, false).await?;
    let lacks_place = |text: &str| Ok::<_, AppError>(matches!(look_up(state, &run, text)?, Some(None)));
    let sender = sms.from.map(|from| sender_hash(&state.dedup_key, run_id, &from));
    let recent = sqlx::query!(
        "SELECT id, text_masked FROM messages
          WHERE run_id = $1 AND sender = $2 AND received_at > now() - interval '30 minutes'
          ORDER BY received_at DESC, id DESC",
        run_id,
        sender.as_deref()
    )
    .fetch_all(&state.pool)
    .await?;
    let before: usize = recent
        .iter()
        .map(|m| 1 + m.text_masked.matches(WHERE).count())
        .sum();
    let text = match recent.first() {
        Some(last) if before <= MAX_QUESTIONS && lacks_place(&last.text_masked)? => {
            attach(state, run_id, last.id, client, sms.text, sender.clone())
                .await?
                .1
        }
        _ => {
            add_one(
                state.clone(),
                run_id,
                client,
                sms.text.clone(),
                REPORT,
                sender.clone(),
            )
            .await?;
            sms.text
        }
    };
    // Without a number there is nobody to ask, and no way to tell their answer.
    let reply = if sender.is_some() && before < MAX_QUESTIONS && lacks_place(&text)? {
        let question = if text.contains(WHERE) { AGAIN } else { QUESTION };
        format!("<Response><Message>{question}</Message></Response>")
    } else {
        "<Response/>".to_owned()
    };
    Ok(([(header::CONTENT_TYPE, "text/xml")], reply).into_response())
}

/// The sender of an SMS under the server's key. Without the run in it, one could follow a number from one
/// run to the next.
fn sender_hash(key: &[u8], run_id: Uuid, from: &str) -> Vec<u8> {
    let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(key).expect("HMAC takes a key of any length");
    mac.update(run_id.as_bytes());
    mac.update(from.trim().as_bytes());
    mac.finalize().into_bytes().to_vec()
}
