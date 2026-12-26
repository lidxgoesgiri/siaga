//! `siaga-cli`: embed and score texts with the same code the server uses.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use clap::{Parser, Subcommand};
use siaga_cli::{CliError, Scorer, embed_all, read_embeddings, read_inputs, read_json, write_ndjson};
use siaga_contract::Alpha;
use siaga_core::FastEmbedder;

#[derive(Debug, Parser)]
#[command(name = "siaga-cli", version, about)]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Debug, Subcommand)]
enum Command {
    /// Embed texts into NDJSON lines {"id", "embedding"}: the vectors the server uses.
    Embed {
        /// One text per line, or `.jsonl`/`.ndjson` with {"id", "text"} per line.
        #[arg(long)]
        input: PathBuf,
        /// Where to write the embeddings (NDJSON); standard output when absent.
        #[arg(long)]
        output: Option<PathBuf>,
        /// Model cache (Hugging Face layout); the model downloads there when missing.
        #[arg(long, env = "SIAGA_EMBED_CACHE", default_value = ".fastembed_cache")]
        cache_dir: PathBuf,
        /// Texts per micro-batch.
        #[arg(long, default_value_t = 64)]
        batch: usize,
    },
    /// Score texts with a model file into NDJSON lines {"id", "s0", "s1", "probs"[, "g", "passed"]}.
    Score {
        /// Model file (contracts/schemas/data/classifier-model.schema.json).
        #[arg(long)]
        model: PathBuf,
        /// Texts to embed and score: one per line, or `.jsonl`/`.ndjson` with {"id", "text"}.
        #[arg(long, required_unless_present = "embeddings", conflicts_with = "embeddings")]
        input: Option<PathBuf>,
        /// Embeddings from `siaga-cli embed`, instead of texts.
        #[arg(long)]
        embeddings: Option<PathBuf>,
        /// Calibration file, to add the gate value and decision at --alpha.
        #[arg(long, requires = "alpha")]
        calibration: Option<PathBuf>,
        /// 0.02, 0.05 or 0.1.
        #[arg(long, requires = "calibration", value_parser = parse_alpha)]
        alpha: Option<Alpha>,
        /// Where to write the scores (NDJSON); standard output when absent.
        #[arg(long)]
        output: Option<PathBuf>,
        #[arg(long, env = "SIAGA_EMBED_CACHE", default_value = ".fastembed_cache")]
        cache_dir: PathBuf,
        #[arg(long, default_value_t = 64)]
        batch: usize,
    },
    /// Run the server's clustering offline on a replay corpus, over a grid of settings; writes
    /// NDJSON: the gate and geocoder funnel, then one summary per setting.
    Incidents {
        /// Replay corpus (data/replay/<event>.json).
        #[arg(long)]
        replay: PathBuf,
        /// Event catalog, for the event's bounding box.
        #[arg(long, default_value = "../data/events.json")]
        events: PathBuf,
        /// Folders with data/models/<model_id>.json and data/calibration/<model_id>.json.
        #[arg(long, default_value = "../data/models")]
        models: PathBuf,
        #[arg(long, default_value = "../data/calibration")]
        calibrations: PathBuf,
        /// GeoNames cities15000.txt.
        #[arg(long, env = "SIAGA_GEONAMES_PATH")]
        geonames: PathBuf,
        #[arg(long, default_value = "0.05", value_parser = parse_alpha)]
        alpha: Alpha,
        /// Embeddings of the corpus (`siaga-cli embed` format): read when the file exists, else
        /// computed and written there.
        #[arg(long)]
        embeddings: Option<PathBuf>,
        #[arg(long, value_delimiter = ',', default_value = "5,10,25")]
        radius_km: Vec<f64>,
        #[arg(long, value_delimiter = ',', default_value = "1,6,24")]
        window_h: Vec<f64>,
        #[arg(long, value_delimiter = ',', default_value = "0.85,0.9,0.95")]
        similarity: Vec<f64>,
        /// Longest incident span, in hours.
        #[arg(long, value_delimiter = ',', default_value = "6")]
        max_span_h: Vec<f64>,
        /// Also print up to this many message pairs per similarity band, to read.
        #[arg(long, default_value_t = 0)]
        pairs: usize,
        #[arg(long, env = "SIAGA_EMBED_CACHE", default_value = ".fastembed_cache")]
        cache_dir: PathBuf,
    },
    /// Plant errors in the drafts the language model wrote in a recorded run, one at a time, and
    /// count how many of those drafts the agent's check sends back.
    PlantedErrors {
        #[arg(long, default_value = "../frontend/public/data/recorded-run.ndjson")]
        recording: PathBuf,
        /// Where to write the counts (JSON); standard output when absent.
        #[arg(long)]
        output: Option<PathBuf>,
    },
    /// Ask the agent that reviews drafts about drafts whose flaw is known. One question to the language
    /// model for each draft that has no answer in --output yet, with the keys the server reads.
    ReviewDrafts {
        #[arg(long, default_value = "crates/cli/review_cases.json")]
        cases: PathBuf,
        /// Commit of the code that asks, for a new result file.
        #[arg(long)]
        commit: String,
        /// Answers and counts (JSON), written after every answer.
        #[arg(long, default_value = "../eval/results/review.json")]
        output: PathBuf,
    },
}

fn parse_alpha(s: &str) -> Result<Alpha, String> {
    let v: f64 = s.parse().map_err(|e| format!("{e}"))?;
    Alpha::from_value(v).ok_or_else(|| "alpha must be 0.02, 0.05 or 0.1".to_string())
}

fn main() -> ExitCode {
    let cli = Cli::parse();
    let runtime = match tokio::runtime::Builder::new_multi_thread().enable_all().build() {
        Ok(r) => r,
        Err(e) => {
            eprintln!("siaga-cli: cannot start the runtime: {e}");
            return ExitCode::FAILURE;
        }
    };
    match runtime.block_on(run(cli.command)) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("siaga-cli: {e}");
            ExitCode::FAILURE
        }
    }
}

fn writer(path: Option<&Path>) -> Result<Box<dyn Write>, CliError> {
    Ok(match path {
        Some(p) => Box::new(std::io::BufWriter::new(std::fs::File::create(p).map_err(
            |source| CliError::Io {
                path: p.display().to_string(),
                source,
            },
        )?)),
        None => Box::new(std::io::BufWriter::new(std::io::stdout().lock())),
    })
}

fn write_err(e: std::io::Error) -> CliError {
    CliError::Io {
        path: "output".into(),
        source: e,
    }
}

async fn run(command: Command) -> Result<(), CliError> {
    match command {
        Command::Embed {
            input,
            output,
            cache_dir,
            batch,
        } => {
            let inputs = read_inputs(&input)?;
            let embedder = FastEmbedder::start(&cache_dir, batch)?;
            let lines = embed_all(&embedder, &inputs, batch).await?;
            write_ndjson(&mut writer(output.as_deref())?, &lines).map_err(write_err)
        }
        Command::Score {
            model,
            input,
            embeddings,
            calibration,
            alpha,
            output,
            cache_dir,
            batch,
        } => {
            let calibration = calibration.as_deref().map(read_json).transpose()?;
            let scorer = Scorer::new(read_json(&model)?, calibration, alpha)?;
            let vectors = match (input, embeddings) {
                (_, Some(path)) => read_embeddings(&path)?,
                (Some(path), None) => {
                    let inputs = read_inputs(&path)?;
                    let embedder = FastEmbedder::start(&cache_dir, batch)?;
                    embed_all(&embedder, &inputs, batch).await?
                }
                (None, None) => return Err(CliError::Usage("give --input or --embeddings".into())),
            };
            let scores = vectors
                .iter()
                .map(|v| scorer.score(&v.id, &v.embedding))
                .collect::<Result<Vec<_>, _>>()?;
            write_ndjson(&mut writer(output.as_deref())?, &scores).map_err(write_err)
        }
        Command::Incidents {
            replay,
            events,
            models,
            calibrations,
            geonames,
            alpha,
            embeddings,
            radius_km,
            window_h,
            similarity,
            max_span_h,
            pairs,
            cache_dir,
        } => {
            use siaga_cli::incidents::{cluster, prepare, similar_pairs};
            let corpus: siaga_contract::ReplayCorpus = read_json(&replay)?;
            let catalog: siaga_contract::EventCatalog = read_json(&events)?;
            let bbox = catalog
                .events
                .iter()
                .find(|e| e.id == corpus.event)
                .map(|e| e.bbox)
                .ok_or_else(|| CliError::Usage(format!("{} is not in the catalog", corpus.event)))?;
            let file = format!("{}.json", corpus.model_id);
            let gate = siaga_core::ClassifierGate::new(
                read_json(&models.join(&file))?,
                read_json(&calibrations.join(&file))?,
            )?;
            let vectors = match embeddings.as_deref().filter(|p| p.exists()) {
                Some(path) => read_embeddings(path)?,
                None => {
                    let inputs: Vec<siaga_cli::InputText> = corpus
                        .messages
                        .iter()
                        .map(|m| siaga_cli::InputText {
                            id: m.id.clone(),
                            text: m.text.clone(),
                        })
                        .collect();
                    let embedder = FastEmbedder::start(&cache_dir, 64)?;
                    let lines = embed_all(&embedder, &inputs, 64).await?;
                    if let Some(path) = &embeddings {
                        write_ndjson(&mut writer(Some(path))?, &lines).map_err(write_err)?;
                    }
                    lines
                }
            };
            if vectors.len() != corpus.messages.len()
                || vectors.iter().zip(&corpus.messages).any(|(v, m)| v.id != m.id)
            {
                return Err(CliError::Usage(
                    "the embeddings do not belong to this corpus".into(),
                ));
            }
            let vectors: Vec<Vec<f32>> = vectors.into_iter().map(|v| v.embedding).collect();
            let geocoder = siaga_geo::GeoNamesGeocoder::load(&geonames)?;
            let (funnel, messages) = prepare(&corpus, &vectors, &gate, alpha, &geocoder, &bbox)?;
            let mut out = writer(None)?;
            write_ndjson(&mut out, &[&funnel]).map_err(write_err)?;
            for &radius in &radius_km {
                for &window in &window_h {
                    for &sim in &similarity {
                        for &span in &max_span_h {
                            let config = siaga_geo::ClusterConfig {
                                radius_km: radius,
                                window_s: window * 3600.0,
                                duplicate_similarity: sim,
                                max_span_s: span * 3600.0,
                            };
                            let (summary, _) = cluster(&corpus.event, &messages, config);
                            write_ndjson(&mut out, &[&summary]).map_err(write_err)?;
                        }
                    }
                }
            }
            if pairs > 0 {
                for band in [(0.95f32, 1.01f32), (0.9, 0.95), (0.85, 0.9), (0.8, 0.85)] {
                    for (s, a, b) in similar_pairs(&messages, band.0, band.1, pairs) {
                        let line = serde_json::json!({ "similarity": s, "a": a, "b": b });
                        write_ndjson(&mut out, &[line]).map_err(write_err)?;
                    }
                }
            }
            Ok(())
        }
        Command::PlantedErrors { recording, output } => {
            let text = std::fs::read_to_string(&recording).map_err(|source| CliError::Io {
                path: recording.display().to_string(),
                source,
            })?;
            let counts = serde_json::to_string_pretty(&siaga_cli::planted::plant(&text)?)
                .map_err(|e| write_err(e.into()))?;
            writeln!(writer(output.as_deref())?, "{counts}").map_err(write_err)
        }
        Command::ReviewDrafts {
            cases,
            commit,
            output,
        } => {
            use siaga_cli::reviews::{Reviews, review};
            let cases = read_json(&cases)?;
            let mut reviews = match output.exists() {
                true => read_json(&output)?,
                false => Reviews::new(commit),
            };
            let reviewer = siaga_llm::LlmExtractor::new(siaga_llm::LlmConfig::from_env());
            review(&cases, &reviewer, &mut reviews, |reviews| {
                let json = serde_json::to_string_pretty(reviews).map_err(|e| write_err(e.into()))?;
                writeln!(writer(Some(&output))?, "{json}").map_err(write_err)
            })
            .await
        }
    }
}

#[cfg(test)]
mod tests {
    use clap::CommandFactory;

    use super::*;

    #[test]
    fn cli_definition_is_valid() {
        Cli::command().debug_assert();
    }

    #[test]
    fn parses_score() {
        let cli = Cli::try_parse_from(["siaga-cli", "score", "--model", "m.json", "--input", "in.txt"])
            .expect("parse");
        assert!(matches!(cli.command, Command::Score { .. }));
        let cli = Cli::try_parse_from([
            "siaga-cli",
            "score",
            "--model",
            "m.json",
            "--embeddings",
            "e.ndjson",
            "--calibration",
            "c.json",
            "--alpha",
            "0.05",
        ])
        .expect("parse");
        assert!(matches!(
            cli.command,
            Command::Score {
                alpha: Some(Alpha::Five),
                ..
            }
        ));
        assert!(Cli::try_parse_from(["siaga-cli", "score", "--model", "m.json"]).is_err());
        assert!(
            Cli::try_parse_from([
                "siaga-cli",
                "score",
                "--model",
                "m",
                "--input",
                "i",
                "--alpha",
                "0.03",
                "--calibration",
                "c"
            ])
            .is_err()
        );
    }
}
