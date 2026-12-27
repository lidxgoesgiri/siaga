//! `contracts/schemas/api/`: request and response bodies of the HTTP API (see `contracts/openapi.yaml`).

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::common::{Alpha, ClassProbabilities, EventId, EventKind, HumaidClass, Probability, Timestamp};
use crate::shared::{AlphaOption, Card, Receipt};
use crate::sse::{
    ActionApplied, ActionKind, AgentsRecord, DemoRole, Draft, Incident, LlmMode, LlmState, RunStatus,
};

/// Body of every error response (`api/error`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ApiError {
    pub code: ErrorCode,
    pub message: String,
    /// Same value as the `X-Request-Id` response header.
    pub request_id: String,
    /// Same value as the `Retry-After` header when there is one.
    pub retry_after_s: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    BadRequest,
    Unauthorized,
    NotFound,
    Conflict,
    PayloadTooLarge,
    Unprocessable,
    RateLimited,
    TooManyRuns,
    Unavailable,
    Internal,
}

impl ErrorCode {
    /// The HTTP status `contracts/openapi.yaml` pairs with this code.
    pub fn http_status(self) -> u16 {
        match self {
            ErrorCode::BadRequest => 400,
            ErrorCode::Unauthorized => 401,
            ErrorCode::NotFound => 404,
            ErrorCode::Conflict => 409,
            ErrorCode::PayloadTooLarge => 413,
            ErrorCode::Unprocessable => 422,
            ErrorCode::RateLimited | ErrorCode::TooManyRuns => 429,
            ErrorCode::Unavailable => 503,
            ErrorCode::Internal => 500,
        }
    }
}

/// `GET /healthz` (`api/health`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Health {
    pub status: HealthStatus,
    pub version: String,
    /// Git commit the server was built from, when known.
    pub commit: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HealthStatus {
    Ok,
}

/// `GET /readyz` (`api/ready`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Ready {
    pub status: ReadyStatus,
    pub checks: ReadyChecks,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReadyStatus {
    Ready,
    NotReady,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ReadyChecks {
    pub database: CheckStatus,
    pub model: CheckStatus,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CheckStatus {
    Ok,
    Fail,
}

/// `GET /v1/events` (`api/event-list`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EventList {
    pub events: Vec<EventSummary>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EventSummary {
    pub id: EventId,
    pub name: String,
    pub year: u16,
    pub kind: EventKind,
    pub n_messages: u64,
    pub n_p0: u64,
    /// Length of the event in event time.
    pub duration_s: f64,
    pub model_id: String,
    pub alpha_options: Vec<AlphaOption>,
}

/// A replay run (`api/run`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Run {
    pub id: Uuid,
    pub event: EventId,
    pub event_name: String,
    pub status: RunStatus,
    pub speed: f64,
    pub progress: Probability,
    pub alpha: Alpha,
    pub alpha_options: Vec<AlphaOption>,
    pub llm: LlmState,
    pub model_id: String,
    pub model_version: String,
    pub calibration_version: String,
    pub audit_rate: Probability,
    pub audit_seed: u64,
    pub created_at: Timestamp,
    /// Runs are deleted 24 hours after creation.
    pub expires_at: Timestamp,
    /// The shift-response guardrail: on an alarm the server moves the run to the next certified
    /// alpha below. Absent in recordings made before it existed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auto_guardrail: Option<bool>,
    /// What people made of the agents' drafts. Absent in recordings made before it existed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agents: Option<AgentsRecord>,
    /// Key of the run's report link (`POST /v1/reports/{report_key}`): it adds a report to the run
    /// and opens nothing. Absent in recordings made before it existed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub report_key: Option<Uuid>,
    /// Keys of the teams' pages (`GET /v1/teams/{team_key}`). Absent in recordings made before they
    /// existed, and for a person who can only look.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub team_keys: Option<TeamKeys>,
    /// Where the towns of an `own_messages` run are looked up; absent without a country.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub country: Option<String>,
}

/// One key per team: it opens that team's page of the run and nothing else.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TeamKeys {
    pub sar: Uuid,
    pub medical: Uuid,
    pub logistics: Uuid,
}

/// `GET /v1/runs` (`api/run-list`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RunList {
    pub runs: Vec<Run>,
}

/// `POST /v1/runs` (`api/run-create`). Absent fields take the schema defaults.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RunCreate {
    pub event: EventId,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub speed: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alpha: Option<Alpha>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start_paused: Option<bool>,
    /// Where the messages of an `own_messages` run come from (ISO 3166-1 alpha-2).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub country: Option<String>,
}

impl RunCreate {
    pub const DEFAULT_SPEED: f64 = 60.0;
    pub const DEFAULT_ALPHA: Alpha = Alpha::Five;

    pub fn speed_or_default(&self) -> f64 {
        self.speed.unwrap_or(Self::DEFAULT_SPEED)
    }

    pub fn start_paused_or_default(&self) -> bool {
        self.start_paused.unwrap_or(false)
    }
}

/// `PUT /v1/runs/{run_id}/speed` (`api/run-speed`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SetSpeed {
    pub speed: f64,
}

/// `PUT /v1/runs/{run_id}/alpha` (`api/run-alpha`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SetAlpha {
    pub alpha: Alpha,
}

/// `PUT /v1/runs/{run_id}/guardrail` (`api/run-guardrail`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SetGuardrail {
    /// Let the server tighten alpha on an alarm.
    pub auto: bool,
}

/// `PUT /v1/runs/{run_id}/llm` (`api/run-llm`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SetLlm {
    pub mode: LlmMode,
}

/// `GET /v1/runs/{run_id}/summary`: one page of cards below the line (`api/summary-page`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SummaryPage {
    pub items: Vec<Card>,
    /// Matching cards across all pages.
    pub total: u64,
    pub next_cursor: Option<String>,
}

/// `GET /v1/runs/{run_id}/incidents` (`api/incident-list`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct IncidentList {
    pub incidents: Vec<Incident>,
}

/// `GET /v1/runs/{run_id}/drafts` (`api/draft-list`), newest first.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DraftList {
    pub drafts: Vec<Draft>,
}

/// `POST /v1/drafts/{draft_id}/decision` (`api/draft-decision`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "decision", rename_all = "snake_case", deny_unknown_fields)]
pub enum DraftDecision {
    /// Assigns every cited report to `role`, which may be another team than the drafted one.
    Approve {
        role: DemoRole,
    },
    Dismiss {},
}

/// `GET /v1/teams/{team_key}` (`api/team-board`): what the desk has assigned to one team.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TeamBoard {
    pub team: DemoRole,
    pub event_name: String,
    /// The run replays a past disaster, so nobody waits for help.
    pub replay: bool,
    /// False once the run has stopped. The team can still answer then.
    pub open: bool,
    /// Newest first.
    pub assignments: Vec<Assignment>,
}

/// One job of a team: an approved draft with its reports, or one report assigned by hand.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Assignment {
    /// The assignment's own id, for the team's answer. No other route knows it.
    pub id: Uuid,
    pub assigned_at: Timestamp,
    /// The summary of the draft; null for a report assigned by hand.
    pub instruction: Option<String>,
    pub place: Option<String>,
    /// The texts of the reports, in the order they were sent.
    pub reports: Vec<String>,
    pub state: AssignmentState,
    /// When the team said so; null while it is new.
    pub state_at: Option<Timestamp>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AssignmentState {
    /// The team has not answered.
    New,
    Taken,
    Finished,
}

/// `POST /v1/reports/{report_key}` and the answer to its question (`api/report-receipt`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ReportReceipt {
    /// Names the report in an answer; the id of no message.
    pub report: Uuid,
    /// The town the map puts it at, null when the text names none.
    pub place: Option<String>,
}

/// `POST /v1/teams/{team_key}/assignments/{assignment_id}` (`api/assignment-update`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "snake_case", deny_unknown_fields)]
pub enum AssignmentUpdate {
    Taken {},
    /// `Taken` after it takes this back.
    Finished {},
}

/// `GET /v1/messages/{message_id}` (`api/message-detail`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MessageDetail {
    pub card: Card,
    pub receipt: Receipt,
    pub probs: ClassProbabilities,
    pub run_id: Uuid,
    pub source: String,
    pub external_id: Option<String>,
    pub sent_at: Timestamp,
    /// Every action on this message, oldest first.
    pub actions: Vec<ActionApplied>,
}

/// `POST /v1/messages/{message_id}/actions` (`api/action-request`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub enum ActionRequest {
    Acknowledge {},
    Assign { role: DemoRole },
    WrongClass { class: HumaidClass },
}

impl ActionRequest {
    pub fn kind(&self) -> ActionKind {
        match self {
            ActionRequest::Acknowledge {} => ActionKind::Acknowledge,
            ActionRequest::Assign { .. } => ActionKind::Assign,
            ActionRequest::WrongClass { .. } => ActionKind::WrongClass,
        }
    }
}

/// `POST /v1/messages`: one message or a batch of up to 500 (`api/ingest-request`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum IngestRequest {
    Batch(IngestBatch),
    One(IngestMessage),
}

impl IngestRequest {
    pub fn into_messages(self) -> Vec<IngestMessage> {
        match self {
            IngestRequest::Batch(batch) => batch.messages,
            IngestRequest::One(message) => vec![message],
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct IngestBatch {
    pub messages: Vec<IngestMessage>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct IngestMessage {
    pub run_id: Uuid,
    pub source: String,
    /// Sender's own id; (source, external_id) deduplicates retries.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub external_id: Option<String>,
    pub text: String,
    pub sent_at: Timestamp,
}

/// `202` answer to `POST /v1/messages` and `POST /v1/runs/{run_id}/import` (`api/ingest-accepted`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct IngestAccepted {
    pub accepted: u64,
    pub duplicates: u64,
    /// Message ids in request order; a duplicate gets the id of the message it repeats.
    pub ids: Vec<Uuid>,
}

/// `POST /v1/runs/{run_id}/messages`: a message typed into the console (`api/try-message`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TryMessage {
    pub text: String,
}

/// `POST /v1/runs/{run_id}/import`: a list of the visitor's own messages (`api/run-import`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RunImport {
    pub messages: Vec<String>,
}

/// `202` answer to `POST /v1/runs/{run_id}/messages` (`api/try-message-accepted`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TryMessageAccepted {
    pub id: Uuid,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn action_request_is_tagged_by_action() {
        let ack: ActionRequest = serde_json::from_str(r#"{"action":"acknowledge"}"#).expect("acknowledge");
        assert_eq!(ack, ActionRequest::Acknowledge {});
        assert_eq!(
            serde_json::to_string(&ack).expect("serialise"),
            r#"{"action":"acknowledge"}"#
        );
        let assign: ActionRequest =
            serde_json::from_str(r#"{"action":"assign","role":"medical"}"#).expect("assign");
        assert_eq!(assign.kind(), ActionKind::Assign);
        assert!(serde_json::from_str::<ActionRequest>(r#"{"action":"assign"}"#).is_err());
        assert!(serde_json::from_str::<ActionRequest>(r#"{"action":"acknowledge","role":"sar"}"#).is_err());
    }

    #[test]
    fn ingest_request_accepts_one_or_a_batch() {
        let one = r#"{"run_id":"01a2456e-824e-7000-8000-000000000001","source":"sms","text":"help","sent_at":"2026-12-05T09:00:00Z"}"#;
        let parsed: IngestRequest = serde_json::from_str(one).expect("one");
        assert!(matches!(parsed, IngestRequest::One(_)));
        let batch = format!(r#"{{"messages":[{one},{one}]}}"#);
        let parsed: IngestRequest = serde_json::from_str(&batch).expect("batch");
        assert_eq!(parsed.into_messages().len(), 2);
        assert!(serde_json::from_str::<IngestRequest>(r#"{"messages":[],"text":"x"}"#).is_err());
    }

    #[test]
    fn run_create_defaults() {
        let create: RunCreate = serde_json::from_str(r#"{"event":"hurricane_harvey_2017"}"#).expect("parse");
        assert_eq!(create.speed_or_default(), 60.0);
        assert!(!create.start_paused_or_default());
        assert_eq!(
            serde_json::to_string(&create).expect("serialise"),
            r#"{"event":"hurricane_harvey_2017"}"#
        );
    }
}
