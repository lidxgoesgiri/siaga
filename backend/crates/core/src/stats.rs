//! One-sided Clopper–Pearson bounds on a miss rate (k misses among n positives).
//!
//! The calibration scan, the running monitor and the alarm all use these two functions.

/// Upper bound U(k, n) = BetaInv(1 − delta; k + 1, n − k); 1 when k = n.
///
/// With n = 149, k = 0 and delta = 0.05 the bound is below 0.02.
pub fn cp_upper(k: u64, n: u64, delta: f64) -> f64 {
    todo!("cp_upper(k = {k}, n = {n}, delta = {delta})")
}

/// Lower bound L(k, n) = BetaInv(delta; k, n − k + 1); 0 when k = 0. The alarm fires while
/// the running lower bound is above alpha.
pub fn cp_lower(k: u64, n: u64, delta: f64) -> f64 {
    todo!("cp_lower(k = {k}, n = {n}, delta = {delta})")
}
