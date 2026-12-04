//! Errors of the core components.

/// What can go wrong in the core. Extraction failures are not errors: an [`Extractor`](crate::Extractor)
/// reports them as an extraction status, because the gate never waits on the LLM.
#[derive(Debug, thiserror::Error)]
pub enum CoreError {
    /// A model or calibration file does not fit together (dimensions, classes, versions).
    #[error("invalid model: {0}")]
    InvalidModel(String),
    /// An input the caller should have rejected, e.g. an embedding of the wrong length.
    #[error("invalid input: {0}")]
    InvalidInput(String),
    /// The embedding runtime failed.
    #[error("embedding failed: {0}")]
    Embedding(String),
    /// The component is shutting down and takes no more work.
    #[error("shutting down")]
    ShuttingDown,
}
