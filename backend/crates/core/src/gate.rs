//! Classifier scores and the certified gate.
//!
//! For one message the classifier gives class probabilities; s0 is the sum of the three P0 class
//! probabilities and s1 the probability of requests_or_urgent_needs, so s1 <= s0. At alpha, each
//! score has a threshold certified on calibration data (Clopper–Pearson, fixed sequence, delta/2
//! per score), or none when it is not certifiable. The gate value is
//! g = max(s0 / tau0, s1 / tau1) over the certified thresholds, and a message enters the queue
//! iff g >= 1.

use siaga_contract::{
    Alpha, AlphaOption, Calibration, CalibrationEntry, ClassProbabilities, ClassifierModel, HumaidClass,
    ScoreName,
};

use crate::CoreError;

/// From this s0 on a message is called urgent: it is more likely urgent than not. The gate's line
/// lies far lower, so the queue also holds messages that only might be.
pub const LIKELY_URGENT: f64 = 0.5;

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
    model_id: String,
    model_version: String,
    calibration_version: String,
    dim: usize,
    classes: [HumaidClass; 10],
    /// Positions in `classes` of the P0 classes (s0) and of the requests class (s1).
    p0_index: Vec<usize>,
    requests_index: usize,
    /// Row-major, 10 rows of `dim` weights, with the scaler folded in.
    weights: Vec<f64>,
    bias: [f64; 10],
    options: Vec<AlphaOption>,
}

impl ClassifierGate {
    /// Checks that `model` and `calibration` belong together (same `model_id`, ten classes, `coef`
    /// rows of `embedding.dim` values) and builds the gate.
    pub fn new(model: ClassifierModel, calibration: Calibration) -> Result<Self, CoreError> {
        let invalid = |msg: String| Err(CoreError::InvalidModel(msg));
        if model.model_id != calibration.model_id {
            return invalid(format!(
                "calibration is for model {} but the model is {}",
                calibration.model_id, model.model_id
            ));
        }
        let dim = model.embedding.dim as usize;
        if dim == 0 {
            return invalid("embedding.dim is 0".into());
        }
        let mut seen = model.classes.to_vec();
        seen.sort();
        seen.dedup();
        if seen.len() != 10 {
            return invalid("classes must name each of the ten HumAID classes once".into());
        }
        for (class, row) in model.classes.iter().zip(&model.coef) {
            if row.len() != dim {
                return invalid(format!(
                    "coef row for {class} has {} values, expected {dim}",
                    row.len()
                ));
            }
        }
        let position = |c: HumaidClass| model.classes.iter().position(|&x| x == c);
        let mut p0_index = Vec::new();
        for &c in &model.p0_classes {
            match position(c) {
                Some(i) if !p0_index.contains(&i) => p0_index.push(i),
                _ => return invalid(format!("p0_classes lists {c} twice")),
            }
        }
        if p0_index.is_empty() {
            return invalid("p0_classes is empty".into());
        }
        let requests_index = position(model.requests_class).unwrap_or(usize::MAX);
        if !p0_index.contains(&requests_index) {
            return invalid(format!(
                "requests_class {} is not a P0 class",
                model.requests_class
            ));
        }

        // Fold the standardisation into the linear layer: w·((x − m) / s) + b = (w / s)·x + (b − w·m / s).
        let mut weights = Vec::with_capacity(10 * dim);
        let mut bias = model.intercept;
        for (row, b) in model.coef.iter().zip(bias.iter_mut()) {
            match &model.scaler {
                None => weights.extend_from_slice(row),
                Some(scaler) => {
                    if scaler.mean.len() != dim || scaler.scale.len() != dim {
                        return invalid(format!("scaler must have {dim} means and scales"));
                    }
                    for (j, ((&c, &scale), &mean)) in
                        row.iter().zip(&scaler.scale).zip(&scaler.mean).enumerate()
                    {
                        if !(scale.is_finite() && scale > 0.0) {
                            return invalid(format!("scaler.scale[{j}] = {scale} is not positive"));
                        }
                        let w = c / scale;
                        weights.push(w);
                        *b -= w * mean;
                    }
                }
            }
        }
        if weights.iter().chain(bias.iter()).any(|v| !v.is_finite()) {
            return invalid("model has a non-finite weight".into());
        }

        let options = alpha_options(&calibration)?;
        Ok(Self {
            model_id: model.model_id,
            model_version: model.version,
            calibration_version: calibration.version,
            dim,
            classes: model.classes,
            p0_index,
            requests_index,
            weights,
            bias,
            options,
        })
    }
}

/// One option per alpha of the calibration file, after checking that every entry is usable.
fn alpha_options(calibration: &Calibration) -> Result<Vec<AlphaOption>, CoreError> {
    let mut options = Vec::with_capacity(calibration.alphas.len());
    for &alpha in &calibration.alphas {
        let entry = |score: ScoreName| -> Result<CalibrationEntry, CoreError> {
            let e = calibration.entry(score, alpha).ok_or_else(|| {
                CoreError::InvalidModel(format!("calibration has no {score:?} entry at alpha {alpha}"))
            })?;
            if e.certifiable {
                match e.tau {
                    Some(tau) if tau > 0.0 && tau <= 1.0 => {}
                    tau => {
                        return Err(CoreError::InvalidModel(format!(
                            "certifiable {score:?} entry at alpha {alpha} has tau {tau:?}, expected (0, 1]"
                        )));
                    }
                }
            }
            Ok(e.clone())
        };
        let entries = [entry(ScoreName::S0)?, entry(ScoreName::S1)?];
        let selectable = entries.iter().any(|e| e.certifiable);
        let reason = if selectable {
            None
        } else {
            let reasons: Vec<&str> = entries.iter().filter_map(|e| e.reason.as_deref()).collect();
            Some(if reasons.is_empty() {
                format!("no guarantee is certifiable at alpha {alpha} with the calibration data")
            } else {
                reasons.join("; ")
            })
        };
        options.push(AlphaOption {
            alpha,
            selectable,
            reason,
            entries,
        });
    }
    Ok(options)
}

/// The gate value and decision for s0, s1 at the given thresholds.
///
/// `passed` comes from the comparisons s0 >= tau0 or s1 >= tau1 themselves, and `g` is nudged so
/// that `g >= 1` agrees with it even where the division rounds. With no certified threshold no
/// guarantee holds, so every message goes to a human: `g = 1`, passed.
pub fn gate_value(s0: f64, s1: f64, tau0: Option<f64>, tau1: Option<f64>) -> GateDecision {
    let parts = [(s0, tau0), (s1, tau1)];
    let active = parts.iter().filter_map(|&(s, t)| t.map(|t| (s, t)));
    let mut any = false;
    let mut passed = false;
    let mut g = 0.0f64;
    for (s, tau) in active {
        any = true;
        passed |= s >= tau;
        g = g.max(s / tau);
    }
    if !any {
        return GateDecision { g: 1.0, passed: true };
    }
    if passed && g < 1.0 {
        g = 1.0;
    } else if !passed && g >= 1.0 {
        g = 1.0 - f64::EPSILON / 2.0;
    }
    GateDecision { g, passed }
}

impl Gate for ClassifierGate {
    fn model_id(&self) -> &str {
        &self.model_id
    }

    fn model_version(&self) -> &str {
        &self.model_version
    }

    fn calibration_version(&self) -> &str {
        &self.calibration_version
    }

    fn dim(&self) -> usize {
        self.dim
    }

    fn score(&self, embedding: &[f32]) -> Result<Scores, CoreError> {
        if embedding.len() != self.dim {
            return Err(CoreError::InvalidInput(format!(
                "embedding has {} values, the model expects {}",
                embedding.len(),
                self.dim
            )));
        }
        if embedding.iter().any(|v| !v.is_finite()) {
            return Err(CoreError::InvalidInput("embedding has a non-finite value".into()));
        }
        let mut logits = self.bias;
        for (row, logit) in self.weights.chunks_exact(self.dim).zip(logits.iter_mut()) {
            *logit += row
                .iter()
                .zip(embedding)
                .map(|(w, &x)| w * f64::from(x))
                .sum::<f64>();
        }
        let max = logits.iter().copied().fold(f64::NEG_INFINITY, f64::max);
        let exp: Vec<f64> = logits.iter().map(|l| (l - max).exp()).collect();
        let total: f64 = exp.iter().sum();
        let mut probs = ClassProbabilities::default();
        let mut p = [0.0; 10];
        for (i, (&class, e)) in self.classes.iter().zip(&exp).enumerate() {
            p[i] = e / total;
            *probs.get_mut(class) = p[i];
        }
        let s0 = self.p0_index.iter().map(|&i| p[i]).sum::<f64>().min(1.0);
        let s1 = p[self.requests_index].min(s0);
        Ok(Scores { probs, s0, s1 })
    }

    fn thresholds(&self, alpha: Alpha) -> Option<Thresholds> {
        let option = self.options.iter().find(|o| o.alpha == alpha)?;
        if !option.selectable {
            return None;
        }
        let tau = |e: &CalibrationEntry| if e.certifiable { e.tau } else { None };
        Some(Thresholds {
            alpha,
            tau0: tau(&option.entries[0]),
            tau1: tau(&option.entries[1]),
        })
    }

    fn alpha_options(&self) -> Vec<AlphaOption> {
        self.options.clone()
    }

    fn decide(&self, scores: &Scores, thresholds: &Thresholds) -> GateDecision {
        gate_value(scores.s0, scores.s1, thresholds.tau0, thresholds.tau1)
    }
}
