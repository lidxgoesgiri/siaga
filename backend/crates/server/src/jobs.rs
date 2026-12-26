//! The Postgres job queue: claim with `FOR UPDATE SKIP LOCKED`, lease, retry, park.
//!
//! A claimed job is `running` until its lease ends. A worker that dies leaves the lease to run
//! out, and the next claim takes the job again; consumers are idempotent (results are inserted
//! with `ON CONFLICT DO NOTHING`), so a job that ran twice has one effect. Finished jobs are
//! deleted; a job that failed `max_attempts` times is parked as `failed` for inspection.

use std::time::Duration;

use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum JobKind {
    Gate,
    Extract,
    Cluster,
    Draft,
}

impl JobKind {
    pub fn as_str(self) -> &'static str {
        match self {
            JobKind::Gate => "gate",
            JobKind::Extract => "extract",
            JobKind::Cluster => "cluster",
            JobKind::Draft => "draft",
        }
    }
}

/// A claimed job.
#[derive(Debug, Clone, sqlx::FromRow)]
pub struct Job {
    pub id: i64,
    pub run_id: Uuid,
    pub message_id: Uuid,
    pub purpose: Option<String>,
    pub attempts: i32,
}

/// Claims up to `limit` ready jobs of `kind`: queued ones whose time has come, and running ones
/// whose lease has run out (their worker died).
pub async fn claim(
    pool: &PgPool,
    kind: JobKind,
    limit: i64,
    lease: Duration,
    worker: &str,
) -> sqlx::Result<Vec<Job>> {
    let lease_s = lease.as_secs_f64();
    let rows = sqlx::query!(
        r#"
        WITH ready AS (
            SELECT id FROM jobs
             WHERE kind = $1
               AND ((status = 'queued' AND run_after <= now())
                    OR (status = 'running' AND lease_until < now()))
             ORDER BY id
             LIMIT $2
             FOR UPDATE SKIP LOCKED
        )
        UPDATE jobs j
           SET status = 'running',
               attempts = j.attempts + 1,
               lease_until = now() + make_interval(secs => $3),
               locked_by = $4
          FROM ready r
         WHERE j.id = r.id
        RETURNING j.id, j.run_id, j.message_id, j.purpose, j.attempts
        "#,
        kind.as_str(),
        limit,
        lease_s,
        worker
    )
    .fetch_all(pool)
    .await?;
    let mut jobs: Vec<Job> = rows
        .into_iter()
        .map(|r| Job {
            id: r.id,
            run_id: r.run_id,
            message_id: r.message_id,
            purpose: r.purpose,
            attempts: r.attempts,
        })
        .collect();
    jobs.sort_by_key(|j| j.id);
    Ok(jobs)
}

const CLAIM_MESSAGE: &str = "UPDATE jobs
        SET status = 'running', attempts = attempts + 1,
            lease_until = now() + make_interval(secs => $3), locked_by = $4
      WHERE kind = $1 AND message_id = $2 AND status = 'queued'
  RETURNING id, run_id, message_id, purpose, attempts";

/// Claims the queued job of one message, out of the queue's order. `None` when a worker has
/// taken it already.
pub async fn claim_message(
    pool: &PgPool,
    kind: JobKind,
    message_id: Uuid,
    lease: Duration,
    worker: &str,
) -> sqlx::Result<Option<Job>> {
    sqlx::query_as::<_, Job>(CLAIM_MESSAGE)
        .bind(kind.as_str())
        .bind(message_id)
        .bind(lease.as_secs_f64())
        .bind(worker)
        .fetch_optional(pool)
        .await
}

/// Deletes finished jobs.
pub async fn complete(conn: &mut PgConnection, ids: &[i64]) -> sqlx::Result<()> {
    sqlx::query!("DELETE FROM jobs WHERE id = ANY($1)", ids)
        .execute(conn)
        .await?;
    Ok(())
}

/// Puts failed jobs back with a backoff, or parks them once they used up their attempts.
pub async fn fail(pool: &PgPool, ids: &[i64], error: &str, max_attempts: i32) -> sqlx::Result<()> {
    let error: String = error.chars().take(500).collect();
    sqlx::query!(
        r#"
        UPDATE jobs
           SET status = CASE WHEN attempts >= $3 THEN 'failed' ELSE 'queued' END,
               run_after = now() + make_interval(secs => least(60, 2 ^ attempts)),
               lease_until = NULL,
               locked_by = NULL,
               last_error = $2
         WHERE id = ANY($1)
        "#,
        ids,
        error,
        max_attempts
    )
    .execute(pool)
    .await?;
    metrics::counter!("siaga_job_failures_total").increment(ids.len() as u64);
    Ok(())
}

/// Hands claimed jobs back untouched (used when a worker drains on shutdown).
pub async fn release(pool: &PgPool, ids: &[i64]) -> sqlx::Result<()> {
    sqlx::query!(
        "UPDATE jobs SET status = 'queued', attempts = greatest(attempts - 1, 0), lease_until = NULL,
                locked_by = NULL WHERE id = ANY($1) AND status = 'running'",
        ids
    )
    .execute(pool)
    .await?;
    Ok(())
}

/// Enqueues one job per message (skipping messages that already have one of this kind) and
/// notifies the workers on commit.
pub async fn enqueue(
    conn: &mut PgConnection,
    kind: JobKind,
    run_ids: &[Uuid],
    message_ids: &[Uuid],
    purposes: &[Option<String>],
) -> sqlx::Result<u64> {
    if message_ids.is_empty() {
        return Ok(0);
    }
    let done = sqlx::query!(
        "INSERT INTO jobs (kind, run_id, message_id, purpose)
         SELECT $1, * FROM UNNEST($2::uuid[], $3::uuid[], $4::text[])
         ON CONFLICT (kind, message_id) DO NOTHING",
        kind.as_str(),
        run_ids,
        message_ids,
        purposes as &[Option<String>]
    )
    .execute(&mut *conn)
    .await?;
    sqlx::query!(
        "SELECT pg_notify($1, $2)",
        crate::hub::JOBS_CHANNEL,
        kind.as_str()
    )
    .execute(&mut *conn)
    .await?;
    Ok(done.rows_affected())
}

/// Queued gate jobs (for backpressure and `/metrics`).
pub async fn depth(pool: &PgPool) -> sqlx::Result<Vec<(String, String, i64)>> {
    let rows = sqlx::query!(r#"SELECT kind, status, count(*) AS "n!" FROM jobs GROUP BY kind, status"#)
        .fetch_all(pool)
        .await?;
    Ok(rows.into_iter().map(|r| (r.kind, r.status, r.n)).collect())
}
