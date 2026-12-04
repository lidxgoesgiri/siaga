//! Online incident clustering.

use std::collections::HashMap;

use siaga_contract::{Incident, IncidentPriority, Timestamp};
use siaga_core::{ClusterInput, Clusterer};
use uuid::Uuid;

use crate::haversine_km;

/// Clustering settings. Values come from configuration, not from this crate.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ClusterConfig {
    /// A message joins an incident whose center is at most this far away (great-circle km).
    pub radius_km: f64,
    /// A message joins an incident whose time span is at most this many seconds away.
    pub window_s: f64,
    /// Cosine similarity at or above which two messages count as one report.
    pub duplicate_similarity: f64,
    /// Longest time an incident may span, from its first to its last message, in seconds. A
    /// steady stream of reports from one place would otherwise chain into one incident for the
    /// whole event; with the cap, the next message starts a new incident.
    pub max_span_s: f64,
}

impl Default for ClusterConfig {
    /// 10 km, a 6-hour window, at most 12 hours per incident, similarity 0.9. Chosen with
    /// `siaga-cli incidents` on the 19 HumAID replay corpora at alpha 5% (6,064 geocoded queue
    /// messages): 10 km keeps 98.4% of members at the incident's own place where 25 km drops to
    /// 92.5%; the 12-hour cap gives 1,635 incidents (27% of the messages) and a largest incident
    /// of 297 messages, against 555 without a cap; pairs at or above 0.9 cosine read as the same
    /// report, pairs below 0.85 as different ones. Details in `docs/build-log/s2.md`.
    fn default() -> Self {
        Self {
            radius_km: 10.0,
            window_s: 6.0 * 3600.0,
            duplicate_similarity: 0.9,
            max_span_s: 12.0 * 3600.0,
        }
    }
}

/// One incident and what is needed to update it.
#[derive(Debug)]
struct Cluster {
    incident: Incident,
    lat_sum: f64,
    lon_sum: f64,
    /// Embeddings of every member, repeats included.
    embeddings: Vec<Vec<f32>>,
    /// Place name -> (members naming it, arrival order of its first member).
    places: HashMap<String, (u64, usize)>,
}

impl Cluster {
    fn new(input: &ClusterInput) -> Self {
        let incident = Incident {
            id: Uuid::now_v7(),
            lat: input.place.lat,
            lon: input.place.lon,
            place: None,
            count: 0,
            priority: IncidentPriority::Normal,
            open_urgent: 0,
            message_ids: Vec::new(),
            first_at: input.at,
            last_at: input.at,
        };
        Self {
            incident,
            lat_sum: 0.0,
            lon_sum: 0.0,
            embeddings: Vec::new(),
            places: HashMap::new(),
        }
    }

    /// Seconds between `at` and this incident's `[first_at, last_at]` span (0 inside it).
    fn gap_s(&self, at: Timestamp) -> f64 {
        let i = &self.incident;
        let gap = if at < i.first_at {
            i.first_at - at
        } else if at > i.last_at {
            at - i.last_at
        } else {
            return 0.0;
        };
        gap.num_milliseconds() as f64 / 1000.0
    }

    /// The incident's span in seconds if `at` joined it.
    fn span_with_s(&self, at: Timestamp) -> f64 {
        let i = &self.incident;
        (i.last_at.max(at) - i.first_at.min(at)).num_milliseconds() as f64 / 1000.0
    }

    fn add(&mut self, input: ClusterInput, duplicate_similarity: f64) {
        let repeat = self
            .embeddings
            .iter()
            .any(|e| cosine(e, &input.embedding).is_some_and(|s| s >= duplicate_similarity));

        let order = self.incident.message_ids.len();
        let i = &mut self.incident;
        i.message_ids.push(input.message_id);
        if !repeat {
            i.count += 1;
        }
        if input.urgent {
            i.open_urgent += 1;
        }
        i.priority = if i.open_urgent > 0 {
            IncidentPriority::Urgent
        } else {
            IncidentPriority::Normal
        };
        i.first_at = i.first_at.min(input.at);
        i.last_at = i.last_at.max(input.at);

        self.lat_sum += input.place.lat;
        self.lon_sum += input.place.lon;
        let n = i.message_ids.len() as f64;
        i.lat = self.lat_sum / n;
        i.lon = self.lon_sum / n;

        self.places.entry(input.place.name).or_insert((0, order)).0 += 1;
        // Most frequent place; ties go to the one named first.
        i.place = self
            .places
            .iter()
            .max_by(|a, b| a.1.0.cmp(&b.1.0).then(b.1.1.cmp(&a.1.1)))
            .map(|(name, _)| name.clone());

        self.embeddings.push(input.embedding);
    }
}

/// Cosine similarity, or `None` for empty, zero or mismatched vectors.
fn cosine(a: &[f32], b: &[f32]) -> Option<f64> {
    if a.is_empty() || a.len() != b.len() {
        return None;
    }
    let (mut dot, mut na, mut nb) = (0.0_f64, 0.0_f64, 0.0_f64);
    for (&x, &y) in a.iter().zip(b) {
        let (x, y) = (f64::from(x), f64::from(y));
        dot += x * y;
        na += x * x;
        nb += y * y;
    }
    let norm = (na * nb).sqrt();
    (norm > 0.0 && norm.is_finite()).then(|| dot / norm)
}

/// [`Clusterer`] that assigns each message as it arrives.
///
/// A message joins the eligible incident with the nearest center; an incident is eligible when
/// its center is within `radius_km` of the message's place and `input.at` is within `window_s` of
/// the incident's `[first_at, last_at]` span (so out-of-order inputs are handled), and the span
/// with the message stays within `max_span_s`. Otherwise it
/// starts a new incident with a fresh v7 id.
///
/// Each incident's center is the mean latitude and longitude of its members' places (adequate at
/// city scale; not meaningful across the antimeridian). `place` is the most frequent member place
/// name, ties going to the earliest. `count` counts unique reports: a message whose embedding has
/// cosine similarity at or above `duplicate_similarity` with any member is a repeat.
#[derive(Debug)]
pub struct OnlineClusterer {
    config: ClusterConfig,
    clusters: Vec<Cluster>,
    /// Message id -> index into `clusters`.
    assigned: HashMap<Uuid, usize>,
}

impl OnlineClusterer {
    /// An empty clusterer for one run.
    pub fn new(config: ClusterConfig) -> Self {
        Self {
            config,
            clusters: Vec::new(),
            assigned: HashMap::new(),
        }
    }
}

impl Clusterer for OnlineClusterer {
    fn assign(&mut self, input: ClusterInput) -> Incident {
        if let Some(&idx) = self.assigned.get(&input.message_id) {
            return self.clusters[idx].incident.clone();
        }

        let (lat, lon) = (input.place.lat, input.place.lon);
        let nearest = self
            .clusters
            .iter()
            .enumerate()
            .filter(|(_, c)| {
                c.gap_s(input.at) <= self.config.window_s && c.span_with_s(input.at) <= self.config.max_span_s
            })
            .map(|(idx, c)| (idx, haversine_km(lat, lon, c.incident.lat, c.incident.lon)))
            .filter(|&(_, d)| d <= self.config.radius_km)
            .min_by(|a, b| a.1.total_cmp(&b.1))
            .map(|(idx, _)| idx);

        let idx = nearest.unwrap_or_else(|| {
            self.clusters.push(Cluster::new(&input));
            self.clusters.len() - 1
        });
        self.assigned.insert(input.message_id, idx);
        let cluster = &mut self.clusters[idx];
        cluster.add(input, self.config.duplicate_similarity);
        cluster.incident.clone()
    }

    /// Every incident, ordered by `first_at` (then by creation).
    fn incidents(&self) -> Vec<Incident> {
        let mut out: Vec<Incident> = self.clusters.iter().map(|c| c.incident.clone()).collect();
        out.sort_by_key(|i| i.first_at);
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cosine_handles_degenerate_vectors() {
        assert_eq!(cosine(&[], &[]), None);
        assert_eq!(cosine(&[1.0, 0.0], &[1.0]), None);
        assert_eq!(cosine(&[0.0, 0.0], &[1.0, 0.0]), None);
        let s = cosine(&[1.0, 0.0], &[2.0, 0.0]).expect("similar");
        assert!((s - 1.0).abs() < 1e-12);
        let o = cosine(&[1.0, 0.0], &[0.0, 1.0]).expect("orthogonal");
        assert!(o.abs() < 1e-12);
    }

    #[test]
    fn default_config() {
        let c = ClusterConfig::default();
        assert_eq!(
            (c.radius_km, c.window_s, c.duplicate_similarity, c.max_span_s),
            (10.0, 21600.0, 0.9, 43200.0)
        );
    }
}
