//! `GET /v1/runs/{id}/stream`: the run's events as server-sent events.
//!
//! A new connection gets the current run.state, llm.state, queue.snapshot and guarantee.updated,
//! all carrying the run's latest sequence id, then every later event from the log. With
//! `Last-Event-ID` the missed events are replayed from the log; more than 1,000 behind gets the
//! fresh snapshot instead.

use std::convert::Infallible;
use std::time::Duration;

use axum::extract::{Path, State};
use axum::http::HeaderMap;
use axum::response::sse::{Event, KeepAlive, Sse};
use futures_util::Stream;
use siaga_contract::SseEvent;
use uuid::Uuid;

use crate::error::{AppError, AppResult};
use crate::hub;
use crate::run;
use crate::state::SharedState;
use crate::view;

/// Most events a reconnecting client may have missed before it gets a fresh snapshot instead.
pub const MAX_REPLAY: i64 = 1000;
const PAGE: i64 = 500;

fn frame(seq: i64, name: &str, data: String) -> Event {
    Event::default().id(seq.to_string()).event(name).data(data)
}

fn frame_of(seq: i64, event: &SseEvent) -> AppResult<Event> {
    let data = event.data_json().map_err(|e| AppError::internal(e.to_string()))?;
    Ok(frame(seq, event.name(), data))
}

/// The four events a client needs to draw the run from scratch.
async fn snapshot_frames(state: &SharedState, run_id: Uuid) -> AppResult<(i64, Vec<Event>)> {
    let run = run::load(&state.pool, run_id, false).await?;
    let head = run.last_seq;
    let events = [
        SseEvent::RunState(run.run_state()),
        SseEvent::LlmState(state.extractor.state(run_id)),
        SseEvent::QueueSnapshot(view::snapshot(state, &run).await?),
        SseEvent::GuaranteeUpdated(view::guarantee(state, &run).await?),
    ];
    let frames = events
        .iter()
        .map(|e| frame_of(head, e))
        .collect::<AppResult<_>>()?;
    Ok((head, frames))
}

pub async fn stream(
    State(state): State<SharedState>,
    Path(run_id): Path<Uuid>,
    headers: HeaderMap,
) -> AppResult<Sse<impl Stream<Item = Result<Event, Infallible>>>> {
    let run = run::load(&state.pool, run_id, false).await?;
    let last_event_id = headers
        .get("last-event-id")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.trim().parse::<i64>().ok())
        .filter(|v| *v >= 0);
    let mut wake = state.hub.subscribe(run_id);
    let (mut cursor, initial) = match last_event_id {
        Some(last) if last <= run.last_seq && run.last_seq - last <= MAX_REPLAY => (last, Vec::new()),
        _ => snapshot_frames(&state, run_id).await?,
    };
    metrics::counter!("siaga_sse_connections_total", "resumed" => last_event_id.is_some().to_string())
        .increment(1);

    let stream = async_stream::stream! {
        for f in initial {
            yield Ok(f);
        }
        loop {
            match hub::read_after(&state.pool, run_id, cursor, PAGE).await {
                Ok(events) => {
                    let full = events.len() as i64 == PAGE;
                    for e in events {
                        cursor = e.seq;
                        yield Ok(frame(e.seq, &e.kind, e.data));
                    }
                    if full {
                        continue;
                    }
                }
                Err(error) => tracing::warn!(%error, %run_id, "cannot read run events"),
            }
            tokio::select! {
                _ = wake.changed() => {}
                () = tokio::time::sleep(Duration::from_secs(1)) => {
                    // The run may have expired and been deleted: end the stream then.
                    if let Ok(None) = sqlx::query_scalar!("SELECT 1 AS \"x!\" FROM runs WHERE id = $1", run_id)
                        .fetch_optional(&state.pool).await
                    {
                        break;
                    }
                }
                () = state.shutdown.cancelled() => break,
            }
        }
    };
    Ok(Sse::new(stream).keep_alive(
        KeepAlive::new()
            .interval(Duration::from_secs(15))
            .text("keep-alive"),
    ))
}
