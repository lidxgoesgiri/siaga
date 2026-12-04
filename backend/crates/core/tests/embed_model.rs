//! The real all-MiniLM-L6-v2 model. Ignored by default: it needs the model in
//! `SIAGA_EMBED_CACHE` (default `data/raw/fastembed` at the repo root) or network to download it.
//! Run with `cargo test -p siaga-core --test embed_model -- --ignored`.

use std::path::PathBuf;

use siaga_core::{Embedder, FastEmbedder, MINILM_DIM};

fn cache_dir() -> PathBuf {
    std::env::var_os("SIAGA_EMBED_CACHE")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../data/raw/fastembed"))
}

fn cosine(a: &[f32], b: &[f32]) -> f32 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the all-MiniLM-L6-v2 files or network"]
async fn minilm_embeds_like_sentence_transformers() {
    let e = FastEmbedder::start(&cache_dir(), 32).expect("model");
    let texts: Vec<String> = [
        "We need water and food at the shelter on Main Street",
        "Please send drinking water and food to the Main Street shelter",
        "What a beautiful sunset tonight",
    ]
    .map(String::from)
    .to_vec();
    let v = e.embed(&texts).await.expect("embed");
    assert_eq!(v.len(), 3);
    assert!(v.iter().all(|x| x.len() == MINILM_DIM));
    let norm: f32 = v[0].iter().map(|x| x * x).sum();
    assert!((norm - 1.0).abs() < 1e-5);
    assert!(cosine(&v[0], &v[1]) > 0.7, "paraphrases are close");
    assert!(cosine(&v[0], &v[2]) < 0.3, "unrelated texts are far");

    // A text embeds the same alone and inside a padded batch.
    let alone = e.embed(&texts[2..].to_vec()).await.expect("embed");
    let diff = alone[0]
        .iter()
        .zip(&v[2])
        .map(|(a, b)| (a - b).abs())
        .fold(0.0f32, f32::max);
    assert!(diff < 1e-5, "batch padding changed the vector by {diff}");
}
