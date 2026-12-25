//! Siaga core logic.
//!
//! The traits here are the seams between the server and the parts that do the work:
//! [`Embedder`] (sentence embeddings), [`Gate`] (classifier scores and the certified threshold),
//! [`Extractor`] (LLM extraction and promotion), [`Geocoder`] (place names to coordinates) and
//! [`Clusterer`] (incidents). Their signatures are fixed.
//!
//! The guarantee never depends on the LLM: [`Gate`] decides from the classifier alone, and an
//! [`Extractor`] can only promote a message from below the line into the queue, never demote one.
//! [`distress_word`] adds to the queue as well, and changes no score.

pub mod agent;
pub mod cluster;
pub mod embed;
pub mod error;
pub mod extract;
pub mod gate;
pub mod geo;
pub mod net;
pub mod privacy;
pub mod receipt;
pub mod stats;

pub use cluster::{ClusterInput, Clusterer};
pub use embed::{Embedder, FastEmbedder, MINILM_DIM, MINILM_MODEL};
pub use error::CoreError;
pub use extract::{
    AgentReply, AgentTurn, ExtractOutcome, ExtractPurpose, ExtractRequest, Extractor, LlmUsage,
};
pub use gate::{ClassifierGate, Gate, GateDecision, LIKELY_URGENT, Scores, Thresholds};
pub use geo::{Geocoder, Place};
pub use net::distress_word;
pub use receipt::{DecisionContext, audit_draw, receipt};
pub use stats::{MissMonitor, MissSnapshot, cp_lower, cp_upper};
