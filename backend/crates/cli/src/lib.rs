//! The work behind `siaga-cli`: reading inputs, embedding and scoring, shared with the tests.

pub mod incidents;
pub mod planted;
pub mod reviews;

use std::io::{BufRead, Write};
use std::path::Path;

use serde::{Deserialize, Serialize};
use siaga_contract::{Alpha, Calibration, ClassifierModel};
use siaga_core::{ClassifierGate, CoreError, Embedder, Gate};

/// One input message.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct InputText {
    pub id: String,
    pub text: String,
}

/// One line of `siaga-cli embed` output.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EmbeddingLine {
    pub id: String,
    pub embedding: Vec<f32>,
}

/// One line of `siaga-cli score` output.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ScoreLine {
    pub id: String,
    pub s0: f64,
    pub s1: f64,
    /// Class probabilities in the model's `classes` order.
    pub probs: Vec<f64>,
    /// Gate value and decision, when a calibration file and alpha were given.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub g: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub passed: Option<bool>,
}

/// Errors of the command line, each with a message for standard error.
#[derive(Debug, thiserror::Error)]
pub enum CliError {
    #[error("{path}: {source}")]
    Io { path: String, source: std::io::Error },
    #[error("{path} line {line}: {message}")]
    Parse {
        path: String,
        line: usize,
        message: String,
    },
    #[error(transparent)]
    Core(#[from] CoreError),
    #[error("{0}")]
    Usage(String),
}

fn io_err(path: &Path) -> impl FnOnce(std::io::Error) -> CliError + '_ {
    move |source| CliError::Io {
        path: path.display().to_string(),
        source,
    }
}

/// Reads JSON from a file.
pub fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> Result<T, CliError> {
    let text = std::fs::read_to_string(path).map_err(io_err(path))?;
    serde_json::from_str(&text).map_err(|e| CliError::Parse {
        path: path.display().to_string(),
        line: e.line(),
        message: e.to_string(),
    })
}

/// Reads the messages to embed or score.
///
/// A `.jsonl` or `.ndjson` file holds one `{"id": …, "text": …}` object per line (texts may contain
/// newlines). Any other file holds one text per line, with the line number (from 1) as its id.
/// Blank lines are skipped in both.
pub fn read_inputs(path: &Path) -> Result<Vec<InputText>, CliError> {
    let file = std::fs::File::open(path).map_err(io_err(path))?;
    let jsonl = matches!(
        path.extension().and_then(|e| e.to_str()),
        Some("jsonl" | "ndjson")
    );
    let mut out = Vec::new();
    for (i, line) in std::io::BufReader::new(file).lines().enumerate() {
        let line = line.map_err(io_err(path))?;
        if line.trim().is_empty() {
            continue;
        }
        if jsonl {
            let input: InputText = serde_json::from_str(&line).map_err(|e| CliError::Parse {
                path: path.display().to_string(),
                line: i + 1,
                message: e.to_string(),
            })?;
            out.push(input);
        } else {
            out.push(InputText {
                id: (i + 1).to_string(),
                text: line,
            });
        }
    }
    Ok(out)
}

/// Reads `siaga-cli embed` output.
pub fn read_embeddings(path: &Path) -> Result<Vec<EmbeddingLine>, CliError> {
    let file = std::fs::File::open(path).map_err(io_err(path))?;
    let mut out = Vec::new();
    for (i, line) in std::io::BufReader::new(file).lines().enumerate() {
        let line = line.map_err(io_err(path))?;
        if line.trim().is_empty() {
            continue;
        }
        out.push(serde_json::from_str(&line).map_err(|e| CliError::Parse {
            path: path.display().to_string(),
            line: i + 1,
            message: e.to_string(),
        })?);
    }
    Ok(out)
}

/// Embeds every input in chunks of `chunk` texts, in input order.
pub async fn embed_all(
    embedder: &dyn Embedder,
    inputs: &[InputText],
    chunk: usize,
) -> Result<Vec<EmbeddingLine>, CliError> {
    let mut out = Vec::with_capacity(inputs.len());
    for part in inputs.chunks(chunk.max(1)) {
        let texts: Vec<String> = part.iter().map(|i| i.text.clone()).collect();
        let vectors = embedder.embed(&texts).await?;
        out.extend(part.iter().zip(vectors).map(|(i, embedding)| EmbeddingLine {
            id: i.id.clone(),
            embedding,
        }));
    }
    Ok(out)
}

/// The classifier and, optionally, the thresholds to decide with.
#[derive(Debug)]
pub struct Scorer {
    gate: ClassifierGate,
    classes: [siaga_contract::HumaidClass; 10],
    alpha: Option<Alpha>,
}

impl Scorer {
    /// From a model file, and a calibration file with an alpha to also decide. Without a
    /// calibration file the model is scored with an empty calibration (no thresholds).
    pub fn new(
        model: ClassifierModel,
        calibration: Option<Calibration>,
        alpha: Option<Alpha>,
    ) -> Result<Self, CliError> {
        let classes = model.classes;
        let calibration = match calibration {
            Some(c) => c,
            None => {
                if alpha.is_some() {
                    return Err(CliError::Usage("--alpha needs --calibration".into()));
                }
                empty_calibration(&model)
            }
        };
        Ok(Self {
            gate: ClassifierGate::new(model, calibration)?,
            classes,
            alpha,
        })
    }

    pub fn dim(&self) -> usize {
        self.gate.dim()
    }

    /// Scores one embedding.
    pub fn score(&self, id: &str, embedding: &[f32]) -> Result<ScoreLine, CliError> {
        let s = self.gate.score(embedding)?;
        let decision = match self.alpha {
            None => None,
            Some(alpha) => {
                let t = self.gate.thresholds(alpha).ok_or_else(|| {
                    CliError::Usage(format!("no guarantee is certifiable at alpha {alpha}"))
                })?;
                Some(self.gate.decide(&s, &t))
            }
        };
        Ok(ScoreLine {
            id: id.to_string(),
            s0: s.s0,
            s1: s.s1,
            probs: self.classes.iter().map(|&c| s.probs.get(c)).collect(),
            g: decision.map(|d| d.g),
            passed: decision.map(|d| d.passed),
        })
    }
}

fn empty_calibration(model: &ClassifierModel) -> Calibration {
    Calibration {
        commit: model.commit.clone(),
        generated_at: model.generated_at,
        fixture: model.fixture,
        model_id: model.model_id.clone(),
        version: "none".into(),
        delta: 0.05,
        alphas: Vec::new(),
        calibrated_on: Vec::new(),
        n_calibration: 0,
        entries: Vec::new(),
        histograms: siaga_contract::Histograms {
            s0: siaga_contract::ScoreHistogram {
                bin_edges: Vec::new(),
                positive: Vec::new(),
                negative: Vec::new(),
            },
            s1: siaga_contract::ScoreHistogram {
                bin_edges: Vec::new(),
                positive: Vec::new(),
                negative: Vec::new(),
            },
        },
    }
}

/// Writes one JSON object per line.
pub fn write_ndjson<T: Serialize>(out: &mut impl Write, items: &[T]) -> std::io::Result<()> {
    for item in items {
        serde_json::to_writer(&mut *out, item)?;
        out.write_all(b"\n")?;
    }
    out.flush()
}
