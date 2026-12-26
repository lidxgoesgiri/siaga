//! `siaga-cli planted-errors`: what the check in front of the agent's drafts catches.
//!
//! Takes every draft the language model wrote in a recorded run, with the reports it had read, and
//! plants one error at a time in it. Each of those drafts goes through the same [`check`] as a draft
//! on the server. The errors are found with plain patterns and not with the check's own reading of
//! a draft, so one that it cannot see counts against it.

use std::collections::HashMap;
use std::ops::Range;
use std::sync::LazyLock;

use regex::Regex;
use serde::{Deserialize, Serialize};
use siaga_contract::{
    CommitSha, DemoRole, Draft, DraftAuthor, DraftFound, EventId, MessageDecided, RecordingHeader,
    SseEnvelope, SseEvent, Timestamp,
};
use siaga_core::LIKELY_URGENT;
use siaga_core::agent::{Case, Citation, DraftAnswer, Found, Report, check};
use uuid::Uuid;

use crate::CliError;

/// The errors, in the order of the result file: a number one or ten times too high, a name or the
/// place out of another draft, a quote with a word left out, a quote credited to another report,
/// another team, and an item that no report names. The check does not claim to see the last one.
pub const KINDS: [&str; 7] = ["number", "name", "place", "quote", "source", "team", "item"];

const ITEMS: [&str; 3] = ["insulin", "blankets", "fuel"];

static NUMBER: LazyLock<Regex> = LazyLock::new(|| Regex::new("[0-9]+").expect("number pattern"));

/// Words that start with a capital letter, as far as they follow each other.
static NAME: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\p{Lu}[\p{L}\p{M}’'-]*(?: \p{Lu}[\p{L}\p{M}’'-]*)*").expect("name pattern")
});

/// One kind of error: how often it was planted, and how often the check sent the draft back.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Planted {
    pub error: String,
    pub planted: usize,
    pub sent_back: usize,
}

/// The result file, `eval/results/agent_check.json`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PlantedErrors {
    /// Commit and time of the recording: the counts follow from it.
    pub commit: CommitSha,
    pub generated_at: Timestamp,
    pub fixture: bool,
    pub event: EventId,
    /// Drafts of the language model in the recording, and how many of them the check sends back as
    /// they are.
    pub drafts: usize,
    pub untouched_sent_back: usize,
    pub errors: Vec<Planted>,
}

/// Plants the errors in every draft the model wrote in a recording (`*.ndjson`).
pub fn plant(recording: &str) -> Result<PlantedErrors, CliError> {
    fn parse<T: serde::de::DeserializeOwned>(line: usize, text: &str) -> Result<T, CliError> {
        serde_json::from_str(text).map_err(|e| CliError::Parse {
            path: "recording".into(),
            line,
            message: e.to_string(),
        })
    }
    let mut lines = recording.lines();
    let header: RecordingHeader = parse(1, lines.next().unwrap_or_default())?;
    let mut messages = HashMap::new();
    // The place the map gave each incident, and the last state of its draft.
    let mut drafts: Vec<(String, Draft)> = Vec::new();
    for (i, line) in lines.enumerate() {
        match parse::<SseEnvelope>(i + 2, line)?.event {
            SseEvent::MessageDecided(m) => {
                messages.insert(m.id, m);
            }
            SseEvent::DraftUpdated(d) => match drafts.iter_mut().find(|(_, known)| known.id == d.id) {
                Some((_, last)) => *last = d,
                None => drafts.push((d.place.clone(), d)),
            },
            _ => {}
        }
    }
    let cases = drafts
        .into_iter()
        .filter(|(_, d)| d.author == Some(DraftAuthor::Agent))
        .map(|(place, d)| case_of(place, &d, &messages))
        .collect::<Result<Vec<_>, _>>()?;

    let mut tried = Vec::new();
    for (i, (case, draft)) in cases.iter().enumerate() {
        let others = cases.iter().enumerate().filter(|(j, _)| *j != i);
        let elsewhere: Vec<&str> = others.map(|(_, (_, d))| d.place.as_str()).collect();
        tried.extend(
            errors(case, draft, &elsewhere)
                .into_iter()
                .map(|(kind, wrong)| (kind, check(case, &wrong).is_err())),
        );
    }
    Ok(PlantedErrors {
        commit: header.commit,
        generated_at: header.generated_at,
        fixture: header.fixture,
        event: header.event,
        drafts: cases.len(),
        untouched_sent_back: cases.iter().filter(|(c, d)| check(c, d).is_err()).count(),
        errors: KINDS
            .iter()
            .map(|kind| Planted {
                error: (*kind).into(),
                planted: tried.iter().filter(|(k, _)| k == kind).count(),
                sent_back: tried.iter().filter(|(k, back)| k == kind && *back).count(),
            })
            .collect(),
    })
}

/// A draft of the recording as the check saw it: the reports in the order the agent read them.
fn case_of(
    place: String,
    draft: &Draft,
    messages: &HashMap<Uuid, MessageDecided>,
) -> Result<(Case, DraftAnswer), CliError> {
    let missing = |what: &str| CliError::Usage(format!("the draft for {} has no {what}", draft.place));
    let reports = draft
        .reports
        .iter()
        .map(|r| {
            let message = messages
                .get(&r.message_id)
                .ok_or_else(|| missing("text for a report"))?;
            Ok(Report {
                message_id: r.message_id,
                text: message.text.clone(),
                urgent: message.s0 >= LIKELY_URGENT,
                found: match r.found {
                    DraftFound::Incident => Found::Incident,
                    DraftFound::Search => Found::Search,
                },
            })
        })
        .collect::<Result<Vec<_>, CliError>>()?;
    let evidence = draft.reports.iter().enumerate().filter_map(|(i, r)| {
        Some(Citation {
            report: i + 1,
            quote: r.quote.clone()?,
        })
    });
    let answer = DraftAnswer {
        team: draft.team.ok_or_else(|| missing("team"))?,
        summary: draft.summary.clone().ok_or_else(|| missing("summary"))?,
        needs: draft.needs.clone(),
        people: draft.people,
        place: draft.place.clone(),
        evidence: evidence.collect(),
    };
    let case = Case {
        place,
        reports,
        searches_left: 0,
        sent_back: None,
    };
    Ok((case, answer))
}

/// Every draft with one error in it, with the kind of the error. `elsewhere` holds places of other
/// drafts.
fn errors(case: &Case, draft: &DraftAnswer, elsewhere: &[&str]) -> Vec<(&'static str, DraftAnswer)> {
    let mut all = Vec::new();
    let mut add = |kind, change: &dyn Fn(&mut DraftAnswer)| {
        let mut wrong = draft.clone();
        change(&mut wrong);
        all.push((kind, wrong));
    };
    let summary = |at: Range<usize>, with: &str| {
        format!("{}{with}{}", &draft.summary[..at.start], &draft.summary[at.end..])
    };

    for number in NUMBER.find_iter(&draft.summary) {
        let n: u64 = number.as_str().parse().unwrap_or_default();
        for wrong in [n.saturating_add(1), n.saturating_mul(10)] {
            add("number", &|d| {
                d.summary = summary(number.range(), &wrong.to_string())
            });
        }
    }
    if let Some(n) = draft.people {
        for wrong in [n.saturating_add(1), n.saturating_mul(10)] {
            add("number", &|d| d.people = Some(wrong));
        }
    }
    for name in NAME.find_iter(&draft.summary).filter(|name| name.start() > 0) {
        for place in elsewhere {
            let other = place.split(',').next().unwrap_or(place);
            add("name", &|d| d.summary = summary(name.range(), other));
        }
    }
    for place in elsewhere {
        add("place", &|d| d.place = (*place).to_owned());
    }
    for (i, citation) in draft.evidence.iter().enumerate() {
        let words: Vec<&str> = citation.quote.split_whitespace().collect();
        for left_out in 1..words.len().saturating_sub(1) {
            // A bare "&" or "@" is no word. Posts write the first one as "&amp;".
            if words[left_out]
                .replace("&amp;", "&")
                .contains(char::is_alphanumeric)
            {
                let quote = [&words[..left_out], &words[left_out + 1..]].concat().join(" ");
                add("quote", &|d| d.evidence[i].quote.clone_from(&quote));
            }
        }
        for report in 1..=case.reports.len() {
            if draft.evidence.iter().all(|c| c.report != report) {
                add("source", &|d| d.evidence[i].report = report);
            }
        }
    }
    for team in [DemoRole::Sar, DemoRole::Medical, DemoRole::Logistics] {
        if team != draft.team {
            add("team", &|d| d.team = team);
        }
    }
    let ended = draft.summary.trim_end_matches('.');
    for item in ITEMS {
        if case.reports.iter().all(|r| !r.text.to_lowercase().contains(item)) {
            add("item", &|d| d.summary = format!("{ended} with {item}."));
        }
    }
    all
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use siaga_contract::{DemoRole, Need};
    use siaga_core::agent::{Citation, Found, Report, check};
    use uuid::Uuid;

    use super::*;

    fn report(text: &str) -> Report {
        Report {
            message_id: Uuid::now_v7(),
            text: text.into(),
            urgent: true,
            found: Found::Incident,
        }
    }

    #[test]
    fn plants_each_error_once_wherever_it_fits() {
        let case = Case {
            place: "Aluva".into(),
            reports: vec![
                report("SOS &amp; 9 people stuck @ Temple Road, no fuel"),
                report("Food is short in Aluva"),
                report("Our thoughts are with Kerala"),
            ],
            searches_left: 0,
            sent_back: None,
        };
        let draft = DraftAnswer {
            team: DemoRole::Sar,
            summary: "Rescue 9 people at Temple Road.".into(),
            needs: vec![Need::Rescue, Need::Food],
            people: Some(9),
            place: "Temple Road, Aluva".into(),
            evidence: vec![Citation {
                report: 1,
                quote: "SOS &amp; 9 people stuck @ Temple Road".into(),
            }],
        };
        assert_eq!(check(&case, &draft), Ok(()));

        let all = errors(&case, &draft, &["Pine Street, Beaumont"]);
        let of = |kind: &str| -> Vec<&DraftAnswer> {
            all.iter().filter(|(k, _)| *k == kind).map(|(_, d)| d).collect()
        };
        // One more and a zero more, in the summary and in the count of people.
        let numbers = of("number");
        assert_eq!(numbers.len(), 4);
        assert_eq!(numbers[0].summary, "Rescue 10 people at Temple Road.");
        assert_eq!(numbers[1].summary, "Rescue 90 people at Temple Road.");
        assert_eq!((numbers[2].people, numbers[3].people), (Some(10), Some(90)));
        // The first word of a sentence is no name.
        assert_eq!(of("name")[0].summary, "Rescue 9 people at Pine Street.");
        assert_eq!(of("name").len(), 1);
        assert_eq!(of("place")[0].place, "Pine Street, Beaumont");
        // Every inner word left out in turn, not the bare "&", as posts write it, and "@".
        let quotes: Vec<&str> = of("quote").iter().map(|d| d.evidence[0].quote.as_str()).collect();
        assert_eq!(
            quotes,
            [
                "SOS &amp; people stuck @ Temple Road",
                "SOS &amp; 9 stuck @ Temple Road",
                "SOS &amp; 9 people @ Temple Road",
                "SOS &amp; 9 people stuck @ Road"
            ]
        );
        // The same words, credited to each report the draft does not cite.
        assert_eq!(
            of("source")
                .iter()
                .map(|d| d.evidence[0].report)
                .collect::<Vec<_>>(),
            [2, 3]
        );
        assert_eq!(
            of("team").iter().map(|d| d.team).collect::<Vec<_>>(),
            [DemoRole::Medical, DemoRole::Logistics]
        );
        // A report names the fuel, so bringing some is no error.
        assert_eq!(
            of("item").iter().map(|d| d.summary.as_str()).collect::<Vec<_>>(),
            [
                "Rescue 9 people at Temple Road with insulin.",
                "Rescue 9 people at Temple Road with blankets.",
            ]
        );
        assert_eq!(all.len(), 4 + 1 + 1 + 4 + 2 + 2 + 2);
    }

    #[test]
    fn the_committed_counts_follow_from_the_committed_recording() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
        let read = |path: &str| std::fs::read_to_string(root.join(path)).expect(path);
        let counted = plant(&read("frontend/public/data/recorded-run.ndjson")).expect("plant");
        let committed: PlantedErrors =
            serde_json::from_str(&read("eval/results/agent_check.json")).expect("agent_check.json");
        assert_eq!(counted, committed);
    }
}
