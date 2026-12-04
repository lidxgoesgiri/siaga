//! Where the daily and per-run request counts are kept.
//!
//! By default the extractor counts in memory, which resets when the process restarts (a free
//! instance that sleeps would hand out a fresh daily quota every time it wakes). A
//! [`QuotaLedger`] keeps the counts elsewhere, e.g. in Postgres (the server's), and takes one
//! request from the run's and the day's budget together: both counts go up or neither does.

use async_trait::async_trait;
use chrono::NaiveDate;
use uuid::Uuid;

/// The counts after one request was taken.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Taken {
    pub run_used: u64,
    pub day_used: u64,
}

/// Which budget had nothing left. Nothing was counted.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refused {
    Run,
    Day,
}

#[async_trait]
pub trait QuotaLedger: Send + Sync + std::fmt::Debug {
    /// Counts one request against `run_id` (at most `per_run`) and the UTC `day` (at most
    /// `per_day`), atomically. `Err` means the ledger could not be reached; the caller then makes
    /// no request.
    async fn take(
        &self,
        run_id: Uuid,
        day: NaiveDate,
        per_run: u64,
        per_day: u64,
    ) -> Result<Result<Taken, Refused>, String>;
}
