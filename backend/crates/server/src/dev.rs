//! Stand-ins that let the server run before the real components land, and serve as test doubles.
//!
//! - [`HashEmbedder`]: deterministic vectors from a text hash. Development only (`SIAGA_DEV_DOUBLES`):
//!   the scores it leads to mean nothing.
//! - [`ReferenceGate`]: the gate exactly as `contracts/README.md` defines it, over a model file and
//!   its calibration file. A reference for tests until `siaga_core::ClassifierGate` is implemented.
//! - [`OffExtractor`]: the LLM switched off (no API key). Every extraction reports status
//!   `breaker`; it is the real behaviour without a key, not a double.

use std::collections::HashMap;
use std::sync::Mutex;

use async_trait::async_trait;
use sha2::{Digest, Sha256};
use siaga_contract::{
    Alpha, AlphaOption, Breaker, BreakerReason, Calibration, ClassProbabilities, ClassifierModel, Extraction,
    ExtractionStatus, HumaidClass, LlmMode, LlmState, Origin, ScoreName,
};
use siaga_core::{
    CoreError, Embedder, ExtractOutcome, ExtractRequest, Extractor, Gate, GateDecision, Scores, Thresholds,
};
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

/// The certified gate over a model file and its calibration file.
#[derive(Debug)]
pub struct ReferenceGate {
    model: ClassifierModel,
    calibration: Calibration,
}

impl ReferenceGate {
    pub fn new(model: ClassifierModel, calibration: Calibration) -> Result<Self, CoreError> {
        if model.model_id != calibration.model_id {
            return Err(CoreError::InvalidModel(format!(
                "calibration is for {}, model is {}",
                calibration.model_id, model.model_id
            )));
        }
        let dim = model.embedding.dim as usize;
        if model.coef.iter().any(|row| row.len() != dim) {
            return Err(CoreError::InvalidModel(
                "coef rows must have embedding.dim values".into(),
            ));
        }
        if let Some(scaler) = &model.scaler
            && (scaler.mean.len() != dim || scaler.scale.len() != dim)
        {
            return Err(CoreError::InvalidModel(
                "scaler must have embedding.dim values".into(),
            ));
        }
        Ok(Self { model, calibration })
    }

    fn tau(&self, score: ScoreName, alpha: Alpha) -> Option<f64> {
        self.calibration
            .entry(score, alpha)
            .filter(|e| e.certifiable)
            .and_then(|e| e.tau)
    }
}

impl Gate for ReferenceGate {
    fn model_id(&self) -> &str {
        &self.model.model_id
    }

    fn model_version(&self) -> &str {
        &self.model.version
    }

    fn calibration_version(&self) -> &str {
        &self.calibration.version
    }

    fn dim(&self) -> usize {
        self.model.embedding.dim as usize
    }

    fn score(&self, embedding: &[f32]) -> Result<Scores, CoreError> {
        if embedding.len() != self.dim() {
            return Err(CoreError::InvalidInput(format!(
                "embedding has {} values, the model expects {}",
                embedding.len(),
                self.dim()
            )));
        }
        let x: Vec<f64> = match &self.model.scaler {
            Some(s) => embedding
                .iter()
                .zip(s.mean.iter().zip(&s.scale))
                .map(|(v, (m, sc))| (f64::from(*v) - m) / if *sc == 0.0 { 1.0 } else { *sc })
                .collect(),
            None => embedding.iter().map(|v| f64::from(*v)).collect(),
        };
        let logits: Vec<f64> = self
            .model
            .coef
            .iter()
            .zip(&self.model.intercept)
            .map(|(row, b)| row.iter().zip(&x).map(|(w, v)| w * v).sum::<f64>() + b)
            .collect();
        let max = logits.iter().copied().fold(f64::NEG_INFINITY, f64::max);
        let exp: Vec<f64> = logits.iter().map(|l| (l - max).exp()).collect();
        let total: f64 = exp.iter().sum();
        let mut probs = ClassProbabilities::default();
        for (class, e) in self.model.classes.iter().zip(&exp) {
            *probs.get_mut(*class) = e / total;
        }
        let s0 = HumaidClass::P0
            .iter()
            .map(|c| probs.get(*c))
            .sum::<f64>()
            .min(1.0);
        let s1 = probs.get(HumaidClass::REQUESTS).min(s0);
        Ok(Scores { probs, s0, s1 })
    }

    fn thresholds(&self, alpha: Alpha) -> Option<Thresholds> {
        let tau0 = self.tau(ScoreName::S0, alpha);
        let tau1 = self.tau(ScoreName::S1, alpha);
        (tau0.is_some() || tau1.is_some()).then_some(Thresholds { alpha, tau0, tau1 })
    }

    fn alpha_options(&self) -> Vec<AlphaOption> {
        self.calibration
            .alphas
            .iter()
            .filter_map(|&alpha| {
                let s0 = self.calibration.entry(ScoreName::S0, alpha)?.clone();
                let s1 = self.calibration.entry(ScoreName::S1, alpha)?.clone();
                let selectable = s0.certifiable || s1.certifiable;
                let reason = (!selectable).then(|| {
                    s0.reason
                        .clone()
                        .or_else(|| s1.reason.clone())
                        .unwrap_or_else(|| format!("no guarantee is certifiable at {alpha}"))
                });
                Some(AlphaOption {
                    alpha,
                    selectable,
                    reason,
                    entries: [s0, s1],
                })
            })
            .collect()
    }

    fn decide(&self, scores: &Scores, thresholds: &Thresholds) -> GateDecision {
        siaga_core::gate::gate_value(scores.s0, scores.s1, thresholds.tau0, thresholds.tau1)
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

    fn fixture<T: serde::de::DeserializeOwned>(name: &str) -> T {
        let path = format!(
            "{}/../../../contracts/fixtures/data/{name}",
            env!("CARGO_MANIFEST_DIR")
        );
        serde_json::from_str(&std::fs::read_to_string(path).expect("fixture")).expect("parse")
    }

    #[test]
    fn reference_gate_reproduces_golden_scores_from_the_embedding_head() {
        let model: ClassifierModel = fixture("model.json");
        let calibration: Calibration = fixture("calibration.json");
        let golden: siaga_contract::GoldenScores = fixture("golden-scores.json");
        let dim = model.embedding.dim as usize;
        let gate = ReferenceGate::new(model, calibration).expect("gate");
        for message in golden.messages {
            let Some(head) = message.embedding_head else {
                continue;
            };
            // Only the first 8 dimensions carry weight in the fixture model; the rest are zero
            // after scaling when they sit at the scaler mean.
            let mut embedding = vec![0f32; dim];
            for (i, v) in head.iter().enumerate() {
                embedding[i] = *v as f32;
            }
            if let Some(scaler) = &gate.model.scaler {
                for (i, slot) in embedding.iter_mut().enumerate().skip(8) {
                    *slot = scaler.mean[i] as f32;
                }
            }
            let scores = gate.score(&embedding).expect("score");
            assert!(
                (scores.s0 - message.s0).abs() < 1e-4,
                "{}: s0 {} vs {}",
                message.id,
                scores.s0,
                message.s0
            );
            assert!((scores.s1 - message.s1).abs() < 1e-4, "{}: s1", message.id);
        }
    }

    #[test]
    fn gate_value_follows_the_contract() {
        let t = Thresholds {
            alpha: Alpha::Five,
            tau0: Some(0.2),
            tau1: None,
        };
        let gate = |s0, s1, t: &Thresholds| siaga_core::gate::gate_value(s0, s1, t.tau0, t.tau1);
        assert_eq!(gate(0.1, 0.09, &t).g, 0.5);
        assert!(gate(0.2, 0.0, &t).passed);
        let only_s1 = Thresholds {
            alpha: Alpha::Five,
            tau0: None,
            tau1: Some(0.5),
        };
        assert!(!gate(0.9, 0.4, &only_s1).passed);
        // No certified threshold: everything goes to a human.
        let none = Thresholds {
            alpha: Alpha::Two,
            tau0: None,
            tau1: None,
        };
        assert!(gate(0.0, 0.0, &none).passed);
    }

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
