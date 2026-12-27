//! Round-trips every file in `contracts/fixtures/` through the contract types.
//!
//! The schema for each file comes from `contracts/schema-map.json`, the same rules
//! `contracts/tools/validate.py` uses, so a new fixture or schema without a Rust type fails here.
//! Numbers are compared as f64 (the fixtures write `60`, serde writes `60.0`) and timestamps as
//! instants (the fixtures write `.000Z`, chrono omits a zero fraction).

use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

use chrono::{DateTime, SecondsFormat, Utc};
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::Value;
use siaga_contract::*;

/// Every schema with a Rust type. Keep in step with `contracts/schemas/`; the type name must equal
/// the schema's `title`, which is also the TypeScript name.
macro_rules! schema_types {
    ($($schema:literal => $ty:ident),+ $(,)?) => {
        fn check_against(schema: &str, label: &str, value: &Value) -> Result<(), String> {
            match schema {
                $($schema => round_trip::<$ty>(label, value),)+
                other => Err(format!("{label}: no Rust type for schema {other}; add one to tests/fixtures.rs")),
            }
        }

        const SCHEMA_TYPES: &[(&str, &str)] = &[$(($schema, stringify!($ty))),+];
    };
}

schema_types! {
    "api/action-request.schema.json" => ActionRequest,
    "api/assignment-update.schema.json" => AssignmentUpdate,
    "api/draft-decision.schema.json" => DraftDecision,
    "api/draft-list.schema.json" => DraftList,
    "api/error.schema.json" => ApiError,
    "api/event-list.schema.json" => EventList,
    "api/health.schema.json" => Health,
    "api/incident-list.schema.json" => IncidentList,
    "api/ingest-accepted.schema.json" => IngestAccepted,
    "api/ingest-request.schema.json" => IngestRequest,
    "api/message-detail.schema.json" => MessageDetail,
    "api/ready.schema.json" => Ready,
    "api/report-receipt.schema.json" => ReportReceipt,
    "api/run-alpha.schema.json" => SetAlpha,
    "api/run-create.schema.json" => RunCreate,
    "api/run-guardrail.schema.json" => SetGuardrail,
    "api/run-import.schema.json" => RunImport,
    "api/run-list.schema.json" => RunList,
    "api/run-llm.schema.json" => SetLlm,
    "api/run-speed.schema.json" => SetSpeed,
    "api/run.schema.json" => Run,
    "api/summary-page.schema.json" => SummaryPage,
    "api/team-board.schema.json" => TeamBoard,
    "api/try-message-accepted.schema.json" => TryMessageAccepted,
    "api/try-message.schema.json" => TryMessage,
    "data/calibration.schema.json" => Calibration,
    "data/classifier-model.schema.json" => ClassifierModel,
    "data/event-catalog.schema.json" => EventCatalog,
    "data/event-stats.schema.json" => EventStats,
    "data/golden-scores.schema.json" => GoldenScores,
    "data/hero-sample.schema.json" => HeroSample,
    "data/loadtest.schema.json" => LoadtestResult,
    "data/loeo-results.schema.json" => LoeoResults,
    "data/phone-mask-cases.schema.json" => PhoneMaskCases,
    "data/recording-header.schema.json" => RecordingHeader,
    "data/replay-corpus.schema.json" => ReplayCorpus,
    "shared/alpha-option.schema.json" => AlphaOption,
    "shared/calibration-entry.schema.json" => CalibrationEntry,
    "shared/card.schema.json" => Card,
    "shared/extraction.schema.json" => Extraction,
    "shared/guarantee-state.schema.json" => GuaranteeState,
    "shared/receipt.schema.json" => Receipt,
    "sse/action-applied.schema.json" => ActionApplied,
    "sse/draft-updated.schema.json" => Draft,
    "sse/envelope.schema.json" => SseEnvelope,
    "sse/extraction-done.schema.json" => ExtractionDone,
    "sse/guarantee-updated.schema.json" => GuaranteeUpdated,
    "sse/guardrail-tightened.schema.json" => GuardrailTightened,
    "sse/incident-upserted.schema.json" => Incident,
    "sse/llm-state.schema.json" => LlmState,
    "sse/message-answered.schema.json" => MessageAnswered,
    "sse/message-decided.schema.json" => MessageDecided,
    "sse/queue-snapshot.schema.json" => QueueSnapshot,
    "sse/run-state.schema.json" => RunState,
}

/// Schemas that describe no payload of their own.
const NO_TYPE: &[&str] = &[
    "common.schema.json",
    "fixture-collection.schema.json",
    // Implemented as the `Provenance` trait.
    "data/provenance.schema.json",
];

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..")
}

fn read_json(path: &Path) -> Value {
    let text = fs::read_to_string(path).unwrap_or_else(|e| panic!("read {}: {e}", path.display()));
    serde_json::from_str(&text).unwrap_or_else(|e| panic!("parse {}: {e}", path.display()))
}

fn round_trip<T: DeserializeOwned + Serialize>(label: &str, value: &Value) -> Result<(), String> {
    let type_name = std::any::type_name::<T>();
    let typed: T = serde_json::from_value(value.clone())
        .map_err(|e| format!("{label}: does not parse as {type_name}: {e}"))?;
    let back = serde_json::to_value(&typed).map_err(|e| format!("{label}: does not serialise: {e}"))?;
    match first_difference(&normalize(value), &normalize(&back), String::new()) {
        None => Ok(()),
        Some(diff) => Err(format!(
            "{label}: changes in a round trip through {type_name} at {diff}"
        )),
    }
}

/// Numbers as f64 and RFC 3339 strings as one canonical form, so equal values compare equal.
fn normalize(value: &Value) -> Value {
    match value {
        Value::Number(n) => n
            .as_f64()
            .and_then(serde_json::Number::from_f64)
            .map_or_else(|| value.clone(), Value::Number),
        Value::String(s) => match DateTime::parse_from_rfc3339(s) {
            Ok(t) => Value::String(t.with_timezone(&Utc).to_rfc3339_opts(SecondsFormat::Nanos, true)),
            Err(_) => value.clone(),
        },
        Value::Array(items) => Value::Array(items.iter().map(normalize).collect()),
        Value::Object(map) => Value::Object(map.iter().map(|(k, v)| (k.clone(), normalize(v))).collect()),
        Value::Null | Value::Bool(_) => value.clone(),
    }
}

/// JSON pointer and values of the first place where `a` and `b` differ.
fn first_difference(a: &Value, b: &Value, at: String) -> Option<String> {
    match (a, b) {
        (Value::Object(x), Value::Object(y)) => {
            let keys: BTreeSet<&String> = x.keys().chain(y.keys()).collect();
            keys.into_iter().find_map(|k| match (x.get(k), y.get(k)) {
                (Some(va), Some(vb)) => first_difference(va, vb, format!("{at}/{k}")),
                (va, vb) => Some(format!("{at}/{k}: fixture {va:?}, round trip {vb:?}")),
            })
        }
        (Value::Array(x), Value::Array(y)) if x.len() == y.len() => x
            .iter()
            .zip(y)
            .enumerate()
            .find_map(|(i, (va, vb))| first_difference(va, vb, format!("{at}/{i}"))),
        _ if a == b => None,
        _ => Some(format!("{at}: fixture {a}, round trip {b}")),
    }
}

/// A rule of `contracts/schema-map.json`.
struct Rule {
    glob: String,
    schema: String,
    lines: Option<String>,
    examples: bool,
}

fn schema_map_rules() -> Vec<Rule> {
    let map = read_json(&repo_root().join("contracts/schema-map.json"));
    let rules = map["rules"]
        .as_array()
        .expect("schema-map.json has a rules array");
    rules
        .iter()
        .map(|r| Rule {
            glob: r["glob"].as_str().expect("rule glob").to_owned(),
            schema: r["schema"].as_str().expect("rule schema").to_owned(),
            lines: r.get("lines").and_then(Value::as_str).map(str::to_owned),
            examples: r.get("examples").and_then(Value::as_bool).unwrap_or(false),
        })
        .collect()
}

/// Glob match on `/`-separated paths: `*` matches within one segment, `**/` any number of segments.
fn glob_matches(glob: &str, path: &str) -> bool {
    fn segment_matches(pattern: &[u8], text: &[u8]) -> bool {
        match pattern.split_first() {
            None => text.is_empty(),
            Some((b'*', rest)) => (0..=text.len()).any(|i| segment_matches(rest, &text[i..])),
            Some((c, rest)) => text.first() == Some(c) && segment_matches(rest, &text[1..]),
        }
    }
    fn parts_match(glob: &[&str], path: &[&str]) -> bool {
        match glob.split_first() {
            None => path.is_empty(),
            Some((&"**", rest)) => (0..=path.len()).any(|i| parts_match(rest, &path[i..])),
            Some((g, rest)) => path.split_first().is_some_and(|(p, path_rest)| {
                segment_matches(g.as_bytes(), p.as_bytes()) && parts_match(rest, path_rest)
            }),
        }
    }
    let glob: Vec<&str> = glob.split('/').collect();
    let path: Vec<&str> = path.split('/').collect();
    parts_match(&glob, &path)
}

fn files_under(dir: &Path) -> Vec<PathBuf> {
    let mut files = Vec::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for entry in fs::read_dir(&dir).unwrap_or_else(|e| panic!("list {}: {e}", dir.display())) {
            let path = entry.expect("directory entry").path();
            if path.is_dir() {
                stack.push(path);
            } else {
                files.push(path);
            }
        }
    }
    files.sort();
    files
}

fn relative(path: &Path, base: &Path) -> String {
    path.strip_prefix(base)
        .expect("path under base")
        .to_string_lossy()
        .replace('\\', "/")
}

fn check_fixture(rel: &str, path: &Path, rules: &[Rule]) -> Result<usize, String> {
    let rule = rules
        .iter()
        .find(|r| glob_matches(&r.glob, rel))
        .ok_or_else(|| format!("{rel}: no rule in contracts/schema-map.json"))?;

    if let Some(lines_schema) = &rule.lines {
        let text = fs::read_to_string(path).map_err(|e| format!("{rel}: {e}"))?;
        let mut lines = text.lines().enumerate().filter(|(_, l)| !l.trim().is_empty());
        let (_, header) = lines.next().ok_or_else(|| format!("{rel}: empty recording"))?;
        let header: Value = serde_json::from_str(header).map_err(|e| format!("{rel}:1: {e}"))?;
        check_against(&rule.schema, &format!("{rel}:1"), &header)?;
        let mut count = 1;
        for (i, line) in lines {
            let label = format!("{rel}:{}", i + 1);
            let value: Value = serde_json::from_str(line).map_err(|e| format!("{label}: {e}"))?;
            check_against(lines_schema, &label, &value)?;
            count += 1;
        }
        return Ok(count);
    }

    let value = read_json(path);
    if rule.examples {
        let schema = value["schema"]
            .as_str()
            .ok_or_else(|| format!("{rel}: no schema field"))?;
        let examples = value["examples"]
            .as_array()
            .ok_or_else(|| format!("{rel}: no examples array"))?;
        for (i, example) in examples.iter().enumerate() {
            check_against(schema, &format!("{rel}#/examples/{i}"), example)?;
        }
        return Ok(examples.len());
    }
    check_against(&rule.schema, rel, &value)?;
    Ok(1)
}

#[test]
fn every_fixture_round_trips() {
    let root = repo_root();
    let rules = schema_map_rules();
    // The map is about JSON files, here as in `validate.py`: a sealed log is plain text.
    let mut fixtures = files_under(&root.join("contracts/fixtures"));
    fixtures.retain(|f| f.extension().is_some_and(|e| e == "json" || e == "ndjson"));
    assert!(
        fixtures.len() >= 30,
        "expected the committed fixtures, found {}",
        fixtures.len()
    );

    let mut failures = Vec::new();
    let mut checked = 0;
    for path in &fixtures {
        let rel = relative(path, &root);
        match check_fixture(&rel, path, &rules) {
            Ok(n) => checked += n,
            Err(e) => failures.push(e),
        }
    }
    assert!(
        failures.is_empty(),
        "{} fixture problem(s):\n{}",
        failures.len(),
        failures.join("\n")
    );
    assert!(checked > fixtures.len(), "checked only {checked} documents");
}

#[test]
fn every_schema_has_a_type_named_after_its_title() {
    let schemas_dir = repo_root().join("contracts/schemas");
    let on_disk: BTreeSet<String> = files_under(&schemas_dir)
        .iter()
        .map(|p| relative(p, &schemas_dir))
        .filter(|rel| !NO_TYPE.contains(&rel.as_str()))
        .collect();
    let mapped: BTreeSet<String> = SCHEMA_TYPES.iter().map(|(s, _)| (*s).to_owned()).collect();
    assert_eq!(
        on_disk, mapped,
        "schemas without a Rust type (left only) or stale entries (right only)"
    );

    for (schema, type_name) in SCHEMA_TYPES {
        let title = read_json(&schemas_dir.join(schema))["title"]
            .as_str()
            .map(str::to_owned);
        assert_eq!(
            title.as_deref(),
            Some(*type_name),
            "{schema}: title and Rust type differ"
        );
    }
}

#[test]
fn glob_rules_behave_like_the_validator() {
    assert!(glob_matches(
        "contracts/fixtures/api/*.json",
        "contracts/fixtures/api/run.json"
    ));
    assert!(!glob_matches(
        "contracts/fixtures/api/*.json",
        "contracts/fixtures/api/x/run.json"
    ));
    assert!(glob_matches("**/*.json", "a.json"));
    assert!(glob_matches("**/*.json", "data/stats/a.json"));
    assert!(!glob_matches("data/events.json", "data/events.json.bak"));
}

#[test]
fn fixture_flags_fail_the_production_check() {
    let calibration: Calibration = serde_json::from_value(read_json(
        &repo_root().join("contracts/fixtures/data/calibration.json"),
    ))
    .expect("calibration fixture parses");
    assert!(calibration.is_fixture());
    assert!(!calibration.is_production_ready());
    assert!(calibration.entry(ScoreName::S0, Alpha::Five).is_some());
}
