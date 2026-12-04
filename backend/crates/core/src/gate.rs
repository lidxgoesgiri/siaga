//! Classifier scores and the certified gate.
//!
//! For one message the classifier gives class probabilities; s0 is the sum of the three P0 class
//! probabilities and s1 the probability of requests_or_urgent_needs, so s1 <= s0. At alpha, each
//! score has a threshold certified on calibration data (Clopper–Pearson, fixed sequence, delta/2
//! per score), or none when it is not certifiable. The gate value is
//! g = max(s0 / tau0, s1 / tau1) over the certified thresholds, and a message enters the queue
//! iff g >= 1.

use siaga_contract::{Alpha, AlphaOption, Calibration, ClassProbabilities, ClassifierModel, HumaidClass};

use crate::CoreError;

/// Classifier output for one message.
#[derive(Debug, Clone, PartialEq)]
pub struct Scores {
    pub probs: ClassProbabilities,
    /// Sum of the three P0 class probabilities.
    pub s0: f64,
    /// Probability of requests_or_urgent_needs; never above `s0`.
    pub s1: f64,
}

impl Scores {
    /// The most probable class (ties go to the class that sorts first).
    pub fn top_class(&self) -> HumaidClass {
        HumaidClass::ALL.into_iter().fold(HumaidClass::ALL[0], |best, c| {
            if self.probs.get(c) > self.probs.get(best) {
                c
            } else {
                best
            }
        })
    }
}

/// Certified thresholds at one alpha. `None` marks a score that is not certifiable at that alpha
/// and so takes no part in the gate.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Thresholds {
    pub alpha: Alpha,
    pub tau0: Option<f64>,
    pub tau1: Option<f64>,
}

/// The gate's answer for one message.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct GateDecision {
    /// max(s0 / tau0, s1 / tau1) over the certified thresholds.
    pub g: f64,
    /// `g >= 1`: the message goes to the queue.
    pub passed: bool,
}

/// Scores messages and decides which ones enter the queue. Shared by every run, so it must be
/// cheap to call from many tasks at once.
pub trait Gate: Send + Sync {
    /// `model_id` of the model file, e.g. `final` or `loeo-hurricane_harvey_2017`.
    fn model_id(&self) -> &str;

    /// `version` of the model file; goes into every receipt.
    fn model_version(&self) -> &str;

    /// `version` of the calibration file; goes into every receipt.
    fn calibration_version(&self) -> &str;

    /// Embedding length the model expects.
    fn dim(&self) -> usize;

    /// Class probabilities and s0, s1 for one embedding (scaler, linear layer, softmax).
    fn score(&self, embedding: &[f32]) -> Result<Scores, CoreError>;

    /// Thresholds at `alpha`, or `None` when no guarantee is certifiable there (the dial
    /// shows that alpha as not selectable).
    fn thresholds(&self, alpha: Alpha) -> Option<Thresholds>;

    /// What the alpha dial offers, one option per alpha of the calibration file.
    fn alpha_options(&self) -> Vec<AlphaOption>;

    /// The gate value and decision for `scores` at `thresholds`.
    fn decide(&self, scores: &Scores, thresholds: &Thresholds) -> GateDecision;
}

/// [`Gate`] backed by a model file and its calibration file.
#[derive(Debug)]
pub struct ClassifierGate {
    _private: (),
}

impl ClassifierGate {
    /// Checks that `model` and `calibration` belong together (same `model_id`, ten classes, `coef`
    /// rows of `embedding.dim` values) and builds the gate.
    pub fn new(model: ClassifierModel, calibration: Calibration) -> Result<Self, CoreError> {
        todo!("ClassifierGate::new({}, {})", model.model_id, calibration.version)
    }
}

impl Gate for ClassifierGate {
    fn model_id(&self) -> &str {
        todo!("ClassifierGate::model_id")
    }

    fn model_version(&self) -> &str {
        todo!("ClassifierGate::model_version")
    }

    fn calibration_version(&self) -> &str {
        todo!("ClassifierGate::calibration_version")
    }

    fn dim(&self) -> usize {
        todo!("ClassifierGate::dim")
    }

    fn score(&self, embedding: &[f32]) -> Result<Scores, CoreError> {
        todo!("ClassifierGate::score({} values)", embedding.len())
    }

    fn thresholds(&self, alpha: Alpha) -> Option<Thresholds> {
        todo!("ClassifierGate::thresholds({alpha})")
    }

    fn alpha_options(&self) -> Vec<AlphaOption> {
        todo!("ClassifierGate::alpha_options")
    }

    fn decide(&self, scores: &Scores, thresholds: &Thresholds) -> GateDecision {
        todo!(
            "ClassifierGate::decide(s0 = {}, alpha = {})",
            scores.s0,
            thresholds.alpha
        )
    }
}
