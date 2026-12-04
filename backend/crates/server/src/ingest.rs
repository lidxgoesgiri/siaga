//! Storing incoming messages, replayed or live, and queueing them for the gate.

use std::collections::HashMap;

use chrono::SecondsFormat;
use sha2::{Digest, Sha256};
use siaga_contract::{HumaidClass, Origin, Timestamp};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::jobs::{self, JobKind};
use siaga_core::privacy::mask_phones;

/// Most bytes of UTF-8 in one message.
pub const MAX_TEXT_BYTES: usize = 4096;
/// Most messages in one ingest batch.
pub const MAX_BATCH: usize = 500;

/// A message about to be stored.
#[derive(Debug, Clone)]
pub struct NewMessage {
    pub id: Uuid,
    pub run_id: Uuid,
    pub source: String,
    pub external_id: Option<String>,
    pub text: String,
    pub sent_at: Timestamp,
    pub t: f64,
    pub origin: Origin,
    /// Dataset label of a replayed message.
    pub label: Option<HumaidClass>,
}

impl NewMessage {
    /// Dedup key: SHA-256 of source, text and send time.
    pub fn content_hash(&self) -> Vec<u8> {
        content_hash(&self.source, &self.text, &self.sent_at)
    }
}

pub fn content_hash(source: &str, text: &str, sent_at: &Timestamp) -> Vec<u8> {
    Sha256::new()
        .chain_update(source.as_bytes())
        .chain_update([0])
        .chain_update(text.as_bytes())
        .chain_update([0])
        .chain_update(sent_at.to_rfc3339_opts(SecondsFormat::Micros, true).as_bytes())
        .finalize()
        .to_vec()
}

pub fn origin_str(origin: Origin) -> &'static str {
    match origin {
        Origin::Live => "live",
        Origin::Replay => "replay",
        Origin::Cache => "cache",
        Origin::Fallback => "fallback",
    }
}

/// What happened to a batch.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Stored {
    /// Message ids in input order; a duplicate maps to the id already stored.
    pub ids: Vec<Uuid>,
    pub accepted: u64,
    pub duplicates: u64,
}

/// Stores `messages` and enqueues a gate job for every new one, in the caller's transaction.
/// A message whose (run, content hash) or (run, source, external id) is already stored is a
/// duplicate: nothing is stored and its id is the stored one.
pub async fn store(conn: &mut PgConnection, messages: &[NewMessage]) -> sqlx::Result<Stored> {
    let n = messages.len();
    let mut ids = Vec::with_capacity(n);
    let mut hashes = Vec::with_capacity(n);
    let mut run_ids = Vec::with_capacity(n);
    let mut sources = Vec::with_capacity(n);
    let mut external_ids = Vec::with_capacity(n);
    let mut texts = Vec::with_capacity(n);
    let mut masked = Vec::with_capacity(n);
    let mut sent_ats = Vec::with_capacity(n);
    let mut ts = Vec::with_capacity(n);
    let mut origins = Vec::with_capacity(n);
    let mut labels = Vec::with_capacity(n);
    let mut is_p0 = Vec::with_capacity(n);

    // Duplicates inside the batch collapse to their first occurrence before touching the table.
    let mut first_of: HashMap<(Uuid, Vec<u8>), Uuid> = HashMap::new();
    let mut first_of_ext: HashMap<(Uuid, &str, &str), Uuid> = HashMap::new();
    let mut resolved: Vec<Option<Uuid>> = Vec::with_capacity(n);
    for m in messages {
        let hash = m.content_hash();
        let ext_key = m.external_id.as_deref().map(|e| (m.run_id, m.source.as_str(), e));
        if let Some(id) = first_of
            .get(&(m.run_id, hash.clone()))
            .or_else(|| ext_key.and_then(|k| first_of_ext.get(&k)))
        {
            resolved.push(Some(*id));
            continue;
        }
        first_of.insert((m.run_id, hash.clone()), m.id);
        if let Some(k) = ext_key {
            first_of_ext.insert(k, m.id);
        }
        resolved.push(None);
        ids.push(m.id);
        hashes.push(hash);
        run_ids.push(m.run_id);
        sources.push(m.source.clone());
        external_ids.push(m.external_id.clone());
        texts.push(m.text.clone());
        masked.push(mask_phones(&m.text));
        sent_ats.push(m.sent_at);
        ts.push(m.t.max(0.0));
        origins.push(origin_str(m.origin).to_owned());
        labels.push(m.label.map(|l| l.as_str().to_owned()));
        is_p0.push(m.label.map(HumaidClass::is_p0));
    }

    let inserted: Vec<Uuid> = sqlx::query_scalar!(
        r#"
        INSERT INTO messages (id, run_id, source, external_id, text, text_masked, content_hash,
                              sent_at, t, origin, label, is_p0)
        SELECT * FROM UNNEST($1::uuid[], $2::uuid[], $3::text[], $4::text[], $5::text[], $6::text[],
                             $7::bytea[], $8::timestamptz[], $9::float8[], $10::text[], $11::text[],
                             $12::bool[])
        ON CONFLICT DO NOTHING
        RETURNING id
        "#,
        &ids,
        &run_ids,
        &sources,
        &external_ids as &[Option<String>],
        &texts,
        &masked,
        &hashes,
        &sent_ats,
        &ts,
        &origins,
        &labels as &[Option<String>],
        &is_p0 as &[Option<bool>],
    )
    .fetch_all(&mut *conn)
    .await?;

    let inserted_set: std::collections::HashSet<Uuid> = inserted.iter().copied().collect();
    // Look up the stored id of every candidate that conflicted with an earlier message.
    let mut stored_for: HashMap<Uuid, Uuid> = HashMap::new();
    let conflicted: Vec<usize> = (0..ids.len())
        .filter(|i| !inserted_set.contains(&ids[*i]))
        .collect();
    if !conflicted.is_empty() {
        let c_runs: Vec<Uuid> = conflicted.iter().map(|i| run_ids[*i]).collect();
        let c_hashes: Vec<Vec<u8>> = conflicted.iter().map(|i| hashes[*i].clone()).collect();
        let c_sources: Vec<String> = conflicted.iter().map(|i| sources[*i].clone()).collect();
        let c_ext: Vec<Option<String>> = conflicted.iter().map(|i| external_ids[*i].clone()).collect();
        let rows = sqlx::query!(
            r#"
            SELECT c.ord AS "ord!", m.id AS "id!"
              FROM UNNEST($1::uuid[], $2::bytea[], $3::text[], $4::text[])
                   WITH ORDINALITY AS c(run_id, hash, source, external_id, ord)
              JOIN LATERAL (
                   SELECT id FROM messages m
                    WHERE m.run_id = c.run_id
                      AND (m.content_hash = c.hash
                           OR (c.external_id IS NOT NULL AND m.source = c.source
                               AND m.external_id = c.external_id))
                    ORDER BY (m.content_hash = c.hash) DESC
                    LIMIT 1) m ON true
            "#,
            &c_runs,
            &c_hashes,
            &c_sources,
            &c_ext as &[Option<String>],
        )
        .fetch_all(&mut *conn)
        .await?;
        for row in rows {
            let i = conflicted[(row.ord - 1) as usize];
            stored_for.insert(ids[i], row.id);
        }
    }

    let job_runs: Vec<Uuid> = inserted
        .iter()
        .filter_map(|id| ids.iter().position(|x| x == id).map(|i| run_ids[i]))
        .collect();
    jobs::enqueue(
        conn,
        JobKind::Gate,
        &job_runs,
        &inserted,
        &vec![None; inserted.len()],
    )
    .await?;

    let mut out = Vec::with_capacity(n);
    for (m, r) in messages.iter().zip(&resolved) {
        let own = r.unwrap_or(m.id);
        out.push(stored_for.get(&own).copied().unwrap_or(own));
    }
    let accepted = inserted.len() as u64;
    metrics::counter!("siaga_messages_ingested_total").increment(accepted);
    Ok(Stored {
        ids: out,
        accepted,
        duplicates: n as u64 - accepted,
    })
}
