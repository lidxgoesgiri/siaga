//! Online clusterer tests.

use chrono::{DateTime, Duration, Utc};
use siaga_contract::IncidentPriority;
use siaga_core::{ClusterInput, Clusterer, Place};
use siaga_geo::{ClusterConfig, OnlineClusterer};
use uuid::Uuid;

fn t0() -> DateTime<Utc> {
    DateTime::parse_from_rfc3339("2017-08-27T12:00:00Z")
        .expect("timestamp")
        .with_timezone(&Utc)
}

fn place(name: &str, lat: f64, lon: f64) -> Place {
    Place {
        name: name.to_owned(),
        lat,
        lon,
        geonameid: 0,
        confidence: 0.9,
    }
}

fn houston() -> Place {
    place("Houston", 29.76328, -95.36327)
}

/// A unit embedding along axis `axis`, so distinct axes are orthogonal.
fn axis(axis: usize) -> Vec<f32> {
    let mut v = vec![0.0; 8];
    v[axis] = 1.0;
    v
}

fn input(place: Place, minutes: i64, embedding: Vec<f32>, urgent: bool) -> ClusterInput {
    ClusterInput {
        message_id: Uuid::now_v7(),
        at: t0() + Duration::minutes(minutes),
        place,
        embedding,
        urgent,
    }
}

fn clusterer() -> OnlineClusterer {
    OnlineClusterer::new(ClusterConfig::default())
}

#[test]
fn nearby_messages_in_window_join() {
    let mut c = clusterer();
    let a = input(houston(), 0, axis(0), false);
    let b = input(place("Bellaire", 29.73, -95.40), 30, axis(1), false);
    let (a_id, b_id) = (a.message_id, b.message_id);
    let first = c.assign(a);
    let second = c.assign(b);
    assert_eq!(first.id, second.id);
    assert_eq!(second.message_ids, vec![a_id, b_id]);
    assert_eq!(second.count, 2);
    assert_eq!(second.first_at, t0());
    assert_eq!(second.last_at, t0() + Duration::minutes(30));
    // Running mean of the two places.
    assert!((second.lat - (29.76328 + 29.73) / 2.0).abs() < 1e-9);
    assert!((second.lon - (-95.36327 + -95.40) / 2.0).abs() < 1e-9);
}

#[test]
fn most_frequent_place_names_the_incident() {
    let mut c = clusterer();
    c.assign(input(place("Bellaire", 29.73, -95.40), 0, axis(0), false));
    c.assign(input(houston(), 1, axis(1), false));
    let inc = c.assign(input(houston(), 2, axis(2), false));
    assert_eq!(inc.message_ids.len(), 3);
    assert_eq!(inc.place.as_deref(), Some("Houston"));
}

#[test]
fn far_message_starts_new_incident() {
    let mut c = clusterer();
    let a = c.assign(input(houston(), 0, axis(0), false));
    let b = c.assign(input(
        place("Corpus Christi", 27.80058, -97.39638),
        5,
        axis(1),
        false,
    ));
    assert_ne!(a.id, b.id);
    assert_eq!(b.count, 1);
    assert_eq!(b.place.as_deref(), Some("Corpus Christi"));
}

#[test]
fn message_outside_window_starts_new_incident() {
    let mut c = clusterer();
    let a = c.assign(input(houston(), 0, axis(0), false));
    let b = c.assign(input(houston(), 7 * 60, axis(1), false));
    assert_ne!(a.id, b.id);
    // Within the window of the second incident but out of order: joins it, extends first_at.
    let late = c.assign(input(houston(), 6 * 60 + 30, axis(2), false));
    assert_eq!(late.id, b.id);
    assert_eq!(late.first_at, t0() + Duration::minutes(6 * 60 + 30));
}

#[test]
fn near_duplicate_does_not_raise_count() {
    let mut c = clusterer();
    let mut dup = axis(0);
    dup[1] = 0.1; // cosine ~0.995 with axis(0)
    c.assign(input(houston(), 0, axis(0), false));
    let inc = c.assign(input(houston(), 1, dup, false));
    assert_eq!(inc.message_ids.len(), 2);
    assert_eq!(inc.count, 1);
    let inc = c.assign(input(houston(), 2, axis(3), false));
    assert_eq!(inc.count, 2);
}

#[test]
fn degenerate_embeddings_count_as_distinct() {
    let mut c = clusterer();
    c.assign(input(houston(), 0, vec![0.0; 8], false));
    c.assign(input(houston(), 1, vec![0.0; 8], false));
    let inc = c.assign(input(houston(), 2, vec![1.0; 3], false));
    assert_eq!(inc.count, 3);
}

#[test]
fn urgent_sets_priority() {
    let mut c = clusterer();
    let inc = c.assign(input(houston(), 0, axis(0), false));
    assert_eq!((inc.priority, inc.open_urgent), (IncidentPriority::Normal, 0));
    let inc = c.assign(input(houston(), 1, axis(1), true));
    assert_eq!((inc.priority, inc.open_urgent), (IncidentPriority::Urgent, 1));
    // An urgent repeat still counts as an open urgent message.
    let inc = c.assign(input(houston(), 2, axis(1), true));
    assert_eq!((inc.count, inc.open_urgent), (2, 2));
}

#[test]
fn reassigning_a_message_is_idempotent() {
    let mut c = clusterer();
    let msg = input(houston(), 0, axis(0), true);
    let first = c.assign(msg.clone());
    let again = c.assign(msg);
    assert_eq!(first, again);
    assert_eq!(c.incidents().len(), 1);
    assert_eq!(again.message_ids.len(), 1);
}

#[test]
fn incidents_returns_all_by_first_at() {
    let mut c = clusterer();
    assert!(c.incidents().is_empty());
    let late = c.assign(input(houston(), 60, axis(0), false));
    let early = c.assign(input(
        place("Corpus Christi", 27.80058, -97.39638),
        0,
        axis(1),
        false,
    ));
    let joined = c.assign(input(houston(), 61, axis(2), false));
    let all = c.incidents();
    assert_eq!(all.len(), 2);
    assert_eq!(all[0].id, early.id);
    assert_eq!(all[1], joined);
    assert_eq!(all[1].id, late.id);
}

#[test]
fn a_steady_stream_is_cut_at_the_maximum_span() {
    // A message every 30 minutes at the same place never leaves the window, so without a cap
    // it would chain into one incident for the whole event.
    let config = ClusterConfig {
        window_s: 3600.0,
        max_span_s: 4.0 * 3600.0,
        ..ClusterConfig::default()
    };
    let mut c = OnlineClusterer::new(config);
    for i in 0..20 {
        c.assign(input(houston(), i * 30, axis(i as usize % 8), false));
    }
    let incidents = c.incidents();
    assert!(incidents.len() >= 2, "{} incidents", incidents.len());
    for inc in &incidents {
        assert!((inc.last_at - inc.first_at).num_seconds() <= 4 * 3600);
    }
    assert_eq!(incidents.iter().map(|i| i.message_ids.len()).sum::<usize>(), 20);
}
