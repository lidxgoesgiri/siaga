//! `contracts/schemas/shared/`: objects that appear inside several API and SSE payloads.

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::common::{Alpha, HumaidClass, Origin, Probability, ScoreName, Timestamp};
use crate::sse::ActionApplied;

/// One threshold from the Clopper–Pearson scan for one score at one alpha
/// (`shared/calibration-entry`). `k`, `tau` and `ucb` are null when the score is not certifiable.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CalibrationEntry {
    pub score: ScoreName,
    pub alpha: Alpha,
    /// Error budget for this score: the overall delta split in two (0.025 for delta 0.05).
    pub delta: f64,
    /// Calibration positives for this score.
    pub n: u64,
    /// Positives below tau at the chosen threshold.
    pub k: Option<u64>,
    pub tau: Option<f64>,
    pub ucb: Option<f64>,
    pub certifiable: bool,
    pub reason: Option<String>,
    /// Share of calibration messages at or above tau for this score alone.
    pub read_share: Option<f64>,
}

/// What the alpha dial can offer for one alpha (`shared/alpha-option`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AlphaOption {
    pub alpha: Alpha,
    /// False when neither guarantee is certifiable at this alpha; `reason` then says why.
    pub selectable: bool,
    pub reason: Option<String>,
    /// The s0 entry, then the s1 entry.
    pub entries: [CalibrationEntry; 2],
}

/// A message in the queue as the console shows it (`shared/card`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Card {
    pub id: Uuid,
    pub text: String,
    /// Seconds since the start of the event, in event time.
    pub t: f64,
    pub received_at: Timestamp,
    pub s0: Probability,
    pub s1: Probability,
    /// Gate value max(s0/tau0, s1/tau1) over the certified guarantees; passed iff g >= 1.
    pub g: f64,
    pub passed: bool,
    /// Below the line but promoted by the LLM extraction (never the other way round).
    pub promoted: bool,
    pub class: HumaidClass,
    pub origin: Origin,
    /// Drawn for the audit sample.
    pub audit: bool,
    pub extraction: Option<Extraction>,
    pub incident_id: Option<Uuid>,
    /// The latest operator action on this message.
    pub action: Option<ActionApplied>,
    /// The first word of distress in the text: it alone puts the message in the queue, and makes
    /// it likely urgent unless it is a replayed post.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub distress_word: Option<String>,
}

/// Structured fields the LLM extracted from a message (`shared/extraction`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Extraction {
    pub status: ExtractionStatus,
    pub needs: Vec<Need>,
    pub location: Option<String>,
    pub people: Option<u64>,
    pub urgency: Option<Urgency>,
    /// Whether the message contains contact details (masked before display).
    pub contact: Option<bool>,
    pub summary: Option<String>,
    pub origin: Origin,
    /// Model id that answered, as its provider reports it; null when no model answered.
    pub model: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ExtractionStatus {
    Ok,
    Failed,
    Quota,
    Breaker,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Need {
    Rescue,
    Medical,
    Food,
    Water,
    Shelter,
    Evacuation,
    Power,
    Transport,
    MissingPerson,
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Urgency {
    High,
    Medium,
    Low,
}

/// Live state of one guarantee during a run (`shared/guarantee-state`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct GuaranteeState {
    pub score: ScoreName,
    /// Certifiable at the run's alpha, so it takes part in the gate.
    pub active: bool,
    pub alpha: Alpha,
    pub delta: f64,
    pub n: u64,
    pub k: Option<u64>,
    pub tau: Option<f64>,
    pub ucb: Option<f64>,
    /// Where the running miss count gets its labels from.
    pub label_source: LabelSource,
    /// Labelled positives seen so far in this run.
    pub running_n: u64,
    /// Of those, the ones that stayed below the line.
    pub running_missed: u64,
    pub fnr_running: Option<f64>,
    pub fnr_lcb: Option<f64>,
    pub fnr_ucb: Option<f64>,
    /// The running lower bound is above alpha.
    pub alarm: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LabelSource {
    Dataset,
    Audit,
}

/// Everything needed to reproduce one gate decision (`shared/receipt`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Receipt {
    pub model_id: String,
    pub model_version: String,
    pub calibration_version: String,
    pub alpha: Alpha,
    pub tau0: Option<f64>,
    pub tau1: Option<f64>,
    pub s0: Probability,
    pub s1: Probability,
    pub g: f64,
    pub passed: bool,
    pub decided_at: Timestamp,
    pub latency_ms: f64,
    pub audit_rate: Probability,
    pub audit_seed: u64,
}
