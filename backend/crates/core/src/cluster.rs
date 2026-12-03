//! Online incident clustering.

use siaga_contract::{Incident, Timestamp};
use uuid::Uuid;

use crate::Place;

/// A geocoded message in the queue, ready to join an incident.
#[derive(Debug, Clone, PartialEq)]
pub struct ClusterInput {
    pub message_id: Uuid,
    /// When the message was sent, in event time.
    pub at: Timestamp,
    pub place: Place,
    /// The message embedding, to tell distinct reports from repeats.
    pub embedding: Vec<f32>,
    /// Counts towards the incident's open urgent messages.
    pub urgent: bool,
}

/// Groups nearby reports into incidents. One clusterer per run.
pub trait Clusterer: Send {
    /// Adds a message to the closest incident within the radius and time window, or starts a new
    /// one; returns that incident's new state for `incident.upserted`.
    fn assign(&mut self, input: ClusterInput) -> Incident;

    /// Every incident of the run so far.
    fn incidents(&self) -> Vec<Incident>;
}
