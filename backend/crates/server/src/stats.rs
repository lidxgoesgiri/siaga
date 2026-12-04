//! One-sided Clopper–Pearson bounds for the running miss rate.
//!
//! Same definitions as `siaga_core::stats` (whose bodies are S2's); the server keeps its own copy
//! with `statrs` so the guarantee panel works before that lands. Integration may switch to core.

use statrs::distribution::{Beta, ContinuousCDF};

/// Upper bound U(k, n) = BetaInv(1 − delta; k + 1, n − k); 1 when k = n.
pub fn cp_upper(k: u64, n: u64, delta: f64) -> f64 {
    if n == 0 || k >= n {
        return 1.0;
    }
    match Beta::new(k as f64 + 1.0, (n - k) as f64) {
        Ok(beta) => beta.inverse_cdf(1.0 - delta).clamp(0.0, 1.0),
        Err(_) => 1.0,
    }
}

/// Lower bound L(k, n) = BetaInv(delta; k, n − k + 1); 0 when k = 0.
pub fn cp_lower(k: u64, n: u64, delta: f64) -> f64 {
    if n == 0 || k == 0 {
        return 0.0;
    }
    let k = k.min(n);
    match Beta::new(k as f64, (n - k) as f64 + 1.0) {
        Ok(beta) => beta.inverse_cdf(delta).clamp(0.0, 1.0),
        Err(_) => 0.0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_values() {
        // The PRD: with no misses, alpha = 2% needs 149 messages at delta = 5%.
        assert!(cp_upper(0, 149, 0.05) < 0.02);
        assert!(cp_upper(0, 148, 0.05) > 0.02);
        // ... and 183 at delta / 2.
        assert!(cp_upper(0, 183, 0.025) < 0.02);
        assert!(cp_upper(0, 182, 0.025) > 0.02);
        assert_eq!(cp_upper(5, 5, 0.05), 1.0);
        assert_eq!(cp_lower(0, 10, 0.05), 0.0);
        // k = n: lower bound is delta^(1/n).
        assert!((cp_lower(10, 10, 0.05) - 0.05f64.powf(0.1)).abs() < 1e-9);
        let (lo, hi) = (cp_lower(10, 100, 0.025), cp_upper(10, 100, 0.025));
        assert!(lo < 0.1 && 0.1 < hi);
    }
}
