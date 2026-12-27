//! `contracts/schemas/sse/`: the events of `GET /v1/runs/{run_id}/stream` (see `contracts/asyncapi.yaml`).
//!
//! On the wire each event is an SSE frame `id: <n>`, `event: <name>`, `data: <payload JSON>`. A recorded
//! run (`*.ndjson`) stores the same frame as one JSON line: [`SseEnvelope`].

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::common::{Alpha, ClassCounts, HumaidClass, Origin, Probability, ScoreName, Timestamp};
use crate::shared::{Card, Extraction, ExtractionStatus, GuaranteeState, Need, Receipt, Urgency};

/// `action.applied`: an operator or a team acted on a card.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ActionApplied {
    pub id: Uuid,
    pub message_id: Uuid,
    pub action: ActionKind,
    /// The team of `assign`, `take` and `finish`, null otherwise.
    pub role: Option<DemoRole>,
    /// Set for `wrong_class` (the class the operator chose), null otherwise.
    pub class: Option<HumaidClass>,
    pub at: Timestamp,
    /// The person who acted, on a server with a sign-in in front of it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub by: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ActionKind {
    Acknowledge,
    Assign,
    WrongClass,
    /// The team it was assigned to says on its page that it goes, and that it is done.
    Take,
    Finish,
}

/// Demo teams a card can be assigned to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DemoRole {
    Sar,
    Medical,
    Logistics,
}

/// `run.state`: the playback or the record of the agents changed.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RunState {
    pub status: RunStatus,
    /// Replay speed as a multiple of event time, 1 to 600.
    pub speed: f64,
    pub progress: Probability,
    /// Absent in recordings made before it existed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agents: Option<AgentsRecord>,
}

/// What people made of the agents' drafts in a run. Drafts by rules do not count, nor do drafts that
/// waited with the reviewer's objection.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AgentsRecord {
    /// `false` once the record proves that more than one in four of their drafts needs a
    /// correction: rules draft from then on, until a person calls the agents back.
    pub on_duty: bool,
    /// Drafts that a person has decided since the run began or the agents were called back.
    pub decided: u64,
    /// Of those, the ones dismissed or sent to another team.
    pub corrected: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RunStatus {
    Playing,
    Paused,
    Stopped,
}

/// `queue.snapshot`: the full queue, sent on connect and after an alpha change.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct QueueSnapshot {
    pub alpha: Alpha,
    /// The queue: passed, promoted, holding a word of distress, or acted on. Likely requests for
    /// help first, then most urgent first.
    pub cards: Vec<Card>,
    /// Cards drawn for the audit sample from below the line.
    pub audit: Vec<Card>,
    /// Counts of everything outside the queue.
    pub summary: QueueSummary,
    pub decided: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct QueueSummary {
    pub total: u64,
    pub by_class: ClassCounts,
}

/// `message.decided`: the gate scored a message.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MessageDecided {
    pub id: Uuid,
    pub text: String,
    pub t: f64,
    pub received_at: Timestamp,
    pub s0: Probability,
    pub s1: Probability,
    pub g: f64,
    pub passed: bool,
    pub class: HumaidClass,
    pub origin: Origin,
    pub audit: bool,
    pub receipt: Receipt,
    /// As in [`Card::distress_word`].
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub distress_word: Option<String>,
}

/// `message.answered`: the person who sent a report said where they are. The answer stands on the card.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MessageAnswered {
    pub id: Uuid,
    /// The whole text: the report, and each answer on a line of its own.
    pub text: String,
}

/// `extraction.done`: the LLM extraction for a message finished (or failed).
///
/// The schema repeats the [`Extraction`] fields next to `id` and `promoted`;
/// [`ExtractionDone::new`] and [`ExtractionDone::extraction`] convert between the two.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ExtractionDone {
    pub id: Uuid,
    pub status: ExtractionStatus,
    pub needs: Vec<Need>,
    pub location: Option<String>,
    pub people: Option<u64>,
    pub urgency: Option<Urgency>,
    pub contact: Option<bool>,
    pub summary: Option<String>,
    pub origin: Origin,
    pub model: Option<String>,
    /// The extraction moved this message from below the line into the queue.
    pub promoted: bool,
}

impl ExtractionDone {
    pub fn new(id: Uuid, extraction: Extraction, promoted: bool) -> Self {
        let Extraction {
            status,
            needs,
            location,
            people,
            urgency,
            contact,
            summary,
            origin,
            model,
        } = extraction;
        Self {
            id,
            status,
            needs,
            location,
            people,
            urgency,
            contact,
            summary,
            origin,
            model,
            promoted,
        }
    }

    pub fn extraction(&self) -> Extraction {
        Extraction {
            status: self.status,
            needs: self.needs.clone(),
            location: self.location.clone(),
            people: self.people,
            urgency: self.urgency,
            contact: self.contact,
            summary: self.summary.clone(),
            origin: self.origin,
            model: self.model.clone(),
        }
    }
}

/// `incident.upserted`: a cluster of nearby urgent messages was created or grew.
/// Also the item type of `GET /v1/runs/{run_id}/incidents`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Incident {
    pub id: Uuid,
    pub lat: f64,
    pub lon: f64,
    pub place: Option<String>,
    pub count: u64,
    pub priority: IncidentPriority,
    pub open_urgent: u64,
    pub message_ids: Vec<Uuid>,
    pub first_at: Timestamp,
    pub last_at: Timestamp,
}

/// Payload of `incident.upserted`.
pub type IncidentUpserted = Incident;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum IncidentPriority {
    Urgent,
    Normal,
}

/// `guarantee.updated`: the guarantee panel changed.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct GuaranteeUpdated {
    pub alpha: Alpha,
    pub delta: f64,
    /// The s0 guarantee, then the s1 guarantee.
    pub guarantees: [GuaranteeState; 2],
    pub decided: u64,
    pub queued: u64,
    pub promoted: u64,
    pub audited: u64,
    /// Share of decided messages in the queue; null before the first decision.
    pub read_share: Option<f64>,
    /// Messages whose label is a dispatcher's correction ("wrong class"), which replaces the
    /// dataset label in the running miss rates. Absent in recordings made before it existed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub corrections: Option<u64>,
    /// Absent while no label calls a message urgent, and in recordings made before it existed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reading: Option<Reading>,
}

/// How many messages a person reads to meet nine in ten of those the labels call urgent so far.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Reading {
    /// Reading the queue from the top. Null when it holds fewer than nine in ten of them.
    pub from_top: Option<u64>,
    /// Reading every message in the order they came.
    pub in_order: u64,
}

/// `guardrail.tightened`: the running miss rate of an active guarantee rose above alpha with
/// evidence (its anytime-valid lower bound), so the server moved the run to the next certified
/// alpha below. It only ever tightens.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct GuardrailTightened {
    /// The guarantee in alarm.
    pub score: ScoreName,
    pub from: Alpha,
    pub to: Alpha,
    /// The evidence at the old alpha.
    pub running_n: u64,
    pub running_missed: u64,
    pub fnr_lcb: f64,
    pub at: Timestamp,
}

/// `draft.updated`: one assignment the incident agent drafts from the reports of one place, for a
/// person to approve or dismiss. Every event carries the whole draft.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Draft {
    pub id: Uuid,
    pub incident_id: Uuid,
    /// The place of the incident, or a more exact one that a cited report names.
    pub place: String,
    pub status: DraftStatus,
    /// Who wrote the draft; null until there is one.
    pub author: Option<DraftAuthor>,
    /// LLM model id of the last answer; null when no model answered.
    pub model: Option<String>,
    /// Live when at least one answer was asked for this draft, otherwise cache.
    pub origin: Option<Origin>,
    /// The team the draft would send; once approved, the team the dispatcher sent.
    pub team: Option<DemoRole>,
    pub summary: Option<String>,
    pub needs: Vec<Need>,
    pub people: Option<u64>,
    /// What the reviewer has against the draft that waits here: the person decides. Missing when it
    /// agreed, when no reviewer answered and when rules wrote the draft.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub objection: Option<String>,
    /// Every report the agent read; the steps number them by their place in this list, from 1.
    pub reports: Vec<DraftReport>,
    pub steps: Vec<DraftStep>,
    pub created_at: Timestamp,
    pub decided_at: Option<Timestamp>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DraftStatus {
    /// The agent is still reading.
    Working,
    /// Waits for a person.
    Ready,
    Approved,
    Dismissed,
    /// The reports ask for no team, so there is nothing to decide.
    Nothing,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DraftAuthor {
    /// A language model wrote it and plain code checked it.
    Agent,
    /// The classifier's urgent reports and a word list.
    Rules,
}

/// One report the agent read.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DraftReport {
    pub message_id: Uuid,
    pub found: DraftFound,
    /// The words the draft cites it for; null when the draft does not cite it.
    pub quote: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DraftFound {
    /// The map put it at this place.
    Incident,
    /// One of the agent's searches found it.
    Search,
}

/// One line of a draft's trace.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DraftStep {
    pub at: Timestamp,
    pub kind: DraftStepKind,
    pub text: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DraftStepKind {
    /// The writing agent.
    Read,
    Search,
    Draft,
    Nothing,
    /// Plain code: something in the draft does not hold, or there is nothing to send back.
    SentBack,
    Checked,
    /// The reviewing agent, about a draft that passed the check.
    Objected,
    Agreed,
    /// Drafted without the model.
    Rules,
    /// The dispatcher.
    Approved,
    Dismissed,
    /// The team, on its page.
    Taken,
    Finished,
}

/// `llm.state`: the extraction LLM went up or down.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LlmState {
    pub mode: LlmMode,
    pub breaker: Breaker,
    /// Why the breaker is open; null while it is closed.
    pub reason: Option<BreakerReason>,
    pub quota_left: Option<u64>,
    pub resets_at: Option<Timestamp>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LlmMode {
    On,
    SimulatedDown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Breaker {
    Closed,
    Open,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BreakerReason {
    Simulated,
    Quota,
    Errors,
    Auth,
}

/// One stream event: its SSE `event` name and its `data` payload.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "event", content = "data")]
pub enum SseEvent {
    #[serde(rename = "run.state")]
    RunState(RunState),
    #[serde(rename = "queue.snapshot")]
    QueueSnapshot(QueueSnapshot),
    #[serde(rename = "message.decided")]
    MessageDecided(MessageDecided),
    #[serde(rename = "extraction.done")]
    ExtractionDone(ExtractionDone),
    #[serde(rename = "incident.upserted")]
    IncidentUpserted(Incident),
    #[serde(rename = "guarantee.updated")]
    GuaranteeUpdated(GuaranteeUpdated),
    #[serde(rename = "llm.state")]
    LlmState(LlmState),
    #[serde(rename = "action.applied")]
    ActionApplied(ActionApplied),
    #[serde(rename = "guardrail.tightened")]
    GuardrailTightened(GuardrailTightened),
    #[serde(rename = "draft.updated")]
    DraftUpdated(Draft),
    #[serde(rename = "message.answered")]
    MessageAnswered(MessageAnswered),
}

impl SseEvent {
    /// Every event name, in the order of `sse/envelope.schema.json`.
    pub const NAMES: [&'static str; 11] = [
        "run.state",
        "queue.snapshot",
        "message.decided",
        "extraction.done",
        "incident.upserted",
        "guarantee.updated",
        "llm.state",
        "action.applied",
        "guardrail.tightened",
        "draft.updated",
        "message.answered",
    ];

    /// The SSE `event:` field.
    pub fn name(&self) -> &'static str {
        match self {
            SseEvent::RunState(_) => "run.state",
            SseEvent::QueueSnapshot(_) => "queue.snapshot",
            SseEvent::MessageDecided(_) => "message.decided",
            SseEvent::ExtractionDone(_) => "extraction.done",
            SseEvent::IncidentUpserted(_) => "incident.upserted",
            SseEvent::GuaranteeUpdated(_) => "guarantee.updated",
            SseEvent::LlmState(_) => "llm.state",
            SseEvent::ActionApplied(_) => "action.applied",
            SseEvent::GuardrailTightened(_) => "guardrail.tightened",
            SseEvent::DraftUpdated(_) => "draft.updated",
            SseEvent::MessageAnswered(_) => "message.answered",
        }
    }

    /// The SSE `data:` field: the payload as one line of JSON.
    pub fn data_json(&self) -> serde_json::Result<String> {
        match self {
            SseEvent::RunState(p) => serde_json::to_string(p),
            SseEvent::QueueSnapshot(p) => serde_json::to_string(p),
            SseEvent::MessageDecided(p) => serde_json::to_string(p),
            SseEvent::ExtractionDone(p) => serde_json::to_string(p),
            SseEvent::IncidentUpserted(p) => serde_json::to_string(p),
            SseEvent::GuaranteeUpdated(p) => serde_json::to_string(p),
            SseEvent::LlmState(p) => serde_json::to_string(p),
            SseEvent::ActionApplied(p) => serde_json::to_string(p),
            SseEvent::GuardrailTightened(p) => serde_json::to_string(p),
            SseEvent::DraftUpdated(p) => serde_json::to_string(p),
            SseEvent::MessageAnswered(p) => serde_json::to_string(p),
        }
    }
}

/// One stream event with its sequence number: a line of a recorded run (`sse/envelope`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SseEnvelope {
    /// The SSE `id:` field; increases by one per event in the run log. The four state events a
    /// stream starts with carry the run's latest id without being logged, so they repeat it.
    pub id: u64,
    #[serde(flatten)]
    pub event: SseEvent,
    /// Milliseconds since the recording started; only present in recordings.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at_ms: Option<f64>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn envelope_round_trips_with_flattened_event() {
        let line = r#"{"id":3,"event":"run.state","data":{"status":"paused","speed":60,"progress":0.25},"at_ms":1500}"#;
        let envelope: SseEnvelope = serde_json::from_str(line).expect("parse envelope");
        assert_eq!(envelope.id, 3);
        assert_eq!(envelope.event.name(), "run.state");
        assert_eq!(envelope.at_ms, Some(1500.0));
        let SseEvent::RunState(state) = &envelope.event else {
            panic!("expected run.state, got {}", envelope.event.name());
        };
        assert_eq!(state.status, RunStatus::Paused);
        assert_eq!(
            envelope.event.data_json().expect("data"),
            r#"{"status":"paused","speed":60.0,"progress":0.25}"#
        );

        let back: serde_json::Value = serde_json::to_value(&envelope).expect("serialise");
        let original: serde_json::Value = serde_json::from_str(line).expect("parse value");
        assert_eq!(back["event"], original["event"]);
        assert_eq!(back["data"]["status"], original["data"]["status"]);
    }

    #[test]
    fn envelope_rejects_a_payload_of_the_wrong_event() {
        let line = r#"{"id":1,"event":"llm.state","data":{"status":"paused","speed":60,"progress":0.25}}"#;
        assert!(serde_json::from_str::<SseEnvelope>(line).is_err());
    }

    #[test]
    fn names_match_serde() {
        let state = SseEvent::LlmState(LlmState {
            mode: LlmMode::SimulatedDown,
            breaker: Breaker::Open,
            reason: Some(BreakerReason::Simulated),
            quota_left: None,
            resets_at: None,
        });
        let value = serde_json::to_value(&state).expect("serialise");
        assert_eq!(value["event"], state.name());
        assert!(SseEvent::NAMES.contains(&state.name()));
    }
}
