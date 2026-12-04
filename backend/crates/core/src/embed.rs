//! Sentence embeddings.

use async_trait::async_trait;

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

/// all-MiniLM-L6-v2 through fastembed (ONNX Runtime, one thread), owned by one dedicated thread.
#[derive(Debug)]
pub struct FastEmbedder {
    _private: (),
}

impl FastEmbedder {
    /// Loads the model from `cache_dir` (baked into the image at build time) and starts the
    /// embedding thread. `max_batch` caps the size of a micro-batch.
    pub fn start(cache_dir: &std::path::Path, max_batch: usize) -> Result<Self, CoreError> {
        todo!("FastEmbedder::start({}, {max_batch})", cache_dir.display())
    }
}

#[async_trait]
impl Embedder for FastEmbedder {
    fn model(&self) -> &str {
        todo!("FastEmbedder::model")
    }

    fn dim(&self) -> usize {
        todo!("FastEmbedder::dim")
    }

    async fn embed(&self, texts: &[String]) -> Result<Vec<Vec<f32>>, CoreError> {
        todo!("FastEmbedder::embed({} texts)", texts.len())
    }
}
