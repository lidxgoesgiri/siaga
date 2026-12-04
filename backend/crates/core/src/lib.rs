//! Siaga core logic.
//!
//! The traits here are the seams between the server and the parts that do the work:
//! [`Embedder`] (sentence embeddings), [`Gate`] (classifier scores and the certified threshold),
//! [`Extractor`] (LLM extraction and promotion), [`Geocoder`] (place names to coordinates) and
//! [`Clusterer`] (incidents). Their signatures are fixed; the concrete types carry `todo!()`
//! bodies until they are implemented.
//!
//! The guarantee never depends on the LLM: [`Gate`] decides from the classifier alone, and an
//! [`Extractor`] can only promote a message from the doubt band into the queue, never demote one.

pub mod cluster;
pub mod embed;
pub mod error;
pub mod extract;
pub mod gate;
pub mod geo;
pub mod stats;

pub use cluster::{ClusterInput, Clusterer};
pub use embed::{Embedder, FastEmbedder, MINILM_DIM, MINILM_MODEL};
pub use error::CoreError;
pub use extract::{ExtractOutcome, ExtractPurpose, ExtractRequest, Extractor, LlmUsage};
pub use gate::{ClassifierGate, Gate, GateDecision, Scores, Thresholds};
pub use geo::{Geocoder, Place};
