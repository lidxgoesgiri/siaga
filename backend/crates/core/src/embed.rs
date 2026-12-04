//! Sentence embeddings.

use std::path::Path;
use std::sync::mpsc;

use async_trait::async_trait;
use tokio::sync::oneshot;

use crate::CoreError;

/// Turns message texts into embeddings for the classifier.
///
/// The server, `siaga-cli embed` and the training pipeline must produce the same vectors for the
/// same text, so all of them go through one implementation of this trait.
#[async_trait]
pub trait Embedder: Send + Sync {
    /// Name of the embedding model, as written in the model file's `embedding.model`.
    fn model(&self) -> &str;

    /// Length of every vector [`embed`](Self::embed) returns (384 for all-MiniLM-L6-v2).
    fn dim(&self) -> usize;

    /// One L2-normalised embedding per text, in input order.
    ///
    /// Many tasks may call this at once; an implementation that needs exclusive access to its
    /// model collects concurrent calls into micro-batches on one thread.
    async fn embed(&self, texts: &[String]) -> Result<Vec<Vec<f32>>, CoreError>;
}

/// Name of the embedding model, as model files write it.
pub const MINILM_MODEL: &str = "sentence-transformers/all-MiniLM-L6-v2";

/// Embedding length of all-MiniLM-L6-v2.
pub const MINILM_DIM: usize = 384;

/// Tokens per text before truncation, as sentence-transformers uses for all-MiniLM-L6-v2.
pub const MINILM_MAX_TOKENS: usize = 256;

/// Most texts one backend call (one ONNX run) embeds. The run's memory grows with the number of
/// texts times the square of the longest one's tokens: 64 texts of up to 256 tokens took the
/// server past the 512 MB of Render's free instance, while runs of 16 stay far below it.
pub const MAX_TEXTS_PER_RUN: usize = 16;

/// What the embedding thread runs: one call embeds one micro-batch.
trait Backend: Send + 'static {
    fn embed_batch(&mut self, texts: &[String]) -> Result<Vec<Vec<f32>>, CoreError>;
}

/// One caller's texts and where its answer goes.
struct Job {
    texts: Vec<String>,
    reply: oneshot::Sender<Result<Vec<Vec<f32>>, CoreError>>,
}

/// all-MiniLM-L6-v2 through fastembed (ONNX Runtime, one thread), owned by one dedicated thread.
///
/// Calls from many tasks queue on a channel; the thread takes whatever is waiting, up to
/// `max_batch` texts, embeds it in ONNX runs of at most [`MAX_TEXTS_PER_RUN`] texts and hands
/// each caller its own vectors. A single request larger than `max_batch` is taken alone. Dropping
/// the embedder stops the thread once the queued work is done.
#[derive(Debug)]
pub struct FastEmbedder {
    jobs: mpsc::Sender<Job>,
    model: String,
    dim: usize,
}

impl FastEmbedder {
    /// Loads the model from `cache_dir` (baked into the image at build time) and starts the
    /// embedding thread. `max_batch` caps the size of a micro-batch.
    ///
    /// The cache uses the Hugging Face hub layout (`models--Qdrant--all-MiniLM-L6-v2-onnx/`).
    /// When the files are missing they are downloaded into `cache_dir`, which needs network.
    pub fn start(cache_dir: &Path, max_batch: usize) -> Result<Self, CoreError> {
        let backend = onnx::load(cache_dir)?;
        Self::start_with(backend, max_batch, MINILM_MODEL.to_string(), MINILM_DIM)
    }

    fn start_with(
        mut backend: impl Backend,
        max_batch: usize,
        model: String,
        dim: usize,
    ) -> Result<Self, CoreError> {
        let max_batch = max_batch.max(1);
        let (jobs, rx) = mpsc::channel::<Job>();
        std::thread::Builder::new()
            .name("siaga-embed".into())
            .spawn(move || {
                while let Ok(first) = rx.recv() {
                    let mut batch = vec![first];
                    let mut size = batch[0].texts.len();
                    while size < max_batch {
                        match rx.try_recv() {
                            Ok(job) => {
                                size += job.texts.len();
                                batch.push(job);
                            }
                            Err(_) => break,
                        }
                    }
                    run_batch(&mut backend, batch, dim);
                }
            })
            .map_err(|e| CoreError::Embedding(format!("cannot start the embedding thread: {e}")))?;
        Ok(Self { jobs, model, dim })
    }
}

/// Embeds the texts of every job and answers each job. Jobs whose callers gave up are skipped; an
/// error goes to every caller in the batch.
fn run_batch(backend: &mut impl Backend, batch: Vec<Job>, dim: usize) {
    let batch: Vec<Job> = batch.into_iter().filter(|j| !j.reply.is_closed()).collect();
    if batch.is_empty() {
        return;
    }
    let texts: Vec<String> = batch.iter().flat_map(|j| j.texts.iter().cloned()).collect();
    let result = embed_in_runs(backend, &texts).and_then(|vectors| check_vectors(vectors, texts.len(), dim));
    match result {
        Ok(vectors) => {
            let mut vectors = vectors.into_iter();
            for job in batch {
                let mine: Vec<Vec<f32>> = vectors.by_ref().take(job.texts.len()).collect();
                let _ = job.reply.send(Ok(mine));
            }
        }
        Err(e) => {
            let message = e.to_string();
            for job in batch {
                let _ = job.reply.send(Err(CoreError::Embedding(message.clone())));
            }
        }
    }
}

/// The vectors of `texts`, in order, from backend calls of at most [`MAX_TEXTS_PER_RUN`] texts.
fn embed_in_runs(backend: &mut impl Backend, texts: &[String]) -> Result<Vec<Vec<f32>>, CoreError> {
    let mut vectors = Vec::with_capacity(texts.len());
    for run in texts.chunks(MAX_TEXTS_PER_RUN) {
        vectors.extend(backend.embed_batch(run)?);
    }
    Ok(vectors)
}

/// One finite, L2-normalised vector of `dim` values per text.
fn check_vectors(mut vectors: Vec<Vec<f32>>, count: usize, dim: usize) -> Result<Vec<Vec<f32>>, CoreError> {
    if vectors.len() != count {
        return Err(CoreError::Embedding(format!(
            "{} vectors for {count} texts",
            vectors.len()
        )));
    }
    for v in &mut vectors {
        if v.len() != dim {
            return Err(CoreError::Embedding(format!(
                "vector of {} values, expected {dim}",
                v.len()
            )));
        }
        if v.iter().any(|x| !x.is_finite()) {
            return Err(CoreError::Embedding("non-finite value in an embedding".into()));
        }
        let norm = v
            .iter()
            .map(|x| f64::from(*x) * f64::from(*x))
            .sum::<f64>()
            .sqrt();
        if norm > 0.0 {
            for x in v.iter_mut() {
                *x = (f64::from(*x) / norm) as f32;
            }
        }
    }
    Ok(vectors)
}

#[async_trait]
impl Embedder for FastEmbedder {
    fn model(&self) -> &str {
        &self.model
    }

    fn dim(&self) -> usize {
        self.dim
    }

    async fn embed(&self, texts: &[String]) -> Result<Vec<Vec<f32>>, CoreError> {
        if texts.is_empty() {
            return Ok(Vec::new());
        }
        let (reply, answer) = oneshot::channel();
        self.jobs
            .send(Job {
                texts: texts.to_vec(),
                reply,
            })
            .map_err(|_| CoreError::ShuttingDown)?;
        answer.await.map_err(|_| CoreError::ShuttingDown)?
    }
}

#[cfg(feature = "fastembed")]
mod onnx {
    use std::path::Path;

    use fastembed::{EmbeddingModel, TextEmbedding, TextInitOptions};

    use super::{Backend, MINILM_MAX_TOKENS};
    use crate::CoreError;

    struct Onnx(TextEmbedding);

    impl Backend for Onnx {
        fn embed_batch(&mut self, texts: &[String]) -> Result<Vec<Vec<f32>>, CoreError> {
            self.0
                .embed(texts, Some(texts.len()))
                .map_err(|e| CoreError::Embedding(e.to_string()))
        }
    }

    pub(super) fn load(cache_dir: &Path) -> Result<impl Backend, CoreError> {
        let options = TextInitOptions::new(EmbeddingModel::AllMiniLML6V2)
            .with_cache_dir(cache_dir.to_path_buf())
            .with_max_length(MINILM_MAX_TOKENS)
            .with_intra_threads(1)
            .with_show_download_progress(false);
        TextEmbedding::try_new(options).map(Onnx).map_err(|e| {
            CoreError::Embedding(format!(
                "cannot load all-MiniLM-L6-v2 from {}: {e}",
                cache_dir.display()
            ))
        })
    }
}

#[cfg(not(feature = "fastembed"))]
mod onnx {
    use std::path::Path;

    use super::Backend;
    use crate::CoreError;

    struct Never;

    impl Backend for Never {
        fn embed_batch(&mut self, _texts: &[String]) -> Result<Vec<Vec<f32>>, CoreError> {
            Err(CoreError::Embedding("built without the fastembed feature".into()))
        }
    }

    pub(super) fn load(_cache_dir: &Path) -> Result<impl Backend, CoreError> {
        Err::<Never, _>(CoreError::Embedding(
            "siaga-core was built without the fastembed feature".into(),
        ))
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    use super::*;

    /// Embeds a text as [len, 1, 0, ...] and records batch sizes; slow, so jobs pile up.
    struct Fake {
        batches: Arc<Mutex<Vec<usize>>>,
        fail_on: Option<String>,
    }

    impl Backend for Fake {
        fn embed_batch(&mut self, texts: &[String]) -> Result<Vec<Vec<f32>>, CoreError> {
            std::thread::sleep(Duration::from_millis(20));
            self.batches.lock().expect("lock").push(texts.len());
            if let Some(bad) = &self.fail_on
                && texts.contains(bad)
            {
                return Err(CoreError::Embedding("boom".into()));
            }
            Ok(texts
                .iter()
                .map(|t| vec![t.len() as f32, 1.0, 0.0, 0.0])
                .collect())
        }
    }

    fn fake(max_batch: usize, fail_on: Option<&str>) -> (Arc<FastEmbedder>, Arc<Mutex<Vec<usize>>>) {
        let batches = Arc::new(Mutex::new(Vec::new()));
        let backend = Fake {
            batches: batches.clone(),
            fail_on: fail_on.map(String::from),
        };
        let e = FastEmbedder::start_with(backend, max_batch, "fake".into(), 4).expect("start");
        (Arc::new(e), batches)
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn concurrent_calls_share_micro_batches_and_keep_their_order() {
        let (e, batches) = fake(16, None);
        let mut tasks = Vec::new();
        for i in 0..20usize {
            let e = e.clone();
            tasks.push(tokio::spawn(async move {
                let texts: Vec<String> = (0..3).map(|j| "x".repeat(i * 3 + j + 1)).collect();
                (i, e.embed(&texts).await)
            }));
        }
        for t in tasks {
            let (i, out) = t.await.expect("join");
            let out = out.expect("embed");
            assert_eq!(out.len(), 3);
            for (j, v) in out.iter().enumerate() {
                // Normalised [len, 1, 0, 0]: the ratio keeps the text length.
                let len = (i * 3 + j + 1) as f32;
                assert!((v[0] / v[1] - len).abs() < 1e-3 * len, "{v:?}");
                let norm: f32 = v.iter().map(|x| x * x).sum();
                assert!((norm - 1.0).abs() < 1e-5);
            }
        }
        let batches = batches.lock().expect("lock").clone();
        assert_eq!(batches.iter().sum::<usize>(), 60);
        assert!(batches.len() < 20, "no micro-batching happened: {batches:?}");
        assert!(batches.iter().all(|&b| b <= MAX_TEXTS_PER_RUN), "{batches:?}");
    }

    #[tokio::test]
    async fn a_large_request_is_embedded_in_runs_of_bounded_size() {
        let (e, batches) = fake(64, None);
        let texts: Vec<String> = (1..=40).map(|n| "x".repeat(n)).collect();
        let out = e.embed(&texts).await.expect("embed");
        assert_eq!(out.len(), 40);
        for (n, v) in (1..=40).zip(&out) {
            assert!((v[0] / v[1] - n as f32).abs() < 1e-3 * n as f32, "{n}: {v:?}");
        }
        assert_eq!(*batches.lock().expect("lock"), vec![16, 16, 8]);
    }

    #[tokio::test]
    async fn an_error_reaches_every_caller_and_the_thread_survives() {
        let (e, _) = fake(8, Some("bad"));
        let err = e.embed(&["bad".to_string()]).await.expect_err("fails");
        assert!(matches!(err, CoreError::Embedding(_)));
        let ok = e.embed(&["good".to_string()]).await.expect("still works");
        assert_eq!(ok.len(), 1);
        assert!(e.embed(&[]).await.expect("empty").is_empty());
        assert_eq!((e.model(), e.dim()), ("fake", 4));
    }

    #[test]
    fn rejects_wrong_dimensions() {
        assert!(check_vectors(vec![vec![1.0; 3]], 1, 4).is_err());
        assert!(check_vectors(vec![vec![1.0; 4]], 2, 4).is_err());
        assert!(check_vectors(vec![vec![f32::NAN; 4]], 1, 4).is_err());
    }
}
