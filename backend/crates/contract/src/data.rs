//! `contracts/schemas/data/`: committed result files (model, calibration, statistics, evaluation,
//! load test, recordings). Every file carries its provenance: `commit`, `generated_at` and `fixture`.

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::common::{
    Alpha, BoundingBox, ClassCounts, CommitSha, EventId, EventKind, HumaidClass, Probability, ScoreName,
    Timestamp, TweetId,
};
use crate::shared::CalibrationEntry;

/// Provenance shared by every committed result file (`data/provenance`).
pub trait Provenance {
    fn commit(&self) -> &str;
    fn generated_at(&self) -> Timestamp;
    /// Synthetic data for development and tests; a production build must not ship it.
    fn is_fixture(&self) -> bool;

    /// The file may be served in production: not a fixture and not built from a dirty tree.
    fn is_production_ready(&self) -> bool {
        !self.is_fixture() && !self.commit().ends_with("-dirty")
    }
}

macro_rules! impl_provenance {
    ($($ty:ty),+ $(,)?) => {
        $(impl Provenance for $ty {
            fn commit(&self) -> &str {
                &self.commit
            }

            fn generated_at(&self) -> Timestamp {
                self.generated_at
            }

            fn is_fixture(&self) -> bool {
                self.fixture
            }
        })+
    };
}

impl_provenance!(
    EventCatalog,
    EventStats,
    ClassifierModel,
    Calibration,
    ReplayCorpus,
    GoldenScores,
    LoeoResults,
    HeroSample,
    LoadtestResult,
    PhoneMaskCases,
    RecordingHeader,
);

/// `data/events.json`: the HumAID events Siaga knows (`data/event-catalog`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EventCatalog {
    pub commit: CommitSha,
    pub generated_at: Timestamp,
    pub fixture: bool,
    /// Exactly one event is the lockbox.
    pub events: Vec<CatalogEvent>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CatalogEvent {
    pub id: EventId,
    pub name: String,
    pub year: u16,
    pub kind: EventKind,
    /// ISO 3166-1 alpha-2 codes, for the geocoder.
    pub countries: Vec<String>,
    pub bbox: BoundingBox,
    /// Held out of every model and calibration until the final evaluation.
    pub lockbox: bool,
}

/// `data/stats/<event>.json`: label counts per class and per hour (`data/event-stats`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EventStats {
    pub commit: CommitSha,
    pub generated_at: Timestamp,
    pub fixture: bool,
    pub event: EventId,
    pub event_name: String,
    pub start_at: Timestamp,
    pub end_at: Timestamp,
    pub n_labeled: u64,
    pub n_p0: u64,
    pub share_p0: Probability,
    pub per_class: ClassCounts,
    /// Start of each hour bucket, consecutive.
    pub hour_labels: Vec<Timestamp>,
    pub per_hour: Vec<u64>,
    pub per_hour_p0: Vec<u64>,
    /// Event time in seconds of every P0 message.
    pub p0_t: Vec<f64>,
}

/// `data/models/<model_id>.json`: logistic regression over sentence embeddings (`data/classifier-model`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ClassifierModel {
    pub commit: CommitSha,
    pub generated_at: Timestamp,
    pub fixture: bool,
    /// `final`, or `loeo-<held out event>`.
    pub model_id: String,
    pub version: String,
    pub kind: ModelKind,
    pub embedding: EmbeddingInfo,
    /// Row order of `coef` and `intercept`.
    pub classes: [HumaidClass; 10],
    pub p0_classes: Vec<HumaidClass>,
    pub requests_class: HumaidClass,
    /// One row of `embedding.dim` weights per class.
    pub coef: [Vec<f64>; 10],
    pub intercept: [f64; 10],
    /// Standardisation applied to the embedding before the linear layer; null for none.
    pub scaler: Option<Scaler>,
    pub trained_on: Vec<EventId>,
    pub held_out: Option<EventId>,
    pub hyperparameters: serde_json::Map<String, serde_json::Value>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ModelKind {
    MultinomialLogisticRegression,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EmbeddingInfo {
    pub model: String,
    pub runtime: String,
    pub dim: u32,
    /// Embeddings are L2-normalised before scaling.
    pub normalized: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Scaler {
    pub mean: Vec<f64>,
    pub scale: Vec<f64>,
}

/// `data/calibration/<model_id>.json`: certified thresholds per score and alpha (`data/calibration`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Calibration {
    pub commit: CommitSha,
    pub generated_at: Timestamp,
    pub fixture: bool,
    pub model_id: String,
    pub version: String,
    /// Overall error budget; each score gets delta / 2.
    pub delta: f64,
    pub alphas: Vec<Alpha>,
    pub calibrated_on: Vec<EventId>,
    pub n_calibration: u64,
    pub entries: Vec<CalibrationEntry>,
    pub histograms: Histograms,
}

impl Calibration {
    /// The entry for `score` at `alpha`, if the file has one.
    pub fn entry(&self, score: ScoreName, alpha: Alpha) -> Option<&CalibrationEntry> {
        self.entries.iter().find(|e| e.score == score && e.alpha == alpha)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Histograms {
    pub s0: ScoreHistogram,
    pub s1: ScoreHistogram,
}

/// Calibration scores of positives and negatives, for the threshold chart.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ScoreHistogram {
    pub bin_edges: Vec<Probability>,
    pub positive: Vec<u64>,
    pub negative: Vec<u64>,
}

/// `data/replay/<event>.json`: the messages a run replays, in event time (`data/replay-corpus`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ReplayCorpus {
    pub commit: CommitSha,
    pub generated_at: Timestamp,
    pub fixture: bool,
    pub event: EventId,
    pub event_name: String,
    pub model_id: String,
    pub start_at: Timestamp,
    pub messages: Vec<ReplayMessage>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ReplayMessage {
    pub id: TweetId,
    pub text: String,
    /// Seconds since `start_at`.
    pub t: f64,
    pub label: HumaidClass,
    pub is_p0: bool,
    pub split: Split,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Split {
    Train,
    Dev,
    Test,
}

/// `data/parity/<model_id>.json`: Python scores the Rust scorer must reproduce (`data/golden-scores`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct GoldenScores {
    pub commit: CommitSha,
    pub generated_at: Timestamp,
    pub fixture: bool,
    pub model_id: String,
    pub model_version: String,
    /// Largest allowed absolute difference per probability.
    pub tolerance: f64,
    pub messages: Vec<GoldenMessage>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct GoldenMessage {
    pub id: String,
    pub text: String,
    pub s0: Probability,
    pub s1: Probability,
    /// Class probabilities in the model's `classes` order.
    pub probs: [Probability; 10],
    /// First 8 embedding values, to tell embedder drift from classifier drift.
    pub embedding_head: Option<[f64; 8]>,
}

/// `eval/results/loeo.json`: leave-one-event-out evaluation (`data/loeo-results`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LoeoResults {
    pub commit: CommitSha,
    pub generated_at: Timestamp,
    pub fixture: bool,
    /// Commit of the pre-registration the evaluation follows.
    pub preregistration_commit: CommitSha,
    pub delta: f64,
    pub alphas: Vec<Alpha>,
    pub lockbox_event: EventId,
    pub events: Vec<EventId>,
    pub results: Vec<LoeoResult>,
}

/// One method at one alpha for one target, pooled over held-out events.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LoeoResult {
    pub method: String,
    pub label: String,
    /// Null for methods without an alpha (baselines).
    pub alpha: Option<Alpha>,
    pub target: LoeoTarget,
    pub fnr: Option<f64>,
    pub fnr_ci_low: Option<f64>,
    pub fnr_ci_high: Option<f64>,
    pub read_share: Probability,
    pub n_events: u64,
    pub n_messages: u64,
    pub n_positive: u64,
    pub n_missed: u64,
    /// Held-out events whose miss rate exceeded alpha; null without an alpha.
    pub violations: Option<u64>,
    pub per_event: Vec<LoeoEventResult>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum LoeoTarget {
    /// Any of the three P0 classes (score s0).
    #[serde(rename = "p0")]
    P0,
    /// requests_or_urgent_needs (score s1).
    #[serde(rename = "requests")]
    Requests,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LoeoEventResult {
    pub event: EventId,
    pub n_messages: u64,
    pub n_positive: u64,
    pub n_missed: u64,
    pub fnr: Option<f64>,
    pub fnr_ci_low: Option<f64>,
    pub fnr_ci_high: Option<f64>,
    pub read_share: Probability,
}

/// `frontend/public/data/hero-sample.json`: scored messages for the landing page (`data/hero-sample`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HeroSample {
    pub commit: CommitSha,
    pub generated_at: Timestamp,
    pub fixture: bool,
    pub event: EventId,
    pub event_name: String,
    pub model_id: String,
    pub alpha: Alpha,
    pub tau0: Option<f64>,
    pub tau1: Option<f64>,
    pub messages: Vec<HeroMessage>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HeroMessage {
    pub id: TweetId,
    pub text: String,
    pub s0: Probability,
    pub s1: Probability,
    pub g: f64,
    pub passed: bool,
    pub is_p0: bool,
    pub label: HumaidClass,
    pub t: f64,
}

/// `loadtest/results/<scenario>.json`: one load test run (`data/loadtest`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LoadtestResult {
    pub commit: CommitSha,
    pub generated_at: Timestamp,
    pub fixture: bool,
    pub scenario: String,
    pub description: String,
    pub target: LoadTarget,
    pub endpoint: String,
    pub llm: LlmSwitch,
    pub tool: LoadTool,
    pub duration_s: f64,
    /// Null for open-ended (as fast as possible) scenarios.
    pub requested_rps: Option<f64>,
    pub rps: f64,
    pub p50_ms: f64,
    pub p95_ms: f64,
    pub p99_ms: f64,
    pub n_requests: u64,
    pub n_errors: u64,
    pub error_rate: Probability,
    pub messages_sent: u64,
    pub decisions_stored: Option<u64>,
    pub lost: Option<u64>,
    pub queue_depth_max: Option<u64>,
    pub drain_s: Option<f64>,
    pub machine: Machine,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LoadTarget {
    Local,
    Render,
}

/// Whether LLM extraction was on during a load test.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LlmSwitch {
    On,
    Off,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LoadTool {
    pub name: String,
    pub version: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Machine {
    pub cpu: String,
    pub vcpus: f64,
    pub ram_gb: f64,
    pub os: String,
    pub provider: Option<String>,
}

/// `contracts/fixtures/data/phone-mask-cases.json`: the phone masking rule as test cases
/// (`data/phone-mask-cases`). The rule is written out in the schema's description.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PhoneMaskCases {
    pub commit: CommitSha,
    pub generated_at: Timestamp,
    pub fixture: bool,
    /// Always `[phone]`.
    pub mask: String,
    pub cases: Vec<PhoneMaskCase>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PhoneMaskCase {
    pub input: String,
    pub expected: String,
    pub why: String,
}

/// First line of a recorded run (`*.ndjson`); every further line is an
/// [`SseEnvelope`](crate::sse::SseEnvelope) (`data/recording-header`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RecordingHeader {
    pub kind: RecordingKind,
    pub commit: CommitSha,
    pub generated_at: Timestamp,
    pub fixture: bool,
    pub event: EventId,
    pub run_id: Uuid,
    pub speed: f64,
    pub alpha: Alpha,
    pub recorded_at: Timestamp,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RecordingKind {
    Recording,
}
