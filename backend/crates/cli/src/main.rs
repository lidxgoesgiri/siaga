//! `siaga-cli`: embed and score texts with the same code the server uses.

use std::path::PathBuf;
use std::process::ExitCode;

use clap::{Parser, Subcommand};

#[derive(Debug, Parser)]
#[command(name = "siaga-cli", version, about)]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Debug, Subcommand)]
enum Command {
    /// Embed texts (one per line of INPUT) into JSON arrays, the vectors the server uses.
    Embed {
        /// Text file with one message per line.
        #[arg(long)]
        input: PathBuf,
        /// Where to write the embeddings (NDJSON); standard output when absent.
        #[arg(long)]
        output: Option<PathBuf>,
    },
    /// Score texts with a model file: class probabilities, s0 and s1.
    Score {
        /// Model file (contracts/schemas/data/classifier-model.schema.json).
        #[arg(long)]
        model: PathBuf,
        /// Text file with one message per line.
        #[arg(long)]
        input: PathBuf,
    },
}

/// Exit code for a command that exists but is not implemented yet.
const NOT_IMPLEMENTED: u8 = 2;

fn main() -> ExitCode {
    let cli = Cli::parse();
    let name = match &cli.command {
        Command::Embed { .. } => "embed",
        Command::Score { .. } => "score",
    };
    eprintln!("siaga-cli {name}: not implemented yet ({cli:?})");
    ExitCode::from(NOT_IMPLEMENTED)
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
    }
}
