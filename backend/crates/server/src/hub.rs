//! The run event log (`run_events`) and the in-process fan-out that wakes SSE streams.
//!
//! Events are appended inside the transaction that makes the change they describe, so an event
//! exists exactly when its change does. Commit triggers `NOTIFY siaga_events`; a LISTEN task in
//! every process wakes that process's streams. Streams also poll every 5 seconds, so a lost
//! notification only adds latency.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

use siaga_contract::SseEvent;
use sqlx::PgConnection;
use sqlx::postgres::PgListener;
use tokio::sync::watch;
use uuid::Uuid;

use crate::state::SharedState;

pub const EVENTS_CHANNEL: &str = "siaga_events";
pub const JOBS_CHANNEL: &str = "siaga_jobs";

/// Appends `events` to the run's log and returns the last sequence id. Call inside the
/// transaction of the change; the notification goes out on commit.
pub async fn append(conn: &mut PgConnection, run_id: Uuid, events: &[SseEvent]) -> sqlx::Result<i64> {
    if events.is_empty() {
        return sqlx::query_scalar!("SELECT last_seq FROM runs WHERE id = $1", run_id)
            .fetch_one(&mut *conn)
            .await;
    }
    let n = events.len() as i64;
    let last = sqlx::query_scalar!(
        "UPDATE runs SET last_seq = last_seq + $2 WHERE id = $1 RETURNING last_seq",
        run_id,
        n
    )
    .fetch_one(&mut *conn)
    .await?;
    let first = last - n + 1;
    let seqs: Vec<i64> = (first..=last).collect();
    let kinds: Vec<String> = events.iter().map(|e| e.name().to_owned()).collect();
    let payloads: Vec<serde_json::Value> = events
        .iter()
        .map(|e| serde_json::to_value(e).map(|mut v| v["data"].take()))
        .collect::<Result<_, _>>()
        .map_err(|e| sqlx::Error::Encode(Box::new(e)))?;
    sqlx::query!(
        "INSERT INTO run_events (run_id, seq, kind, payload)
         SELECT $1, * FROM UNNEST($2::bigint[], $3::text[], $4::jsonb[])",
        run_id,
        &seqs,
        &kinds,
        &payloads
    )
    .execute(&mut *conn)
    .await?;
    sqlx::query!("SELECT pg_notify($1, $2)", EVENTS_CHANNEL, run_id.to_string())
        .execute(&mut *conn)
        .await?;
    Ok(last)
}

/// One stored event, ready for the wire.
#[derive(Debug, Clone)]
pub struct StoredEvent {
    pub seq: i64,
    pub kind: String,
    pub data: String,
}

/// Events of the run after `after`, oldest first.
pub async fn read_after(
    pool: &sqlx::PgPool,
    run_id: Uuid,
    after: i64,
    limit: i64,
) -> sqlx::Result<Vec<StoredEvent>> {
    let rows = sqlx::query!(
        "SELECT seq, kind, payload FROM run_events WHERE run_id = $1 AND seq > $2 ORDER BY seq LIMIT $3",
        run_id,
        after,
        limit
    )
    .fetch_all(pool)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| StoredEvent {
            seq: r.seq,
            kind: r.kind,
            data: r.payload.to_string(),
        })
        .collect())
}

/// Per-run wake-ups for the SSE streams of this process.
#[derive(Debug, Default)]
pub struct EventHub {
    runs: Mutex<HashMap<Uuid, watch::Sender<u64>>>,
}

impl EventHub {
    /// A receiver that changes whenever the run has new events.
    pub fn subscribe(&self, run_id: Uuid) -> watch::Receiver<u64> {
        let mut runs = self.runs.lock().unwrap_or_else(|p| p.into_inner());
        runs.entry(run_id)
            .or_insert_with(|| watch::channel(0).0)
            .subscribe()
    }

    /// Wakes the streams of `run_id`.
    pub fn notify(&self, run_id: Uuid) {
        let runs = self.runs.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(wake) = runs.get(&run_id) {
            wake.send_modify(|n| *n = n.wrapping_add(1));
        }
    }

    /// The runs with a viewer in this process. Drops the channels of the others.
    pub fn watched(&self) -> Vec<Uuid> {
        let mut runs = self.runs.lock().unwrap_or_else(|p| p.into_inner());
        runs.retain(|_, wake| wake.receiver_count() > 0);
        runs.keys().copied().collect()
    }

    pub fn streams(&self) -> usize {
        let runs = self.runs.lock().unwrap_or_else(|p| p.into_inner());
        runs.values().map(|wake| wake.receiver_count()).sum()
    }
}

/// LISTENs for event and job notifications until shutdown, reconnecting after errors.
pub async fn listen(state: SharedState) {
    let mut backoff = Duration::from_millis(250);
    loop {
        if state.shutdown.is_cancelled() {
            return;
        }
        match listen_once(&state).await {
            Ok(()) => return,
            Err(error) => {
                tracing::warn!(%error, "notification listener failed; reconnecting");
                tokio::select! {
                    () = tokio::time::sleep(backoff) => {}
                    () = state.shutdown.cancelled() => return,
                }
                backoff = (backoff * 2).min(Duration::from_secs(10));
            }
        }
    }
}

async fn listen_once(state: &SharedState) -> sqlx::Result<()> {
    let mut listener = PgListener::connect_with(&state.pool).await?;
    listener.listen_all([EVENTS_CHANNEL, JOBS_CHANNEL]).await?;
    loop {
        let notification = tokio::select! {
            n = listener.recv() => n?,
            () = state.shutdown.cancelled() => return Ok(()),
        };
        match notification.channel() {
            EVENTS_CHANNEL => {
                if let Ok(run_id) = notification.payload().parse() {
                    state.hub.notify(run_id);
                }
            }
            JOBS_CHANNEL => state.jobs_ready.notify_waiters(),
            _ => {}
        }
    }
}
