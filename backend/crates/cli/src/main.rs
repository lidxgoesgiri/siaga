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
