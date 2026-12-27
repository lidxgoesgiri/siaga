//! The incident agent at work: what opens a draft, the steps it takes and what a person decides.
//!
//! Two likely urgent reports in one incident that nobody has acted on open a draft. A worker reads
//! the incident's reports and asks the language model for one step at a time. Plain code checks
//! every draft (`siaga_core::agent`), then a second agent reviews it, and rules draft instead when
//! there is no model or it never gets it right. Every step is stored with its event, so the console
//! shows the trace as it grows.
//!
//! Nothing here changes a decision or takes a card out of the queue. Only an approval assigns
//! reports, the way a dispatcher's own action does.
//!
//! Every answer of a person is also a measurement of the agents (`measure`). When their record
//! proves that too many of their drafts need a correction, rules draft until a person calls them back.
//!
//! Transactions lock the run row in share mode, then incidents, then drafts, and take the run row
//! for `hub::append` last, so none of them waits for another in a circle.

use std::time::{Duration, Instant};

use chrono::Utc;
use sha2::{Digest, Sha256};
use siaga_contract::{
    ActionRequest, Draft, DraftAuthor, DraftDecision, DraftFound, DraftReport, DraftStatus, DraftStep,
    DraftStepKind, ExtractionStatus, Origin, SseEvent, Timestamp,
};
use siaga_core::agent::{self, AgentStep, Case, DraftAnswer, Found, Objection, Report, Review, team_name};
use siaga_core::{AgentReply, AgentTurn, LIKELY_URGENT, LlmUsage};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::api::insert_action;
use crate::error::{AppError, AppResult};
use crate::extract_worker::{EXTRACT_LEASE, count_usage, refresh_open_urgent, stored_incident};
use crate::hub;
use crate::jobs::{self, Job, JobKind};
use crate::person;
use crate::replay::{audit, audit_as};
use crate::run;
use crate::state::SharedState;
use crate::view::like_pattern;

/// Reports of the incident in one case: the likeliest urgent ones.
const MAX_REPORTS: i64 = 12;

/// Reports one search adds, and how far back in the event it looks.
const MAX_FOUND: i64 = 6;
const SEARCH_BACK_S: f64 = 12.0 * 3600.0;

/// What one draft may cost.
const MAX_ANSWERS: usize = 4;
const MAX_SEARCHES: u32 = 1;

/// Objections after which a person decides between writer and reviewer.
const MAX_OBJECTIONS: u32 = 2;

/// How long a case waits for reports that are still on their way to the map.
const SETTLE: Duration = Duration::from_secs(60);
const SETTLE_POLL: Duration = Duration::from_millis(250);

/// The report that makes an incident due for a draft.
struct Due {
    message_id: Uuid,
    t: f64,
    place: String,
}

/// The second likely urgent report that nobody has acted on, among those no dismissed or empty draft
/// has read. Every draft that read its reports for nothing doubles how many it takes: a place that is
/// only in the news does not use up the model's calls.
///
/// A replayed report counts by its score alone. The language model's own view of it depends on the
/// calls a run has left, and the same replay should ask the same questions. A report that somebody
/// sent also counts by a word of distress, as in `view::priority`.
async fn due(conn: &mut PgConnection, incident_id: Uuid) -> sqlx::Result<Option<Due>> {
    sqlx::query_as!(
        Due,
        r#"WITH seen AS (
               SELECT coalesce(max(until_t) FILTER (WHERE status IN ('nothing', 'dismissed')), -1) AS t,
                      count(*) FILTER (WHERE status = 'nothing' AND until_t IS NOT NULL) AS nothings
                 FROM drafts WHERE incident_id = $1)
           SELECT m.id AS message_id, m.t, i.place AS "place!"
             FROM seen
             JOIN incidents i ON i.id = $1 AND i.place <> ''
             JOIN incident_messages im ON im.incident_id = i.id
             JOIN messages m ON m.id = im.message_id AND m.t > seen.t
             JOIN decisions d ON d.message_id = m.id
             LEFT JOIN extractions e ON e.message_id = m.id
            WHERE (d.s0 >= $2 OR (m.origin <> 'replay'
                                  AND (d.distress_word IS NOT NULL OR coalesce(e.promoted OR e.urgency = 'high', false))))
              AND NOT EXISTS (SELECT 1 FROM actions a WHERE a.message_id = m.id)
            ORDER BY m.t, m.text_masked
           OFFSET (SELECT (2 << least(nothings, 10)::int) - 1 FROM seen) LIMIT 1"#,
        incident_id,
        LIKELY_URGENT
    )
    .fetch_optional(conn)
    .await
}

fn blank(id: Uuid, incident_id: Uuid, place: String, created_at: Timestamp) -> Draft {
    Draft {
        id,
        incident_id,
        place,
        status: DraftStatus::Working,
        author: None,
        model: None,
        origin: None,
        team: None,
        summary: None,
        needs: Vec::new(),
        people: None,
        objection: None,
        reports: Vec::new(),
        steps: Vec::new(),
        created_at,
        decided_at: None,
    }
}

fn to_json(draft: &Draft) -> AppResult<serde_json::Value> {
    serde_json::to_value(draft).map_err(|e| AppError::internal(e.to_string()))
}

pub fn from_json(body: serde_json::Value) -> AppResult<Draft> {
    serde_json::from_value(body).map_err(|e| AppError::internal(format!("stored draft: {e}")))
}

/// Opens a draft when the incident is due for one and has none open. Returns the event for the
/// caller to append with its own; the caller also wakes the workers after its commit.
pub async fn open_if_due(
    conn: &mut PgConnection,
    run_id: Uuid,
    incident_id: Uuid,
) -> AppResult<Option<SseEvent>> {
    let Some(due) = due(conn, incident_id).await? else {
        return Ok(None);
    };
    let draft = blank(Uuid::now_v7(), incident_id, due.place, Utc::now());
    let opened = sqlx::query!(
        "INSERT INTO drafts (id, run_id, incident_id, body) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING",
        draft.id,
        run_id,
        incident_id,
        to_json(&draft)?
    )
    .execute(&mut *conn)
    .await?
    .rows_affected();
    if opened == 0 {
        return Ok(None);
    }
    jobs::enqueue(conn, JobKind::Draft, &[run_id], &[due.message_id], &[None]).await?;
    Ok(Some(SseEvent::DraftUpdated(draft)))
}

/// Works on the open draft of the job's incident until it is ready or there is nothing to assign.
/// After a restart it starts over: every question it has asked before is in the answer cache.
pub async fn draft_job(state: &SharedState, job: &Job) -> AppResult<()> {
    let row = sqlx::query!(
        "SELECT d.body, m.t
           FROM messages m
           JOIN incident_messages im ON im.message_id = m.id
           JOIN drafts d ON d.incident_id = im.incident_id AND d.status = 'working'
          WHERE m.id = $1",
        job.message_id
    )
    .fetch_optional(&state.pool)
    .await?;
    let Some(row) = row else {
        let mut conn = state.pool.acquire().await?;
        return Ok(jobs::complete(&mut conn, &[job.id]).await?);
    };
    if !settled(state, job.run_id, row.t).await? {
        return Ok(jobs::release(&state.pool, &[job.id]).await?);
    }
    let opened = from_json(row.body)?;
    let mut conn = state.pool.acquire().await?;
    // A report that overtook an earlier one may have opened the draft; the case ends where it
    // would have ended without that.
    let (until_t, place) = match due(&mut conn, opened.incident_id).await? {
        Some(due) => (due.t, due.place),
        None => (row.t, opened.place),
    };
    let mut case = Case {
        reports: read(&mut conn, opened.incident_id, until_t).await?,
        place: place.clone(),
        searches_left: MAX_SEARCHES,
        sent_back: None,
    };
    drop(conn);
    let mut draft = blank(opened.id, opened.incident_id, place, opened.created_at);
    if !case.reports.iter().any(|r| r.urgent) {
        // Without `until_t`: nobody has read this case, so it does not hold up the next one.
        note(
            &mut draft,
            DraftStepKind::Nothing,
            "Nothing left to assign: its urgent reports have been dealt with.",
        );
        draft.status = DraftStatus::Nothing;
        save(state, job, &draft, None).await?;
        return Ok(());
    }
    list_reports(&mut draft, &case);
    let n = counted(case.reports.len());
    note(
        &mut draft,
        DraftStepKind::Read,
        format!("Read {n} from {}.", case.place),
    );
    if !save(state, job, &draft, Some(until_t)).await? {
        return Ok(());
    }

    let mut why_rules = "The last draft failed the check too";
    let mut objections = 0;
    // The last draft that passed the check, with what the reviewer has against it.
    let mut contested = None;
    for _ in 0..MAX_ANSWERS {
        let run = sqlx::query!(
            r#"SELECT status = 'stopped' AS "stopped!", agents_on_duty FROM runs WHERE id = $1"#,
            job.run_id
        )
        .fetch_optional(&state.pool)
        .await?;
        let (stopped, on_duty) = run.map_or((true, true), |r| (r.stopped, r.agents_on_duty));
        if !on_duty {
            why_rules = "The agents are off duty";
            contested = None;
            break;
        }
        let turn = AgentTurn {
            run_id: job.run_id,
            case: case.clone(),
            // As for extractions: a stopped run gets answers the cache holds, but no new call.
            may_call: !stopped,
        };
        let step = match state.extractor.agent_turn(&turn).await {
            AgentReply::Deferred => return Ok(jobs::release(&state.pool, &[job.id]).await?),
            AgentReply::Unavailable(status) => {
                why_rules = no_answer(status, stopped);
                break;
            }
            AgentReply::Step {
                step,
                model,
                origin,
                usage,
            } => {
                answered(&mut draft, model, origin, usage);
                step
            }
        };
        match step {
            AgentStep::Nothing { why } => {
                let text = with_reason("Nothing to assign", &why);
                note(&mut draft, DraftStepKind::Nothing, text);
                draft.status = DraftStatus::Nothing;
            }
            AgentStep::Search { .. } if case.searches_left == 0 => {
                why_rules = NO_USABLE_ANSWER;
                break;
            }
            AgentStep::Search { why, words } => {
                let found = search(state, job.run_id, until_t, &words, &case).await?;
                let what = match found.len() {
                    0 => "nothing new".to_owned(),
                    1 => "1 more report".to_owned(),
                    n => format!("{n} more reports"),
                };
                let words = words.iter().map(|w| format!("“{w}”")).collect::<Vec<_>>();
                let text = format!("Searched for {}: {what}. {why}", words.join(" or "));
                note(&mut draft, DraftStepKind::Search, text.trim_end().to_owned());
                case.reports.extend(found);
                case.searches_left -= 1;
                list_reports(&mut draft, &case);
            }
            AgentStep::Draft(answer) => {
                let (team, from) = (team_name(answer.team), numbered(&answer));
                note(
                    &mut draft,
                    DraftStepKind::Draft,
                    format!("Drafted an assignment for the {team} team from {from}."),
                );
                if let Err(reasons) = agent::check(&case, &answer) {
                    let text = format!("Sent back: {}", reasons.join(" "));
                    note(&mut draft, DraftStepKind::SentBack, text);
                    case.sent_back = Some((answer, reasons));
                } else {
                    note(
                        &mut draft,
                        DraftStepKind::Checked,
                        "Checked: every quote, number, name and place is in the cited reports.",
                    );
                    // The console shows it while the reviewer reads.
                    if !save(state, job, &draft, None).await? {
                        return Ok(());
                    }
                    match state.extractor.review(&turn, &answer).await {
                        AgentReply::Deferred => return Ok(jobs::release(&state.pool, &[job.id]).await?),
                        AgentReply::Unavailable(status) => {
                            let why = no_answer(status, stopped);
                            let text = format!("{why}, so no second agent has reviewed it.");
                            note(&mut draft, DraftStepKind::Checked, text);
                            write(&mut draft, answer, DraftAuthor::Agent);
                        }
                        AgentReply::Step {
                            step: Review { objection, why },
                            model,
                            origin,
                            usage,
                        } => {
                            answered(&mut draft, model, origin, usage);
                            let verdict = objection.map_or("none", Objection::name);
                            metrics::counter!("siaga_reviews_total", "objection" => verdict).increment(1);
                            if objection.is_none() {
                                note(&mut draft, DraftStepKind::Agreed, with_reason("Agrees", &why));
                                write(&mut draft, answer, DraftAuthor::Agent);
                            } else {
                                note(&mut draft, DraftStepKind::Objected, with_reason("Objects", &why));
                                contested = Some((answer.clone(), why.clone()));
                                objections += 1;
                                if objections == MAX_OBJECTIONS {
                                    break;
                                }
                                case.sent_back = Some((answer, vec![why]));
                            }
                        }
                    }
                }
            }
        }
        if !save(state, job, &draft, None).await? {
            return Ok(());
        }
    }

    if let Some((answer, why)) = contested {
        write(&mut draft, answer, DraftAuthor::Agent);
        draft.objection = Some(why);
    } else if let Some(answer) = agent::rules_draft(&case) {
        let text = format!("{why_rules}, so rules drafted this from the urgent reports.");
        note(&mut draft, DraftStepKind::Rules, text);
        write(&mut draft, answer, DraftAuthor::Rules);
    } else {
        let text = format!("{why_rules}, and the rules find no urgent report that asks for a team.");
        note(&mut draft, DraftStepKind::Rules, text);
        draft.status = DraftStatus::Nothing;
    }
    save(state, job, &draft, None).await?;
    Ok(())
}

const NO_USABLE_ANSWER: &str = "The language model gave no usable answer";

/// Why no model answered, as the start of a sentence.
fn no_answer(status: ExtractionStatus, stopped: bool) -> &'static str {
    match status {
        _ if stopped => "The run has stopped",
        ExtractionStatus::Breaker => "The language model is off",
        ExtractionStatus::Quota => "The language model's calls are used up",
        _ => NO_USABLE_ANSWER,
    }
}

/// Counts an answer of a model and names the model on the draft, which is `live` once any answer was.
fn answered(draft: &mut Draft, model: String, origin: Origin, usage: Option<LlmUsage>) {
    if let Some(usage) = usage {
        count_usage(&usage);
    }
    draft.model = Some(model);
    if draft.origin != Some(Origin::Live) {
        draft.origin = Some(origin);
    }
}

fn with_reason(what: &str, why: &str) -> String {
    if why.is_empty() {
        format!("{what}.")
    } else {
        format!("{what}: {why}")
    }
}

/// Waits until no report sent up to `t` is still on its way to the map, so a case does not depend on
/// which extraction came back first. `false` when the server is stopping.
async fn settled(state: &SharedState, run_id: Uuid, t: f64) -> sqlx::Result<bool> {
    let started = Instant::now();
    loop {
        if state.shutdown.is_cancelled() {
            return Ok(false);
        }
        let on_their_way = sqlx::query_scalar!(
            r#"SELECT EXISTS (
                   SELECT 1 FROM jobs j JOIN messages m ON m.id = j.message_id
                    WHERE j.run_id = $1 AND j.kind <> 'draft' AND j.status <> 'failed' AND m.t <= $2) AS "any!""#,
            run_id,
            t
        )
        .fetch_one(&state.pool)
        .await?;
        if !on_their_way || started.elapsed() > SETTLE {
            return Ok(true);
        }
        tokio::time::sleep(SETTLE_POLL).await;
    }
}

/// The incident's reports for a case that ends at `until_t`: the likeliest urgent ones nobody has
/// acted on, in the order they were sent.
async fn read(conn: &mut PgConnection, incident_id: Uuid, until_t: f64) -> sqlx::Result<Vec<Report>> {
    let rows = sqlx::query!(
        r#"SELECT x.id AS "id!", x.text AS "text!", x.urgent AS "urgent!"
             FROM (SELECT m.id, m.t, m.text_masked AS text,
                          d.s0 >= $3 OR (m.origin <> 'replay'
                                         AND (d.distress_word IS NOT NULL
                                              OR coalesce(e.promoted OR e.urgency = 'high', false))) AS urgent
                     FROM incident_messages im
                     JOIN messages m ON m.id = im.message_id
                     JOIN decisions d ON d.message_id = m.id
                     LEFT JOIN extractions e ON e.message_id = m.id
                    WHERE im.incident_id = $1 AND m.t <= $2
                      AND m.t > (SELECT coalesce(max(until_t), -1) FROM drafts
                                  WHERE incident_id = $1 AND status IN ('nothing', 'dismissed'))
                      AND NOT EXISTS (SELECT 1 FROM actions a WHERE a.message_id = m.id)
                    ORDER BY urgent DESC, d.s0 DESC, m.text_masked
                    LIMIT $4) x
            ORDER BY x.t, x.text"#,
        incident_id,
        until_t,
        LIKELY_URGENT,
        MAX_REPORTS
    )
    .fetch_all(conn)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| Report {
            message_id: r.id,
            text: r.text,
            urgent: r.urgent,
            found: Found::Incident,
        })
        .collect())
}

/// Reports anywhere in the run that hold one of `words` and are not in the case yet.
async fn search(
    state: &SharedState,
    run_id: Uuid,
    until_t: f64,
    words: &[String],
    case: &Case,
) -> sqlx::Result<Vec<Report>> {
    let patterns: Vec<String> = words.iter().map(|w| like_pattern(w)).collect();
    let known: Vec<Uuid> = case.reports.iter().map(|r| r.message_id).collect();
    let rows = sqlx::query!(
        r#"SELECT m.id, m.text_masked,
                  d.s0 >= $6 OR (m.origin <> 'replay'
                                 AND (d.distress_word IS NOT NULL
                                      OR coalesce(e.promoted OR e.urgency = 'high', false))) AS "urgent!"
             FROM messages m
             JOIN decisions d ON d.message_id = m.id
             LEFT JOIN extractions e ON e.message_id = m.id
            WHERE m.run_id = $1 AND m.t <= $2 AND m.t > $2 - $3::float8
              AND m.text_masked ILIKE ANY ($4)
              AND m.id <> ALL ($5)
              AND NOT EXISTS (SELECT 1 FROM actions a WHERE a.message_id = m.id)
            ORDER BY d.s0 DESC, m.text_masked
            LIMIT $7"#,
        run_id,
        until_t,
        SEARCH_BACK_S,
        &patterns,
        &known,
        LIKELY_URGENT,
        MAX_FOUND
    )
    .fetch_all(&state.pool)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| Report {
            message_id: r.id,
            text: r.text_masked,
            urgent: r.urgent,
            found: Found::Search,
        })
        .collect())
}

fn list_reports(draft: &mut Draft, case: &Case) {
    draft.reports = case
        .reports
        .iter()
        .map(|r| DraftReport {
            message_id: r.message_id,
            found: match r.found {
                Found::Incident => DraftFound::Incident,
                Found::Search => DraftFound::Search,
            },
            quote: None,
        })
        .collect();
}

/// Puts a checked answer into the draft: now it waits for a person.
fn write(draft: &mut Draft, answer: DraftAnswer, author: DraftAuthor) {
    draft.status = DraftStatus::Ready;
    draft.author = Some(author);
    draft.team = Some(answer.team);
    draft.summary = Some(answer.summary);
    draft.needs = answer.needs;
    draft.people = answer.people;
    draft.place = answer.place;
    for cited in answer.evidence {
        if let Some(report) = draft.reports.get_mut(cited.report.wrapping_sub(1)) {
            report.quote = Some(cited.quote);
        }
    }
}

fn note(draft: &mut Draft, kind: DraftStepKind, text: impl Into<String>) {
    draft.steps.push(DraftStep {
        at: Utc::now(),
        kind,
        text: text.into(),
    });
}

/// Adds what the team said to the trace of an approved draft. Returns the event for the caller to
/// append with its own.
pub async fn add_step(
    conn: &mut PgConnection,
    id: Uuid,
    kind: DraftStepKind,
    text: String,
) -> AppResult<SseEvent> {
    let body = sqlx::query_scalar!("SELECT body FROM drafts WHERE id = $1 FOR UPDATE", id)
        .fetch_one(&mut *conn)
        .await?;
    let mut draft = from_json(body)?;
    note(&mut draft, kind, text);
    sqlx::query!("UPDATE drafts SET body = $2 WHERE id = $1", id, to_json(&draft)?)
        .execute(conn)
        .await?;
    Ok(SseEvent::DraftUpdated(draft))
}

/// "1 report", "3 reports".
fn counted(n: usize) -> String {
    format!("{n} report{}", if n == 1 { "" } else { "s" })
}

/// "report 1", "reports 1, 3 and 4".
fn numbered(answer: &DraftAnswer) -> String {
    let numbers: Vec<String> = answer.evidence.iter().map(|c| c.report.to_string()).collect();
    match numbers.as_slice() {
        [] => "no report".to_owned(),
        [one] => format!("report {one}"),
        [first @ .., last] => format!("reports {} and {last}", first.join(", ")),
    }
}

/// Stores the draft with its event. While the agent works, that also renews the job's lease; a
/// finished draft ends the job. `false` when the work is over: the draft is finished, or another
/// worker took it over and finished it.
async fn save(state: &SharedState, job: &Job, draft: &Draft, until_t: Option<f64>) -> AppResult<bool> {
    let mut tx = state.pool.begin().await?;
    if draft.status == DraftStatus::Nothing {
        // A report the map is adding right now finds this draft still open and opens none. Waiting
        // for it here lets it count below.
        sqlx::query!("SELECT id FROM runs WHERE id = $1 FOR KEY SHARE", job.run_id)
            .fetch_optional(&mut *tx)
            .await?;
        sqlx::query!(
            "SELECT id FROM incidents WHERE id = $1 FOR NO KEY UPDATE",
            draft.incident_id
        )
        .fetch_optional(&mut *tx)
        .await?;
    }
    let stored = sqlx::query!(
        "UPDATE drafts SET body = $2, until_t = coalesce($3, until_t) WHERE id = $1 AND status = 'working'",
        draft.id,
        to_json(draft)?,
        until_t
    )
    .execute(&mut *tx)
    .await?
    .rows_affected()
        == 1;
    let mut events = Vec::new();
    if stored {
        events.push(SseEvent::DraftUpdated(draft.clone()));
    }
    let working = stored && draft.status == DraftStatus::Working;
    if working {
        sqlx::query!(
            "UPDATE jobs SET lease_until = now() + make_interval(secs => $2) WHERE id = $1",
            job.id,
            EXTRACT_LEASE.as_secs_f64()
        )
        .execute(&mut *tx)
        .await?;
    } else {
        jobs::complete(&mut tx, &[job.id]).await?;
        // More reports may have come in while this draft was open.
        if draft.status == DraftStatus::Nothing {
            events.extend(open_if_due(&mut tx, job.run_id, draft.incident_id).await?);
        }
    }
    if stored && !working {
        audit_as(&mut tx, job.run_id, "agents", "proposal", proposal(draft)).await?;
    }
    hub::append(&mut tx, job.run_id, &events).await?;
    tx.commit().await?;
    state.hub.notify(job.run_id);
    state.jobs_ready.notify_waiters();
    if stored && !working {
        count_draft(draft.status);
    }
    Ok(working)
}

/// What the audit log keeps of a finished draft. The log outlives the run, so it holds the hash of the
/// words and not the words: a copy of the draft can be held against it.
fn proposal(draft: &Draft) -> serde_json::Value {
    let steps: Vec<DraftStepKind> = draft.steps.iter().map(|step| step.kind).collect();
    serde_json::json!({
        "draft_id": draft.id, "incident_id": draft.incident_id, "status": draft.status,
        "author": draft.author, "model": draft.model, "steps": steps, "team": draft.team,
        "cited": cited(draft), "summary_sha256": summary_sha256(draft),
    })
}

fn cited(draft: &Draft) -> Vec<Uuid> {
    let reports = draft.reports.iter().filter(|r| r.quote.is_some());
    reports.map(|r| r.message_id).collect()
}

fn summary_sha256(draft: &Draft) -> Option<String> {
    draft
        .summary
        .as_deref()
        .map(|text| hex::encode(Sha256::digest(text)))
}

fn count_draft(status: DraftStatus) {
    let status = match status {
        DraftStatus::Working => "working",
        DraftStatus::Ready => "ready",
        DraftStatus::Approved => "approved",
        DraftStatus::Dismissed => "dismissed",
        DraftStatus::Nothing => "nothing",
    };
    metrics::counter!("siaga_drafts_total", "status" => status).increment(1);
}

/// Closes the draft of a job that keeps failing, and ends the job with it, so the draft does not stay
/// in the works for ever and hold up the incident's next one. Its reports count as read: they would
/// open the same failing draft again.
pub async fn give_up(state: &SharedState, job: &Job) -> AppResult<()> {
    let row = sqlx::query!(
        "SELECT d.body, m.t
           FROM messages m
           JOIN incident_messages im ON im.message_id = m.id
           JOIN drafts d ON d.incident_id = im.incident_id AND d.status = 'working'
          WHERE m.id = $1",
        job.message_id
    )
    .fetch_optional(&state.pool)
    .await?;
    let Some(row) = row else { return Ok(()) };
    let mut draft = from_json(row.body)?;
    note(
        &mut draft,
        DraftStepKind::Nothing,
        "This draft could not be finished. Its reports are in the queue.",
    );
    draft.status = DraftStatus::Nothing;
    save(state, job, &draft, Some(row.t)).await?;
    Ok(())
}

/// Whether a person's answer changes the draft: `false` for the same answer again, an error when it
/// comes too early or somebody else was faster.
fn changes(draft: &Draft, decision: DraftDecision) -> AppResult<bool> {
    match (draft.status, decision) {
        (DraftStatus::Ready, _) => Ok(true),
        (DraftStatus::Approved, DraftDecision::Approve { role }) if draft.team == Some(role) => Ok(false),
        (DraftStatus::Dismissed, DraftDecision::Dismiss {}) => Ok(false),
        (DraftStatus::Approved | DraftStatus::Dismissed, _) => {
            Err(AppError::conflict("the draft has been decided already"))
        }
        (DraftStatus::Working | DraftStatus::Nothing, _) => {
            Err(AppError::conflict("the draft has nothing to decide"))
        }
    }
}

/// Adds a person's answer to the agents' record, and takes the agents off duty once it proves that too
/// many of their drafts need a correction. Returns the event for the caller to append with its own.
/// This takes the run row, so it comes right before `hub::append`.
async fn measure(conn: &mut PgConnection, run_id: Uuid, kept: bool) -> AppResult<SseEvent> {
    sqlx::query!(
        "UPDATE runs SET agents_decided = agents_decided + 1, agents_corrected = agents_corrected + $2
          WHERE id = $1",
        run_id,
        i32::from(!kept)
    )
    .execute(&mut *conn)
    .await?;
    let mut run = run::load(&mut *conn, run_id, false).await?;
    let record = run.agents();
    if record.on_duty && agent::too_many_corrections(record.corrected, record.decided) {
        sqlx::query!("UPDATE runs SET agents_on_duty = false WHERE id = $1", run_id)
            .execute(&mut *conn)
            .await?;
        run.agents_on_duty = false;
        let evidence = serde_json::json!(run.agents());
        audit_as(conn, run_id, "guardrail", "agents", evidence).await?;
        metrics::counter!("siaga_agents_off_duty_total").increment(1);
        tracing::info!(%run_id, record.decided, record.corrected, "the agents are off duty");
    }
    Ok(SseEvent::RunState(run.run_state()))
}

/// Stores a person's answer to a draft. An approval assigns every cited report to the team they
/// chose, except those somebody has assigned or corrected meanwhile.
pub async fn decide(state: &SharedState, id: Uuid, decision: DraftDecision) -> AppResult<Draft> {
    let mut tx = state.pool.begin().await?;
    let row = sqlx::query!(
        "SELECT d.run_id, d.incident_id, d.body
           FROM drafts d JOIN runs r ON r.id = d.run_id AND r.expires_at > now()
          WHERE d.id = $1 FOR KEY SHARE OF r",
        id
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("draft"))?;
    let draft = from_json(row.body)?;
    if !changes(&draft, decision)? {
        return Ok(draft);
    }
    state.limits.check_action(row.run_id)?;
    let cited = cited(&draft);
    let incidents = sqlx::query_scalar!(
        "SELECT id FROM incidents
          WHERE id = $1 OR id IN (SELECT incident_id FROM incident_messages WHERE message_id = ANY ($2))
          ORDER BY id FOR NO KEY UPDATE",
        row.incident_id,
        &cited
    )
    .fetch_all(&mut *tx)
    .await?;
    let body = sqlx::query_scalar!("SELECT body FROM drafts WHERE id = $1 FOR UPDATE", id)
        .fetch_one(&mut *tx)
        .await?;
    let mut draft = from_json(body)?;
    if !changes(&draft, decision)? {
        return Ok(draft);
    }

    // With an objection the agents asked for a decision themselves.
    let measured = draft.author == Some(DraftAuthor::Agent) && draft.objection.is_none();
    let kept = matches!(decision, DraftDecision::Approve { role } if draft.team == Some(role));
    let mut events = Vec::new();
    let mut assigned = 0;
    let by = person::current().map_or(String::new(), |name| format!(" by {name}"));
    match decision {
        DraftDecision::Approve { role } => {
            let open = sqlx::query_scalar!(
                r#"SELECT u.id AS "id!" FROM UNNEST($1::uuid[]) WITH ORDINALITY AS u(id, n)
                    WHERE NOT EXISTS (SELECT 1 FROM actions a WHERE a.message_id = u.id
                                         AND a.action IN ('assign', 'wrong_class'))
                    ORDER BY u.n"#,
                &cited
            )
            .fetch_all(&mut *tx)
            .await?;
            for message_id in open {
                // `teams::assigned` finds the draft by this key.
                let key = format!("draft:{id}:{message_id}");
                let request = ActionRequest::Assign { role };
                if let Some(action) = insert_action(&mut tx, row.run_id, message_id, &key, &request).await? {
                    assigned += 1;
                    events.push(SseEvent::ActionApplied(action));
                }
            }
            let run = run::load(&mut *tx, row.run_id, false).await?;
            let thresholds = run::thresholds(run::entry(state, &run)?.gate.as_ref(), run.alpha());
            for incident in incidents {
                refresh_open_urgent(&mut tx, row.run_id, Some(incident), &thresholds).await?;
                let stored = stored_incident(&mut tx, row.run_id, incident).await?;
                events.extend(stored.map(SseEvent::IncidentUpserted));
            }
            let (n, team) = (counted(assigned), team_name(role));
            let text = format!("Approved{by}: {n} assigned to the {team} team.");
            note(&mut draft, DraftStepKind::Approved, text);
            draft.team = Some(role);
            draft.status = DraftStatus::Approved;
        }
        DraftDecision::Dismiss {} => {
            note(&mut draft, DraftStepKind::Dismissed, format!("Dismissed{by}."));
            draft.status = DraftStatus::Dismissed;
        }
    }
    draft.decided_at = Some(Utc::now());
    sqlx::query!("UPDATE drafts SET body = $2 WHERE id = $1", id, to_json(&draft)?)
        .execute(&mut *tx)
        .await?;
    events.push(SseEvent::DraftUpdated(draft.clone()));
    // The reports this draft left out may be due for the next one.
    events.extend(open_if_due(&mut tx, row.run_id, row.incident_id).await?);
    audit(
        &mut tx,
        row.run_id,
        "draft",
        serde_json::json!({
            "draft_id": id, "answer": decision, "assigned": assigned, "summary_sha256": summary_sha256(&draft),
        }),
    )
    .await?;
    if measured {
        events.push(measure(&mut tx, row.run_id, kept).await?);
    }
    hub::append(&mut tx, row.run_id, &events).await?;
    tx.commit().await?;
    state.hub.notify(row.run_id);
    state.jobs_ready.notify_waiters();
    count_draft(draft.status);
    metrics::counter!("siaga_actions_total", "action" => "assign").increment(assigned as u64);
    Ok(draft)
}
