//! Decision receipts and the audit draw.
//!
//! A receipt holds everything needed to reproduce one gate decision: model and calibration
//! versions, alpha, the thresholds, the scores and the gate value. The audit draw is a pure
//! function of the run's seed and the message id, so the same message is drawn again on a retry
//! and anyone holding the receipt can check the draw.

use siaga_contract::{Probability, Receipt, Timestamp};
use uuid::Uuid;

use crate::gate::gate_value;
use crate::{Gate, GateDecision, Scores, Thresholds};

/// The parts of a receipt that come from the worker rather than the gate.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct DecisionContext {
    pub decided_at: Timestamp,
    /// Time from claiming the job to the decision.
    pub latency_ms: f64,
    pub audit_rate: Probability,
    pub audit_seed: u64,
}

/// The receipt for one decision.
pub fn receipt(
    gate: &dyn Gate,
    scores: &Scores,
    thresholds: &Thresholds,
    decision: &GateDecision,
    context: &DecisionContext,
) -> Receipt {
    Receipt {
        model_id: gate.model_id().to_string(),
        model_version: gate.model_version().to_string(),
        calibration_version: gate.calibration_version().to_string(),
        alpha: thresholds.alpha,
        tau0: thresholds.tau0,
        tau1: thresholds.tau1,
        s0: scores.s0,
        s1: scores.s1,
        g: decision.g,
        passed: decision.passed,
        decided_at: context.decided_at,
        latency_ms: context.latency_ms,
        audit_rate: context.audit_rate,
        audit_seed: context.audit_seed,
    }
}

/// Recomputes the decision from the receipt's own scores and thresholds. `true` when `g` and
/// `passed` agree with them (to rounding of `g`).
pub fn receipt_is_consistent(receipt: &Receipt) -> bool {
    let d = gate_value(receipt.s0, receipt.s1, receipt.tau0, receipt.tau1);
    d.passed == receipt.passed && (d.g - receipt.g).abs() <= 1e-9 * d.g.abs().max(1.0)
}

/// Whether the message is drawn for the audit sample at `rate`.
///
/// Deterministic in (`seed`, `message_id`) and uniform over messages: the share drawn converges
/// to `rate`. The server applies it to messages below the line.
pub fn audit_draw(seed: u64, message_id: Uuid, rate: Probability) -> bool {
    if rate <= 0.0 {
        return false;
    }
    if rate >= 1.0 {
        return true;
    }
    let (hi, lo) = message_id.as_u64_pair();
    let h = splitmix64(splitmix64(seed ^ hi) ^ lo);
    // Top 53 bits as a uniform number in [0, 1).
    let u = (h >> 11) as f64 / (1u64 << 53) as f64;
    u < rate
}

fn splitmix64(x: u64) -> u64 {
    let mut z = x.wrapping_add(0x9E37_79B9_7F4A_7C15);
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^ (z >> 31)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn audit_draw_is_deterministic_and_has_the_right_rate() {
        let n = 100_000u64;
        let drawn = (0..n)
            .filter(|&i| audit_draw(42, Uuid::from_u64_pair(i.wrapping_mul(0x1234_5678_9ABC), i), 0.03))
            .count();
        let share = drawn as f64 / n as f64;
        // 3% ± 5 standard errors.
        assert!(
            (share - 0.03).abs() < 5.0 * (0.03f64 * 0.97 / n as f64).sqrt(),
            "{share}"
        );
        let id = Uuid::from_u64_pair(7, 9);
        assert_eq!(audit_draw(1, id, 0.5), audit_draw(1, id, 0.5));
        assert!(!audit_draw(1, id, 0.0));
        assert!(audit_draw(1, id, 1.0));
    }

    #[test]
    fn different_seeds_draw_different_messages() {
        let ids: Vec<Uuid> = (0..2000u64).map(|i| Uuid::from_u64_pair(i, !i)).collect();
        let a: Vec<bool> = ids.iter().map(|&id| audit_draw(1, id, 0.1)).collect();
        let b: Vec<bool> = ids.iter().map(|&id| audit_draw(2, id, 0.1)).collect();
        assert_ne!(a, b);
    }
}
