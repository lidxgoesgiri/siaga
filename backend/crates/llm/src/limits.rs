//! Local limits: requests per minute (sliding window) and the daily quota.

use std::collections::VecDeque;
use std::time::Duration;

use chrono::{DateTime, NaiveDate, Utc};

use crate::clock::next_utc_midnight;

/// At most `limit` starts in any 60-second window.
#[derive(Debug)]
pub struct MinuteWindow {
    limit: usize,
    starts: VecDeque<DateTime<Utc>>,
}

impl MinuteWindow {
    pub fn new(limit: u32) -> Self {
        Self {
            limit: limit.max(1) as usize,
            starts: VecDeque::new(),
        }
    }

    /// Takes a slot at `now`, or says how long to wait for one.
    pub fn try_acquire(&mut self, now: DateTime<Utc>) -> Result<(), Duration> {
        let window = chrono::Duration::seconds(60);
        while self.starts.front().is_some_and(|&t| now - t >= window) {
            self.starts.pop_front();
        }
        if self.starts.len() < self.limit {
            self.starts.push_back(now);
            return Ok(());
        }
        let oldest = self.starts.front().copied().unwrap_or(now);
        let wait = (oldest + window - now).to_std().unwrap_or(Duration::ZERO);
        Err(wait.max(Duration::from_millis(1)))
    }
}

/// Requests per UTC day. Failed requests count too, as they do at OpenRouter.
#[derive(Debug)]
pub struct DailyQuota {
    limit: u64,
    day: Option<NaiveDate>,
    used: u64,
}

impl DailyQuota {
    pub fn new(limit: u32) -> Self {
        Self {
            limit: u64::from(limit),
            day: None,
            used: 0,
        }
    }

    fn roll(&mut self, now: DateTime<Utc>) {
        if self.day != Some(now.date_naive()) {
            self.day = Some(now.date_naive());
            self.used = 0;
        }
    }

    /// Counts one request, or returns when the quota resets.
    pub fn try_take(&mut self, now: DateTime<Utc>) -> Result<(), DateTime<Utc>> {
        self.roll(now);
        if self.used >= self.limit {
            return Err(next_utc_midnight(now));
        }
        self.used += 1;
        Ok(())
    }

    /// Requests counted today.
    pub fn used(&mut self, now: DateTime<Utc>) -> u64 {
        self.roll(now);
        self.used
    }

    /// Replaces today's count with one kept elsewhere (see `ledger`).
    pub fn set_used(&mut self, now: DateTime<Utc>, used: u64) {
        self.roll(now);
        self.used = used;
    }

    pub fn left(&mut self, now: DateTime<Utc>) -> u64 {
        self.roll(now);
        self.limit.saturating_sub(self.used)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn t(s: &str) -> DateTime<Utc> {
        s.parse().expect("time")
    }

    #[test]
    fn window_admits_the_limit_then_waits_for_the_oldest() {
        let mut w = MinuteWindow::new(3);
        let start = t("2026-12-05T10:00:00Z");
        for i in 0..3 {
            assert!(w.try_acquire(start + chrono::Duration::seconds(i * 10)).is_ok());
        }
        let wait = w
            .try_acquire(start + chrono::Duration::seconds(30))
            .expect_err("full");
        assert_eq!(wait, Duration::from_secs(30));
        assert!(w.try_acquire(start + chrono::Duration::seconds(60)).is_ok());
    }

    #[test]
    fn quota_resets_at_utc_midnight() {
        let mut q = DailyQuota::new(2);
        let now = t("2026-12-05T23:59:00Z");
        assert!(q.try_take(now).is_ok());
        assert!(q.try_take(now).is_ok());
        assert_eq!(q.try_take(now), Err(t("2026-12-06T00:00:00Z")));
        assert_eq!(q.left(now), 0);
        assert!(q.try_take(t("2026-12-06T00:00:01Z")).is_ok());
    }
}
