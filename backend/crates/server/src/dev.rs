//! Stand-ins for tests and quick local runs (`SIAGA_DEV_DOUBLES`); the gate is always the real one.
//!
//! - [`HashEmbedder`]: deterministic vectors from a text hash. Development only (`SIAGA_DEV_DOUBLES`):
//!   the scores it leads to mean nothing.
//! - [`OffExtractor`]: the LLM switched off (no API key). Every extraction reports status
//!   `breaker`; it is the real behaviour without a key, not a double.

use std::collections::HashMap;
use std::sync::Mutex;

use async_trait::async_trait;
use sha2::{Digest, Sha256};
use siaga_contract::{Breaker, BreakerReason, Extraction, ExtractionStatus, LlmMode, LlmState, Origin};
use siaga_core::{CoreError, Embedder, ExtractOutcome, ExtractRequest, Extractor};
use uuid::Uuid;

/// Deterministic L2-normalised vectors derived from SHA-256 of the text.
#[derive(Debug, Clone)]
pub struct HashEmbedder {
    dim: usize,
}

impl HashEmbedder {
    pub fn new(dim: usize) -> Self {
        Self { dim }
    }

    pub fn vector(&self, text: &str) -> Vec<f32> {
        let mut out = Vec::with_capacity(self.dim);
        let mut block = 0u32;
        while out.len() < self.dim {
            let digest = Sha256::new()
                .chain_update(block.to_le_bytes())
                .chain_update(text.as_bytes())
                .finalize();
            for pair in digest.chunks_exact(2) {
                if out.len() == self.dim {
                    break;
                }
                let raw = u16::from_le_bytes([pair[0], pair[1]]);
                out.push(f32::from(raw) / 32768.0 - 1.0);
            }
            block += 1;
        }
        let norm = out.iter().map(|v| v * v).sum::<f32>().sqrt().max(f32::EPSILON);
        out.iter_mut().for_each(|v| *v /= norm);
        out
    }
}

#[async_trait]
impl Embedder for HashEmbedder {
    fn model(&self) -> &str {
        "dev-hash"
    }

    fn dim(&self) -> usize {
        self.dim
    }

    async fn embed(&self, texts: &[String]) -> Result<Vec<Vec<f32>>, CoreError> {
        Ok(texts.iter().map(|t| self.vector(t)).collect())
    }
}

/// The LLM switched off: no key configured. Tracks each run's mode so the console's
/// "simulate LLM down" switch still shows the right state.
#[derive(Debug, Default)]
pub struct OffExtractor {
    modes: Mutex<HashMap<Uuid, LlmMode>>,
}

impl OffExtractor {
    pub fn new() -> Self {
        Self::default()
    }

    fn mode(&self, run_id: Uuid) -> LlmMode {
        self.modes
            .lock()
            .map(|m| m.get(&run_id).copied().unwrap_or(LlmMode::On))
            .unwrap_or(LlmMode::On)
    }
}

#[async_trait]
impl Extractor for OffExtractor {
    async fn extract(&self, _request: &ExtractRequest) -> ExtractOutcome {
        ExtractOutcome {
            extraction: Extraction {
                status: ExtractionStatus::Breaker,
                needs: Vec::new(),
                location: None,
                people: None,
                urgency: None,
                contact: None,
                summary: None,
                origin: Origin::Live,
                model: None,
            },
            promote: false,
            usage: None,
            deferred: false,
        }
    }

    fn state(&self, run_id: Uuid) -> LlmState {
        let mode = self.mode(run_id);
        LlmState {
            mode,
            breaker: Breaker::Open,
            reason: Some(match mode {
                LlmMode::On => BreakerReason::Auth,
                LlmMode::SimulatedDown => BreakerReason::Simulated,
            }),
            quota_left: Some(0),
            resets_at: None,
        }
    }

    fn set_mode(&self, run_id: Uuid, mode: LlmMode) -> LlmState {
        if let Ok(mut modes) = self.modes.lock() {
            modes.insert(run_id, mode);
        }
        self.state(run_id)
    }

    fn forget_run(&self, run_id: Uuid) {
        if let Ok(mut modes) = self.modes.lock() {
            modes.remove(&run_id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hash_embedder_is_deterministic_and_normalised() {
        let e = HashEmbedder::new(384);
        let a = e.vector("help");
        assert_eq!(a, e.vector("help"));
        assert_ne!(a, e.vector("help!"));
        let norm: f32 = a.iter().map(|v| v * v).sum();
        assert!((norm - 1.0).abs() < 1e-4);
    }
}
