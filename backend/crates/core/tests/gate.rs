//! The classifier gate against the committed fixtures: model, calibration and golden scores.

use std::path::PathBuf;

use siaga_contract::{Alpha, Calibration, ClassifierModel, GoldenScores, HumaidClass};
use siaga_core::gate::gate_value;
use siaga_core::{ClassifierGate, CoreError, Gate};

fn fixture<T: serde::de::DeserializeOwned>(name: &str) -> T {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../contracts/fixtures/data")
        .join(name);
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    serde_json::from_str(&text).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

fn gate() -> ClassifierGate {
    ClassifierGate::new(fixture("model.json"), fixture("calibration.json")).expect("gate")
}

fn padded(head: &[f64; 8], dim: usize) -> Vec<f32> {
    let mut v = vec![0.0f32; dim];
    for (x, h) in v.iter_mut().zip(head) {
        *x = *h as f32;
    }
    v
}

#[test]
fn scores_match_the_golden_fixture() {
    // The fixture model only weighs the first 8 dimensions, so embedding_head is enough.
    let golden: GoldenScores = fixture("golden-scores.json");
    let gate = gate();
    assert_eq!(golden.model_id, gate.model_id());
    assert!(!golden.messages.is_empty());
    let model: ClassifierModel = fixture("model.json");
    for m in &golden.messages {
        let head = m.embedding_head.expect("fixture has embedding heads");
        let s = gate.score(&padded(&head, gate.dim())).expect("score");
        for (class, expected) in model.classes.iter().zip(m.probs) {
            let got = s.probs.get(*class);
            assert!(
                (got - expected).abs() <= golden.tolerance,
                "{} {class}: {got} vs {expected}",
                m.id
            );
        }
        assert!(
            (s.s0 - m.s0).abs() <= golden.tolerance,
            "{} s0 {} vs {}",
            m.id,
            s.s0,
            m.s0
        );
        assert!(
            (s.s1 - m.s1).abs() <= golden.tolerance,
            "{} s1 {} vs {}",
            m.id,
            s.s1,
            m.s1
        );
        assert!(s.s1 <= s.s0);
    }
}

#[test]
fn probabilities_sum_to_one() {
    let gate = gate();
    let v: Vec<f32> = (0..gate.dim())
        .map(|i| ((i as f32) * 0.37).sin() / 10.0)
        .collect();
    let s = gate.score(&v).expect("score");
    let total: f64 = HumaidClass::ALL.iter().map(|&c| s.probs.get(c)).sum();
    assert!((total - 1.0).abs() < 1e-12);
    let p0: f64 = HumaidClass::P0.iter().map(|&c| s.probs.get(c)).sum();
    assert!((s.s0 - p0).abs() < 1e-12);
    assert_eq!(s.s1, s.probs.requests_or_urgent_needs);
}

#[test]
fn rejects_bad_embeddings() {
    let gate = gate();
    assert!(matches!(gate.score(&[0.0; 3]), Err(CoreError::InvalidInput(_))));
    let mut v = vec![0.0f32; gate.dim()];
    v[0] = f32::NAN;
    assert!(matches!(gate.score(&v), Err(CoreError::InvalidInput(_))));
}

#[test]
fn rejects_mismatched_files() {
    let model: ClassifierModel = fixture("model.json");
    let mut calibration: Calibration = fixture("calibration.json");
    calibration.model_id = "final".into();
    assert!(matches!(
        ClassifierGate::new(model.clone(), calibration),
        Err(CoreError::InvalidModel(_))
    ));

    let mut short = model.clone();
    short.coef[3].pop();
    assert!(ClassifierGate::new(short, fixture("calibration.json")).is_err());

    let mut dup = model;
    dup.classes[1] = dup.classes[0];
    assert!(ClassifierGate::new(dup, fixture("calibration.json")).is_err());
}

#[test]
fn thresholds_and_options_come_from_the_calibration_file() {
    let gate = gate();
    let calibration: Calibration = fixture("calibration.json");
    let options = gate.alpha_options();
    assert_eq!(options.len(), calibration.alphas.len());
    for option in &options {
        let t = gate
            .thresholds(option.alpha)
            .expect("fixture alphas are certifiable");
        assert_eq!(t.tau0, option.entries[0].tau);
        assert_eq!(t.tau1, option.entries[1].tau);
        assert!(option.selectable && option.reason.is_none());
    }
    assert_eq!(gate.thresholds(Alpha::Two).and_then(|t| t.tau0), Some(0.012848));
}

#[test]
fn an_uncertifiable_score_drops_out_of_the_gate() {
    let mut calibration: Calibration = fixture("calibration.json");
    for e in calibration.entries.iter_mut().filter(|e| e.alpha == Alpha::Two) {
        e.certifiable = false;
        e.tau = None;
        e.k = None;
        e.ucb = None;
        e.reason = Some(format!("needs more positives for {:?}", e.score));
    }
    for e in calibration
        .entries
        .iter_mut()
        .filter(|e| e.alpha == Alpha::Five && e.score == siaga_contract::ScoreName::S1)
    {
        e.certifiable = false;
        e.tau = None;
    }
    let gate = ClassifierGate::new(fixture("model.json"), calibration).expect("gate");
    assert_eq!(gate.thresholds(Alpha::Two), None);
    let two = gate
        .alpha_options()
        .into_iter()
        .find(|o| o.alpha == Alpha::Two)
        .expect("option");
    assert!(!two.selectable);
    assert!(two.reason.expect("reason").contains("needs more positives"));
    let five = gate.thresholds(Alpha::Five).expect("s0 still certified");
    assert_eq!(five.tau1, None);
    assert!(five.tau0.is_some());
}

#[test]
fn gate_value_matches_the_or_rule() {
    // At the line exactly.
    let d = gate_value(0.3, 0.0, Some(0.3), Some(0.5));
    assert!(d.passed && d.g >= 1.0);
    // s1 alone passes.
    let d = gate_value(0.1, 0.06, Some(0.3), Some(0.05));
    assert!(d.passed);
    assert!((d.g - 1.2).abs() < 1e-12);
    // Both below.
    let d = gate_value(0.15, 0.01, Some(0.3), Some(0.05));
    assert!(!d.passed);
    assert!((d.g - 0.5).abs() < 1e-12);
    // An inactive guarantee does not count.
    let d = gate_value(0.15, 0.9, Some(0.3), None);
    assert!(!d.passed && (d.g - 0.5).abs() < 1e-12);
    // Values that round across the line keep g consistent with passed.
    for &(s, t) in &[(0.1f64, 0.1f64), (0.7, 0.7), (1.0 / 3.0, 1.0 / 3.0)] {
        let d = gate_value(s, 0.0, Some(t), None);
        assert_eq!(d.passed, d.g >= 1.0);
        let below = f64::from_bits(t.to_bits() - 1);
        let d = gate_value(below, 0.0, Some(t), None);
        assert!(!d.passed && d.g < 1.0);
    }
}

#[test]
fn decide_uses_the_thresholds() {
    let gate = gate();
    let t = gate.thresholds(Alpha::Ten).expect("thresholds");
    let golden: GoldenScores = fixture("golden-scores.json");
    for m in &golden.messages {
        let s = gate
            .score(&padded(&m.embedding_head.expect("head"), gate.dim()))
            .expect("score");
        let d = gate.decide(&s, &t);
        let expected = s.s0 >= t.tau0.expect("tau0") || s.s1 >= t.tau1.expect("tau1");
        assert_eq!(d.passed, expected);
        assert_eq!(d.passed, d.g >= 1.0);
    }
}

#[test]
fn receipts_reproduce_the_decision() {
    use siaga_core::receipt::{DecisionContext, receipt, receipt_is_consistent};
    let gate = gate();
    let t = gate.thresholds(Alpha::Five).expect("thresholds");
    let golden: GoldenScores = fixture("golden-scores.json");
    let context = DecisionContext {
        decided_at: chrono::Utc::now(),
        latency_ms: 1.5,
        audit_rate: 0.03,
        audit_seed: 7,
    };
    for m in &golden.messages {
        let s = gate
            .score(&padded(&m.embedding_head.expect("head"), gate.dim()))
            .expect("score");
        let d = gate.decide(&s, &t);
        let r = receipt(&gate, &s, &t, &d, &context);
        assert_eq!(
            (r.model_id.as_str(), r.calibration_version.as_str()),
            ("loeo-synthetic_hurricane_2017", "fixture")
        );
        assert!(receipt_is_consistent(&r));
        let mut forged = r.clone();
        forged.passed = !forged.passed;
        assert!(!receipt_is_consistent(&forged));
    }
}
