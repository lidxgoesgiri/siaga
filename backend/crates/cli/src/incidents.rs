//! `siaga-cli incidents`: the server's clustering path, run offline on a replay corpus.
//!
//! For one event: score every message with the event's model, keep the ones above the line at
//! alpha (what the server clusters when the LLM is off), geocode their masked text inside the
//! event's box, and cluster them in event-time order with each configuration of a grid. The
//! output is one summary per configuration, to choose the clustering defaults from data.

use std::collections::HashMap;

use serde::Serialize;
use siaga_contract::{Alpha, BoundingBox, Incident, ReplayCorpus};
use siaga_core::privacy::mask_phones;
use siaga_core::{ClusterInput, Clusterer, Gate, Geocoder, Place};
use siaga_geo::{ClusterConfig, OnlineClusterer};
use uuid::Uuid;

/// A queue message ready for clustering.
#[derive(Debug, Clone)]
pub struct Geocoded {
    pub id: Uuid,
    pub text: String,
    pub at: siaga_contract::Timestamp,
    pub place: Place,
    pub embedding: Vec<f32>,
}

/// What the gate and the geocoder leave for clustering.
#[derive(Debug, Clone, Serialize)]
pub struct Funnel {
    pub event: String,
    pub alpha: Alpha,
    pub messages: usize,
    pub passed: usize,
    pub geocoded: usize,
    /// The most frequent places among the geocoded messages.
    pub top_places: Vec<(String, usize)>,
}

/// One clustering configuration on one event.
#[derive(Debug, Clone, Serialize)]
pub struct Summary {
    pub event: String,
    pub radius_km: f64,
    pub window_h: f64,
    pub duplicate_similarity: f64,
    pub max_span_h: f64,
    pub geocoded: usize,
    pub incidents: usize,
    /// Incidents with one message.
    pub singletons: usize,
    pub largest: usize,
    /// Messages counted as repeats of an earlier member (members − unique reports).
    pub repeats: u64,
    /// Members whose own place is the incident's place.
    pub place_agreement: f64,
    /// Incidents divided by geocoded messages: what a coordinator reads instead of every card.
    pub read_ratio: f64,
}

/// Gates the corpus at `alpha` and geocodes the messages above the line.
pub fn prepare(
    corpus: &ReplayCorpus,
    embeddings: &[Vec<f32>],
    gate: &dyn Gate,
    alpha: Alpha,
    geocoder: &dyn Geocoder,
    bbox: &BoundingBox,
) -> Result<(Funnel, Vec<Geocoded>), crate::CliError> {
    let thresholds = gate
        .thresholds(alpha)
        .ok_or_else(|| crate::CliError::Usage(format!("no guarantee is certifiable at alpha {alpha}")))?;
    let mut passed = 0;
    let mut out = Vec::new();
    for (m, e) in corpus.messages.iter().zip(embeddings) {
        let scores = gate.score(e)?;
        if !gate.decide(&scores, &thresholds).passed {
            continue;
        }
        passed += 1;
        let text = mask_phones(&m.text);
        if let Some(place) = geocoder.geocode(&text, bbox) {
            let at = corpus.start_at + chrono::Duration::milliseconds((m.t * 1000.0) as i64);
            out.push(Geocoded {
                id: Uuid::now_v7(),
                text,
                at,
                place,
                embedding: e.clone(),
            });
        }
    }
    out.sort_by_key(|g| g.at);
    let mut counts: HashMap<&str, usize> = HashMap::new();
    for g in &out {
        *counts.entry(g.place.name.as_str()).or_default() += 1;
    }
    let mut top: Vec<(String, usize)> = counts.into_iter().map(|(k, v)| (k.to_string(), v)).collect();
    top.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    top.truncate(8);
    let funnel = Funnel {
        event: corpus.event.clone(),
        alpha,
        messages: corpus.messages.len(),
        passed,
        geocoded: out.len(),
        top_places: top,
    };
    Ok((funnel, out))
}

/// Clusters the geocoded messages with one configuration.
pub fn cluster(event: &str, messages: &[Geocoded], config: ClusterConfig) -> (Summary, Vec<Incident>) {
    let mut clusterer = OnlineClusterer::new(config);
    for m in messages {
        clusterer.assign(ClusterInput {
            message_id: m.id,
            at: m.at,
            place: m.place.clone(),
            embedding: m.embedding.clone(),
            urgent: true,
        });
    }
    let incidents = clusterer.incidents();
    let place_of: HashMap<Uuid, &str> = messages.iter().map(|m| (m.id, m.place.name.as_str())).collect();
    let members: usize = incidents.iter().map(|i| i.message_ids.len()).sum();
    let agreeing = incidents
        .iter()
        .flat_map(|i| i.message_ids.iter().map(move |id| (i, id)))
        .filter(|(i, id)| i.place.as_deref() == place_of.get(id).copied())
        .count();
    let summary = Summary {
        event: event.to_string(),
        radius_km: config.radius_km,
        window_h: config.window_s / 3600.0,
        duplicate_similarity: config.duplicate_similarity,
        max_span_h: config.max_span_s / 3600.0,
        geocoded: messages.len(),
        incidents: incidents.len(),
        singletons: incidents.iter().filter(|i| i.message_ids.len() == 1).count(),
        largest: incidents.iter().map(|i| i.message_ids.len()).max().unwrap_or(0),
        repeats: incidents
            .iter()
            .map(|i| i.message_ids.len() as u64 - i.count)
            .sum(),
        place_agreement: if members == 0 {
            1.0
        } else {
            agreeing as f64 / members as f64
        },
        read_ratio: if messages.is_empty() {
            1.0
        } else {
            incidents.len() as f64 / messages.len() as f64
        },
    };
    (summary, incidents)
}

/// Pairs of messages whose cosine similarity falls in `[low, high)`, to judge a duplicate
/// threshold by reading them. At most `limit` pairs, from the start of the event.
pub fn similar_pairs(messages: &[Geocoded], low: f32, high: f32, limit: usize) -> Vec<(f32, String, String)> {
    let mut out = Vec::new();
    for (i, a) in messages.iter().enumerate() {
        for b in &messages[i + 1..] {
            let s: f32 = a.embedding.iter().zip(&b.embedding).map(|(x, y)| x * y).sum();
            if s >= low && s < high {
                out.push((s, a.text.clone(), b.text.clone()));
                if out.len() >= limit {
                    return out;
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn msg(minutes: i64, name: &str, lat: f64, axis: usize) -> Geocoded {
        let mut embedding = vec![0.0f32; 4];
        embedding[axis] = 1.0;
        Geocoded {
            id: Uuid::now_v7(),
            text: format!("{name} {minutes}"),
            at: chrono::DateTime::UNIX_EPOCH + chrono::Duration::minutes(minutes),
            place: Place {
                name: name.into(),
                lat,
                lon: 0.0,
                geonameid: 1,
                confidence: 0.9,
            },
            embedding,
        }
    }

    #[test]
    fn summary_counts_incidents_repeats_and_agreement() {
        // Two reports and a repeat in town A, one report in town B far away.
        let messages = vec![
            msg(0, "A", 0.0, 0),
            msg(10, "A", 0.0, 1),
            msg(20, "A", 0.0, 1),
            msg(30, "B", 5.0, 2),
        ];
        let (s, incidents) = cluster("e", &messages, ClusterConfig::default());
        assert_eq!((s.incidents, s.singletons, s.largest, s.repeats), (2, 1, 3, 1));
        assert_eq!(s.place_agreement, 1.0);
        assert_eq!(s.read_ratio, 0.5);
        assert_eq!(incidents.iter().map(|i| i.count).sum::<u64>(), 3);
    }

    #[test]
    fn similar_pairs_stay_in_their_band() {
        let messages = vec![msg(0, "A", 0.0, 0), msg(1, "A", 0.0, 0), msg(2, "A", 0.0, 1)];
        let pairs = similar_pairs(&messages, 0.95, 1.01, 10);
        assert_eq!(pairs.len(), 1);
        assert!(similar_pairs(&messages, 0.5, 0.95, 10).is_empty());
    }
}
