//! Circuit breaker for the LLM endpoint.
//!
//! Opens after `consecutive` failures in a row, or when more than half of the last `window`
//! calls failed; stays open for `cooldown`, then lets one probe through. A successful probe closes
//! it, a failed one opens it again. Quota and authentication errors open it directly with their
//! own reason and reopening time.

use std::collections::VecDeque;
use std::time::Duration;

use chrono::{DateTime, Utc};
use siaga_contract::BreakerReason;

/// Breaker thresholds. The defaults follow the LLM strategy: 5 failures in a row, or more than
/// 50% of the last 20 calls, open it for 30 seconds.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct BreakerConfig {
    pub consecutive: u32,
    pub window: u32,
    pub cooldown: Duration,
    /// How long a 401 or 403 keeps it open before a probe.
    pub auth_cooldown: Duration,
}

impl Default for BreakerConfig {
    fn default() -> Self {
        Self {
            consecutive: 5,
            window: 20,
            cooldown: Duration::from_secs(30),
            auth_cooldown: Duration::from_secs(600),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum State {
    Closed,
    Open {
        until: DateTime<Utc>,
        reason: BreakerReason,
    },
    /// The cooldown is over and one probe is in flight.
    Probing,
}

/// Why a call may not go out now.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rejected {
    pub reason: BreakerReason,
    /// When the breaker lets a call through again.
    pub until: DateTime<Utc>,
}

#[derive(Debug)]
pub struct Breaker {
    config: BreakerConfig,
    state: State,
    failures_in_a_row: u32,
    recent: VecDeque<bool>,
}

impl Breaker {
    pub fn new(config: BreakerConfig) -> Self {
        Self {
            config,
            state: State::Closed,
            failures_in_a_row: 0,
            recent: VecDeque::new(),
        }
    }

    /// Asks to make a call at `now`. After the cooldown the first caller becomes the probe.
    pub fn allow(&mut self, now: DateTime<Utc>) -> Result<(), Rejected> {
        match self.state {
            State::Closed => Ok(()),
            State::Open { until, reason } if now >= until => {
                if reason == BreakerReason::Quota {
                    // A new day: nothing to probe.
                    self.close();
                } else {
                    self.state = State::Probing;
                }
                Ok(())
            }
            State::Open { until, reason } => Err(Rejected { reason, until }),
            State::Probing => Err(Rejected {
                reason: BreakerReason::Errors,
                until: now,
            }),
        }
    }

    /// What a caller would see now, without taking the probe.
    pub fn peek(&self, now: DateTime<Utc>) -> Option<Rejected> {
        match self.state {
            State::Open { until, reason } if now < until => Some(Rejected { reason, until }),
            _ => None,
        }
    }

    fn close(&mut self) {
        self.state = State::Closed;
        self.failures_in_a_row = 0;
        self.recent.clear();
    }

    fn push(&mut self, ok: bool) {
        self.recent.push_back(ok);
        while self.recent.len() > self.config.window as usize {
            self.recent.pop_front();
        }
    }

    pub fn record_success(&mut self) {
        if self.state == State::Probing {
            self.close();
        }
        self.failures_in_a_row = 0;
        self.push(true);
    }

    pub fn record_failure(&mut self, now: DateTime<Utc>) {
        self.failures_in_a_row += 1;
        self.push(false);
        let failed = self.recent.iter().filter(|ok| !**ok).count();
        let window_full = self.recent.len() >= self.config.window as usize;
        if self.state == State::Probing
            || self.failures_in_a_row >= self.config.consecutive
            || (window_full && failed * 2 > self.recent.len())
        {
            self.open(now, self.config.cooldown, BreakerReason::Errors);
        }
    }

    /// A call that ended without telling anything about the endpoint's health (e.g. a 400 for this
    /// request). Ends a probe without a verdict.
    pub fn record_neutral(&mut self) {
        if self.state == State::Probing {
            self.state = State::Closed;
        }
    }

    pub fn open_until(&mut self, until: DateTime<Utc>, reason: BreakerReason) {
        self.state = State::Open { until, reason };
    }

    pub fn open_auth(&mut self, now: DateTime<Utc>) {
        self.open(now, self.config.auth_cooldown, BreakerReason::Auth);
    }

    fn open(&mut self, now: DateTime<Utc>, for_: Duration, reason: BreakerReason) {
        let until = now + chrono::Duration::from_std(for_).unwrap_or(chrono::Duration::MAX);
        self.state = State::Open { until, reason };
        self.failures_in_a_row = 0;
        self.recent.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn t0() -> DateTime<Utc> {
        "2026-12-05T10:00:00Z".parse().expect("time")
    }

    fn secs(s: i64) -> chrono::Duration {
        chrono::Duration::seconds(s)
    }

    #[test]
    fn opens_after_five_failures_in_a_row_then_probes() {
        let mut b = Breaker::new(BreakerConfig::default());
        for _ in 0..4 {
            b.record_failure(t0());
        }
        assert!(b.allow(t0()).is_ok());
        b.record_failure(t0());
        let r = b.allow(t0() + secs(29)).expect_err("open");
        assert_eq!(r.reason, BreakerReason::Errors);
        assert_eq!(r.until, t0() + secs(30));
        // After the cooldown one probe goes through, a second caller waits.
        assert!(b.allow(t0() + secs(30)).is_ok());
        assert!(b.allow(t0() + secs(30)).is_err());
        b.record_success();
        assert!(b.allow(t0() + secs(31)).is_ok());
    }

    #[test]
    fn a_failed_probe_reopens() {
        let mut b = Breaker::new(BreakerConfig::default());
        for _ in 0..5 {
            b.record_failure(t0());
        }
        assert!(b.allow(t0() + secs(30)).is_ok());
        b.record_failure(t0() + secs(31));
        assert!(b.allow(t0() + secs(32)).is_err());
        assert!(b.allow(t0() + secs(61)).is_ok());
    }

    #[test]
    fn opens_when_most_of_the_last_twenty_failed() {
        let mut b = Breaker::new(BreakerConfig::default());
        // Alternate fail, fail, ok: never 5 in a row, but 2/3 of the window fails.
        for i in 0..19 {
            if i % 3 == 2 {
                b.record_success();
            } else {
                b.record_failure(t0());
            }
            assert!(b.allow(t0()).is_ok(), "opened early at {i}");
        }
        b.record_failure(t0());
        assert!(b.allow(t0()).is_err());
    }

    #[test]
    fn half_failing_is_not_enough() {
        let mut b = Breaker::new(BreakerConfig::default());
        for i in 0..40 {
            if i % 2 == 0 {
                b.record_failure(t0());
            } else {
                b.record_success();
            }
        }
        assert!(b.allow(t0()).is_ok());
    }

    #[test]
    fn quota_opens_until_the_reset_and_closes_without_a_probe() {
        let mut b = Breaker::new(BreakerConfig::default());
        let reset = t0() + secs(3600);
        b.open_until(reset, BreakerReason::Quota);
        assert_eq!(b.peek(t0()).map(|r| r.reason), Some(BreakerReason::Quota));
        assert!(b.allow(reset).is_ok());
        assert!(b.allow(reset).is_ok());
    }
}
