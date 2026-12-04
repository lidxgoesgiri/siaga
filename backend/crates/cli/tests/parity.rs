//! Parity of the Rust scorer with Python's golden scores (difference at most `tolerance`, 1e-5).
//!
//! The fixture in `contracts/fixtures/data/golden-scores.json` is always checked: its model only
//! weighs the first 8 embedding dimensions, so `embedding_head` stands in for the embedding.
//! Real golden files (`data/parity/*.json`, written by the ML pipeline, or the file named by
//! `SIAGA_PARITY_FILE`) are checked end to end: each text goes through the real embedder
//! (`SIAGA_EMBED_CACHE`, default `data/raw/fastembed`, downloading the model when missing) and
//! the model `data/models/<model_id>.json`.

use std::path::{Path, PathBuf};

use siaga_cli::{InputText, Scorer, embed_all, read_json};
use siaga_contract::{ClassifierModel, GoldenScores};
use siaga_core::FastEmbedder;

fn repo() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..")
}

fn check(golden: &GoldenScores, scored: &[siaga_cli::ScoreLine], embeddings: Option<&[Vec<f32>]>) {
    assert_eq!(golden.messages.len(), scored.len());
    let tol = golden.tolerance;
    let mut worst = 0.0f64;
    for (i, (m, s)) in golden.messages.iter().zip(scored).enumerate() {
        assert_eq!(m.id, s.id);
        for (a, b) in m
            .probs
            .iter()
            .zip(&s.probs)
            .chain([(&m.s0, &s.s0), (&m.s1, &s.s1)])
        {
            worst = worst.max((a - b).abs());
            assert!(
                (a - b).abs() <= tol,
                "{}: python {a} vs rust {b} (tolerance {tol})",
                m.id
            );
        }
        if let (Some(head), Some(e)) = (m.embedding_head, embeddings) {
            for (a, b) in head.iter().zip(&e[i]) {
                assert!(
                    (a - f64::from(*b)).abs() <= 1e-4,
                    "{}: embedding drift {a} vs {b}",
                    m.id
                );
            }
        }
    }
    eprintln!(
        "{}: {} messages, largest difference {worst:e}",
        golden.model_id,
        golden.messages.len()
    );
}

#[test]
fn fixture_scores_match_python() {
    let dir = repo().join("contracts/fixtures/data");
    let golden: GoldenScores = read_json(&dir.join("golden-scores.json")).expect("golden");
    let scorer = Scorer::new(read_json(&dir.join("model.json")).expect("model"), None, None).expect("scorer");
    let scored: Vec<_> = golden
        .messages
        .iter()
        .map(|m| {
            let mut v = vec![0.0f32; scorer.dim()];
            for (x, h) in v.iter_mut().zip(m.embedding_head.expect("head")) {
                *x = h as f32;
            }
            scorer.score(&m.id, &v).expect("score")
        })
        .collect();
    check(&golden, &scored, None);
}

fn real_golden_files() -> Vec<PathBuf> {
    if let Some(p) = std::env::var_os("SIAGA_PARITY_FILE") {
        return vec![PathBuf::from(p)];
    }
    let dir = repo().join("data/parity");
    let mut files: Vec<PathBuf> = std::fs::read_dir(&dir)
        .map(|rd| {
            rd.filter_map(|e| e.ok().map(|e| e.path()))
                .filter(|p| p.extension().is_some_and(|x| x == "json"))
                .collect()
        })
        .unwrap_or_default();
    files.sort();
    files
}

async fn check_real(path: &Path, embedder: &FastEmbedder) {
    let golden: GoldenScores = read_json(path).expect("golden");
    let model_path = repo()
        .join("data/models")
        .join(format!("{}.json", golden.model_id));
    let model: ClassifierModel = read_json(&model_path).expect("model for the golden file");
    assert_eq!(
        model.version, golden.model_version,
        "golden file is for another model version"
    );
    let scorer = Scorer::new(model, None, None).expect("scorer");
    let inputs: Vec<InputText> = golden
        .messages
        .iter()
        .map(|m| InputText {
            id: m.id.clone(),
            text: m.text.clone(),
        })
        .collect();
    let lines = embed_all(embedder, &inputs, 64).await.expect("embed");
    let scored: Vec<_> = lines
        .iter()
        .map(|l| scorer.score(&l.id, &l.embedding).expect("score"))
        .collect();
    let vectors: Vec<Vec<f32>> = lines.into_iter().map(|l| l.embedding).collect();
    check(&golden, &scored, Some(&vectors));
}

#[tokio::test(flavor = "multi_thread")]
async fn real_scores_match_python() {
    let files = real_golden_files();
    if files.is_empty() {
        eprintln!("no real golden file yet (data/parity/*.json); only the fixture is checked");
        return;
    }
    let cache = std::env::var_os("SIAGA_EMBED_CACHE")
        .map(PathBuf::from)
        .unwrap_or_else(|| repo().join("data/raw/fastembed"));
    let embedder = FastEmbedder::start(&cache, 64).expect("embedder");
    for f in files {
        check_real(&f, &embedder).await;
    }
}
