//! The LLM's daily and per-run request counts in Postgres (`runs.llm_used`, `llm_daily`), so a
//! restart or a second instance cannot hand out the quota again.

use async_trait::async_trait;
use chrono::NaiveDate;
use siaga_llm::ledger::{QuotaLedger, Refused, Taken};
use sqlx::PgPool;
use uuid::Uuid;

#[derive(Debug, Clone)]
pub struct PgQuotaLedger {
    pool: PgPool,
}

impl PgQuotaLedger {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }

    /// Requests counted on `day` and by each live run, for the extractor's in-memory mirror
    /// right after a restart.
    pub async fn counts(&self, day: NaiveDate) -> sqlx::Result<(u64, Vec<(Uuid, u64)>)> {
        let day_used = sqlx::query_scalar!("SELECT used FROM llm_daily WHERE day = $1", day)
            .fetch_optional(&self.pool)
            .await?
            .unwrap_or(0);
        let runs = sqlx::query!("SELECT id, llm_used FROM runs WHERE expires_at > now() AND llm_used > 0")
            .fetch_all(&self.pool)
            .await?;
        Ok((
            u64::try_from(day_used).unwrap_or(0),
            runs.into_iter()
                .map(|r| (r.id, u64::try_from(r.llm_used).unwrap_or(0)))
                .collect(),
        ))
    }

    /// One transaction: the run row's lock serialises the run's requests, and the day row's
    /// conditional upsert serialises the day's. A refusal rolls back, so nothing is counted.
    pub async fn try_take(
        &self,
        run_id: Uuid,
        day: NaiveDate,
        per_run: u64,
        per_day: u64,
    ) -> sqlx::Result<Result<Taken, Refused>> {
        let per_run = i32::try_from(per_run).unwrap_or(i32::MAX);
        let per_day = i32::try_from(per_day).unwrap_or(i32::MAX);
        let mut tx = self.pool.begin().await?;
        let run_used = sqlx::query_scalar!("SELECT llm_used FROM runs WHERE id = $1 FOR UPDATE", run_id)
            .fetch_optional(&mut *tx)
            .await?;
        // A deleted run has no budget left.
        let Some(run_used) = run_used else {
            return Ok(Err(Refused::Run));
        };
        if run_used >= per_run {
            return Ok(Err(Refused::Run));
        }
        if per_day < 1 {
            return Ok(Err(Refused::Day));
        }
        let day_used = sqlx::query_scalar!(
            "INSERT INTO llm_daily (day, used) VALUES ($1, 1)
             ON CONFLICT (day) DO UPDATE SET used = llm_daily.used + 1 WHERE llm_daily.used < $2
             RETURNING used",
            day,
            per_day
        )
        .fetch_optional(&mut *tx)
        .await?;
        let Some(day_used) = day_used else {
            return Ok(Err(Refused::Day));
        };
        let run_used = sqlx::query_scalar!(
            "UPDATE runs SET llm_used = llm_used + 1 WHERE id = $1 RETURNING llm_used",
            run_id
        )
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(Ok(Taken {
            run_used: u64::try_from(run_used).unwrap_or(0),
            day_used: u64::try_from(day_used).unwrap_or(0),
        }))
    }
}

#[async_trait]
impl QuotaLedger for PgQuotaLedger {
    async fn take(
        &self,
        run_id: Uuid,
        day: NaiveDate,
        per_run: u64,
        per_day: u64,
    ) -> Result<Result<Taken, Refused>, String> {
        self.try_take(run_id, day, per_run, per_day)
            .await
            .map_err(|e| e.to_string())
    }
}
