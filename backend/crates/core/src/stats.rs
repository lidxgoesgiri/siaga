//! Bounds on a miss rate (k misses among n positives).
//!
//! The calibration scan uses one-sided Clopper–Pearson bounds: it looks at a fixed calibration set
//! once, so a pointwise bound is exact there. The running monitor looks again after every labelled
//! message; a pointwise bound checked that often crosses alpha by chance far more often than delta
//! says (about 14% instead of 2.5% over 300 positives, see the tests), so the monitor uses an
//! anytime-valid confidence sequence instead: its bounds hold at every moment of the run at once,
//! however often they are read.

use statrs::function::beta::{beta_reg, inv_beta_reg, ln_beta};

/// Upper bound U(k, n) = BetaInv(1 − delta; k + 1, n − k); 1 when k = n.
///
/// With n = 149, k = 0 and delta = 0.05 the bound is below 0.02.
///
/// No positives (n = 0) tell nothing, so the bound is 1. A `k` above `n` is clamped to `n`.
pub fn cp_upper(k: u64, n: u64, delta: f64) -> f64 {
    let k = k.min(n);
    if k == n {
        return 1.0;
    }
    clamp01(inv_beta_reg(k as f64 + 1.0, (n - k) as f64, 1.0 - delta))
}

/// Lower bound L(k, n) = BetaInv(delta; k, n − k + 1); 0 when k = 0. The alarm fires while
/// the running lower bound is above alpha.
///
/// A `k` above `n` is clamped to `n`.
pub fn cp_lower(k: u64, n: u64, delta: f64) -> f64 {
    let k = k.min(n);
    if k == 0 {
        return 0.0;
    }
    clamp01(inv_beta_reg(k as f64, (n - k + 1) as f64, delta))
}

fn clamp01(x: f64) -> f64 {
    x.clamp(0.0, 1.0)
}

/// Bisection steps for the confidence sequence; 2^-80 is far below any printed digit.
const CS_STEPS: usize = 80;

/// ln of the test martingale against "the miss rate is at most `p`": the likelihood of the data
/// under rates above `p`, averaged with a uniform prior on (p, 1], over its likelihood at `p`.
/// Under any rate at or below `p` it is a nonnegative supermartingale, so by Ville's inequality it
/// ever reaches 1/delta with probability at most delta.
fn ln_mixture_above(k: u64, n: u64, p: f64) -> f64 {
    let (a, b) = (k as f64 + 1.0, (n - k) as f64 + 1.0);
    let tail = 1.0 - beta_reg(a, b, p);
    if tail <= 0.0 {
        return f64::NEG_INFINITY;
    }
    ln_beta(a, b) + tail.ln() - (1.0 - p).ln() - k as f64 * p.ln() - (n - k) as f64 * (1.0 - p).ln()
}

/// [`ln_mixture_above`] mirrored: against "the miss rate is at least `p`", prior uniform on [0, p).
fn ln_mixture_below(k: u64, n: u64, p: f64) -> f64 {
    let (a, b) = (k as f64 + 1.0, (n - k) as f64 + 1.0);
    let head = beta_reg(a, b, p);
    if head <= 0.0 {
        return f64::NEG_INFINITY;
    }
    ln_beta(a, b) + head.ln() - p.ln() - k as f64 * p.ln() - (n - k) as f64 * (1.0 - p).ln()
}

/// Anytime-valid lower bound: the smallest rate the mixture test above does not reject at
/// `delta`. With probability at least 1 − delta it stays at or below the true rate at every n of
/// the run, so an alarm on it does not fire by chance more often than delta, however often it is
/// read. 0 when k = 0. A `k` above `n` is clamped to `n`.
pub fn cs_lower(k: u64, n: u64, delta: f64) -> f64 {
    let k = k.min(n);
    if k == 0 {
        return 0.0;
    }
    let level = (1.0 / delta).ln();
    let (mut lo, mut hi) = (1e-12, k as f64 / n as f64);
    for _ in 0..CS_STEPS {
        let mid = 0.5 * (lo + hi);
        if ln_mixture_above(k, n, mid) >= level {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    clamp01(hi)
}

/// Anytime-valid upper bound, the mirror of [`cs_lower`]; 1 when k = n or n = 0.
pub fn cs_upper(k: u64, n: u64, delta: f64) -> f64 {
    let k = k.min(n);
    if k == n {
        return 1.0;
    }
    let level = (1.0 / delta).ln();
    let (mut lo, mut hi) = (k as f64 / n as f64, 1.0 - 1e-12);
    for _ in 0..CS_STEPS {
        let mid = 0.5 * (lo + hi);
        if ln_mixture_below(k, n, mid) >= level {
            hi = mid;
        } else {
            lo = mid;
        }
    }
    clamp01(lo)
}

/// The largest threshold whose Clopper–Pearson upper bound on the miss rate stays at or below
/// `alpha`, from the scores of the calibration positives (fixed-sequence scan from low to high
/// thresholds, stopping at the first failure; valid at level `delta` because the miss rate only
/// grows with the threshold).
///
/// Candidate thresholds are the positives' own scores: a positive counts as missed when its score
/// is strictly below the threshold. Returns `None` when even the lowest candidate fails, which
/// happens when there are too few positives for `alpha`.
pub fn certify_threshold(positive_scores: &[f64], alpha: f64, delta: f64) -> Option<CertifiedThreshold> {
    let mut scores: Vec<f64> = positive_scores
        .iter()
        .copied()
        .filter(|s| s.is_finite())
        .collect();
    scores.sort_by(f64::total_cmp);
    scores.dedup();
    let n = positive_scores.len() as u64;
    let mut best = None;
    for &tau in &scores {
        let k = positive_scores.iter().filter(|&&s| s < tau).count() as u64;
        let ucb = cp_upper(k, n, delta);
        if ucb > alpha {
            break;
        }
        best = Some(CertifiedThreshold { tau, k, n, ucb });
    }
    best
}

/// A threshold from [`certify_threshold`].
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CertifiedThreshold {
    pub tau: f64,
    /// Positives strictly below `tau`.
    pub k: u64,
    pub n: u64,
    pub ucb: f64,
}

/// Running miss rate of one guarantee during a run, from labelled positives.
///
/// Feeds the guarantee panel: the point estimate, the anytime-valid bounds ([`cs_lower`],
/// [`cs_upper`]) and the alarm, which fires only on evidence of a violation (lower bound above
/// alpha). With few labels the upper bound is almost always above alpha, so an alarm on the upper
/// bound would fire all the time.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct MissMonitor {
    /// Labelled positives seen.
    pub n: u64,
    /// Of those, the ones that stayed below the line.
    pub missed: u64,
}

/// What [`MissMonitor::snapshot`] reports.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MissSnapshot {
    pub n: u64,
    pub missed: u64,
    /// `missed / n`; `None` before the first labelled positive.
    pub fnr: Option<f64>,
    pub lcb: Option<f64>,
    pub ucb: Option<f64>,
    pub alarm: bool,
}

impl MissMonitor {
    pub fn new() -> Self {
        Self::default()
    }

    /// Records one labelled positive; `missed` when it stayed below the line.
    pub fn record(&mut self, missed: bool) {
        self.n += 1;
        if missed {
            self.missed += 1;
        }
    }

    /// The running rate with anytime-valid bounds at `delta`, and whether the lower bound exceeds
    /// `alpha`.
    pub fn snapshot(&self, alpha: f64, delta: f64) -> MissSnapshot {
        if self.n == 0 {
            return MissSnapshot {
                n: 0,
                missed: 0,
                fnr: None,
                lcb: None,
                ucb: None,
                alarm: false,
            };
        }
        let lcb = cs_lower(self.missed, self.n, delta);
        MissSnapshot {
            n: self.n,
            missed: self.missed,
            fnr: Some(self.missed as f64 / self.n as f64),
            lcb: Some(lcb),
            ucb: Some(cs_upper(self.missed, self.n, delta)),
            alarm: lcb > alpha,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn close(a: f64, b: f64, tol: f64) -> bool {
        (a - b).abs() <= tol
    }

    #[test]
    fn upper_bound_at_149_without_misses_is_below_two_percent() {
        let u = cp_upper(0, 149, 0.05);
        assert!(u < 0.02, "U(0, 149) = {u}");
        // k = 0 has the closed form 1 − delta^(1/n).
        assert!(close(u, 1.0 - 0.05f64.powf(1.0 / 149.0), 1e-12), "{u}");
        // 148 positives are not enough for alpha = 2%.
        assert!(cp_upper(0, 148, 0.05) > 0.02);
    }

    #[test]
    fn delta_half_needs_183_positives() {
        assert!(cp_upper(0, 183, 0.025) <= 0.02);
        assert!(cp_upper(0, 182, 0.025) > 0.02);
    }

    #[test]
    fn upper_bound_matches_the_calibration_fixture() {
        // ucb values in the fixture come from scipy's beta.ppf, rounded to 6 decimals.
        let cases = [
            (5, 603, 0.025, 0.019244),
            (0, 201, 0.025, 0.018185),
            (19, 603, 0.025, 0.048769),
            (3, 201, 0.025, 0.042996),
            (45, 603, 0.025, 0.098584),
            (11, 201, 0.025, 0.095809),
        ];
        for (k, n, delta, expected) in cases {
            let u = cp_upper(k, n, delta);
            assert!(close(u, expected, 1e-6), "U({k}, {n}) = {u}, expected {expected}");
        }
    }

    #[test]
    fn known_two_sided_interval() {
        // 95% two-sided Clopper–Pearson for 5 of 20: [0.0866, 0.4910] (standard tables).
        assert!(close(cp_lower(5, 20, 0.025), 0.086571, 1e-5));
        assert!(close(cp_upper(5, 20, 0.025), 0.491046, 1e-5));
    }

    #[test]
    fn edges() {
        assert_eq!(cp_upper(10, 10, 0.05), 1.0);
        assert_eq!(cp_lower(0, 10, 0.05), 0.0);
        assert_eq!(cp_upper(0, 0, 0.05), 1.0);
        assert_eq!(cp_lower(0, 0, 0.05), 0.0);
        // All missed: L = delta^(1/n).
        assert!(close(cp_lower(10, 10, 0.05), 0.05f64.powf(0.1), 1e-12));
        // k above n is clamped.
        assert_eq!(cp_upper(12, 10, 0.05), 1.0);
    }

    #[test]
    fn bounds_bracket_the_estimate_and_move_with_k() {
        let n = 200;
        let mut last_upper = 0.0;
        for k in 0..=n {
            let p = k as f64 / n as f64;
            let (lo, hi) = (cp_lower(k, n, 0.05), cp_upper(k, n, 0.05));
            assert!(lo <= p && p <= hi, "k = {k}: {lo} <= {p} <= {hi}");
            assert!(hi >= last_upper);
            last_upper = hi;
        }
    }

    #[test]
    fn certify_picks_the_largest_threshold_that_holds() {
        // 300 positives with scores 1..=300 / 300.
        let scores: Vec<f64> = (1..=300).map(|i| i as f64 / 300.0).collect();
        let c = certify_threshold(&scores, 0.05, 0.025).expect("certifiable");
        assert!(c.ucb <= 0.05);
        assert_eq!(c.n, 300);
        assert_eq!(c.k, scores.iter().filter(|&&s| s < c.tau).count() as u64);
        // The next candidate fails.
        assert!(cp_upper(c.k + 1, 300, 0.025) > 0.05);
    }

    #[test]
    fn certify_fails_with_too_few_positives() {
        let scores: Vec<f64> = (1..=100).map(|i| i as f64 / 100.0).collect();
        assert_eq!(certify_threshold(&scores, 0.02, 0.025), None);
        assert_eq!(certify_threshold(&[], 0.1, 0.025), None);
    }

    #[test]
    fn the_confidence_sequence_matches_its_reference_values() {
        // From an independent implementation (scipy's betaln and betainc, bisection).
        let cases = [
            (54, 239, 0.1408, 0.3207),
            (39, 239, 0.0901, 0.2486),
            (22, 239, 0.0386, 0.1617),
            (16, 196, 0.0286, 0.1561),
            (30, 100, 0.1641, 0.4558),
            (1, 3, 0.0021, 0.9521),
        ];
        for (k, n, lower, upper) in cases {
            assert!(
                close(cs_lower(k, n, 0.025), lower, 1e-3),
                "L({k}, {n}) = {}",
                cs_lower(k, n, 0.025)
            );
            assert!(
                close(cs_upper(k, n, 0.025), upper, 1e-3),
                "U({k}, {n}) = {}",
                cs_upper(k, n, 0.025)
            );
        }
        assert_eq!(cs_lower(0, 50, 0.025), 0.0);
        assert_eq!(cs_upper(50, 50, 0.025), 1.0);
        assert_eq!(cs_upper(0, 0, 0.025), 1.0);
    }

    #[test]
    fn the_confidence_sequence_is_wider_than_the_pointwise_interval() {
        for n in [5u64, 20, 80, 239] {
            for k in 0..=n {
                let (lo, hi) = (cs_lower(k, n, 0.025), cs_upper(k, n, 0.025));
                let p = k as f64 / n as f64;
                assert!(lo <= cp_lower(k, n, 0.025) + 1e-9 && lo <= p, "L({k}, {n})");
                assert!(hi >= cp_upper(k, n, 0.025) - 1e-9 && hi >= p, "U({k}, {n})");
            }
        }
    }

    /// Reading the bound after every positive: the pointwise bound crosses alpha by chance far more
    /// often than delta; the confidence sequence does not.
    #[test]
    fn checking_after_every_positive_does_not_inflate_false_alarms() {
        let (alpha, delta, trials, length) = (0.05, 0.025, 200, 300);
        let mut state: u64 = 0x5eed_2026_1214;
        let mut uniform = || {
            // splitmix64: fixed seed, no dependency.
            state = state.wrapping_add(0x9e37_79b9_7f4a_7c15);
            let mut z = state;
            z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
            z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
            (z ^ (z >> 31)) as f64 / u64::MAX as f64
        };
        let (mut anytime, mut pointwise) = (0, 0);
        for _ in 0..trials {
            let (mut k, mut fired_cs, mut fired_cp) = (0u64, false, false);
            for n in 1..=length {
                k += u64::from(uniform() < alpha);
                fired_cp |= cp_lower(k, n, delta) > alpha;
                if n % 5 == 0 {
                    fired_cs |= cs_lower(k, n, delta) > alpha;
                }
            }
            anytime += u32::from(fired_cs);
            pointwise += u32::from(fired_cp);
        }
        // delta allows 5 of 200; the pointwise bound fires several times that.
        assert!(anytime <= 5, "anytime-valid: {anytime} of {trials}");
        assert!(pointwise >= 15, "pointwise: {pointwise} of {trials}");
    }

    #[test]
    fn monitor_alarms_only_on_evidence() {
        let mut m = MissMonitor::new();
        assert_eq!(m.snapshot(0.05, 0.05).fnr, None);
        // One miss in three: the upper bound is far above alpha, but there is no evidence yet.
        m.record(true);
        m.record(false);
        m.record(false);
        let s = m.snapshot(0.05, 0.05);
        assert!(s.ucb.expect("ucb") > 0.05);
        assert!(!s.alarm);
        // Thirty misses in a hundred is evidence.
        let mut m = MissMonitor::new();
        for i in 0..100 {
            m.record(i % 10 < 3);
        }
        let s = m.snapshot(0.05, 0.05);
        assert_eq!((s.n, s.missed), (100, 30));
        assert!(s.alarm, "{s:?}");
    }
}
