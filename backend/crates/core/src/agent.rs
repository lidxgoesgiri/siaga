//! The incident agent: what it reads, what it may answer, and the checks that decide.
//!
//! A language model reads the reports of one place and answers one step at a time: search the run
//! for more reports, draft one assignment for one team, or say that there is nothing to assign.
//! Nothing it writes about the reports is taken on trust. [`check`] compares a draft with the
//! reports it cites, in plain code, and a draft that fails goes back with the reasons. Without a
//! model, or after its last failed draft, [`rules_draft`] drafts from the classifier's urgent
//! reports and a word list. A person approves or dismisses every draft.

use std::sync::LazyLock;

use regex::Regex;
use siaga_contract::{DemoRole, Need};
use uuid::Uuid;

use crate::net;

/// Where a report of a case comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Found {
    /// The map put it at this place.
    Incident,
    /// One of the agent's searches found it.
    Search,
}

/// One report the agent has read. A draft cites it by its position in the case, from 1.
#[derive(Debug, Clone, PartialEq)]
pub struct Report {
    pub message_id: Uuid,
    /// The masked text: phone numbers never reach the model.
    pub text: String,
    /// Whether the queue calls it urgent.
    pub urgent: bool,
    pub found: Found,
}

/// What the agent knows at one step.
#[derive(Debug, Clone, PartialEq)]
pub struct Case {
    /// The place the map gave the incident.
    pub place: String,
    pub reports: Vec<Report>,
    pub searches_left: u32,
    /// The last draft and why it was sent back.
    pub sent_back: Option<(DraftAnswer, Vec<String>)>,
}

/// A report that backs a draft, with the words that do.
#[derive(Debug, Clone, PartialEq)]
pub struct Citation {
    pub report: usize,
    pub quote: String,
}

/// One assignment for one team, as the model or the rules draft it.
#[derive(Debug, Clone, PartialEq)]
pub struct DraftAnswer {
    pub team: DemoRole,
    pub summary: String,
    pub needs: Vec<Need>,
    /// People who need help, when a cited report gives the number.
    pub people: Option<u64>,
    pub place: String,
    pub evidence: Vec<Citation>,
}

/// One answer of the model.
#[derive(Debug, Clone, PartialEq)]
pub enum AgentStep {
    /// Look for more reports with these words.
    Search {
        why: String,
        words: Vec<String>,
    },
    Draft(DraftAnswer),
    /// Nothing in these reports asks for a team.
    Nothing {
        why: String,
    },
}

/// The fewest words a quote may have, unless the report itself is shorter.
const MIN_QUOTE_WORDS: usize = 3;

/// The words the rules quote from a report.
const PASSAGE_WORDS: usize = 12;

impl DraftAnswer {
    fn cites(&self, case: &Case) -> Vec<Report> {
        self.evidence
            .iter()
            .filter_map(|c| case.reports.get(c.report.checked_sub(1)?).cloned())
            .collect()
    }
}

/// Compares every claim of a draft with the reports it cites. `Err` lists what is wrong, in words
/// that both the model and the dispatcher can read.
pub fn check(case: &Case, draft: &DraftAnswer) -> Result<(), Vec<String>> {
    let mut wrong = Vec::new();
    if draft.evidence.is_empty() {
        wrong.push("The draft cites no report.".to_owned());
    }
    for (i, Citation { report: n, quote }) in draft.evidence.iter().enumerate() {
        let Some(report) = n.checked_sub(1).and_then(|k| case.reports.get(k)) else {
            wrong.push(format!("Report {n} does not exist."));
            continue;
        };
        if draft.evidence[..i].iter().any(|c| c.report == *n) {
            wrong.push(format!("Report {n} is cited twice."));
            continue;
        }
        let (quoted, whole) = (words(quote), words(&report.text));
        if quoted == whole {
            continue;
        }
        if quoted.split_whitespace().count() < MIN_QUOTE_WORDS {
            wrong.push(format!(
                "The quote “{quote}” is too short: copy at least {MIN_QUOTE_WORDS} words of report {n}."
            ));
        } else if !whole.contains(&quoted) {
            wrong.push(format!("The quote “{quote}” is not in report {n} word for word."));
        }
    }
    // The other claims are about the cited reports, so they wait until those are right.
    if !wrong.is_empty() {
        return Err(wrong);
    }

    let cited = draft.cites(case);
    let known = cited
        .iter()
        .fold(case.place.clone(), |all, r| all + "\n" + &r.text);
    let mut known_numbers = numbers(&known);
    known_numbers.push(cited.len().to_string());
    if draft.summary.trim().is_empty() {
        wrong.push("The summary is empty.".to_owned());
    }
    let mut claimed = numbers(&draft.summary);
    claimed.extend(draft.people.map(|p| p.to_string()));
    claimed.dedup();
    for n in claimed {
        if !known_numbers.contains(&n) {
            wrong.push(format!("The number {n} is in no cited report."));
        }
    }
    // Hashtags glue words together (#KeralaFloods), so names are looked up without the spaces.
    let glued = words(&known).replace(' ', "");
    for name in names(&draft.summary) {
        if !glued.contains(&name.to_lowercase()) {
            wrong.push(format!("“{name}” is in no cited report."));
        }
    }
    if !draft.needs.iter().any(|n| team_for(*n) == Some(draft.team)) {
        wrong.push(format!(
            "None of the needs is one the {} team handles.",
            team_name(draft.team)
        ));
    }
    if !cited.iter().any(|r| r.urgent) {
        wrong.push("No cited report is one the classifier marks urgent.".to_owned());
    }
    // A place may join several names, "Old Desom Road, Aluva": each has to be in a cited report.
    let mut parts: Vec<&str> = draft
        .place
        .split(',')
        .map(str::trim)
        .filter(|p| !words(p).trim().is_empty())
        .collect();
    if parts.is_empty() {
        parts.push(&draft.place);
    }
    for part in parts {
        let place = words(part);
        if place.trim().is_empty()
            || (place != words(&case.place) && !cited.iter().any(|r| words(&r.text).contains(&place)))
        {
            wrong.push(format!("The place “{part}” is in no cited report."));
        }
    }
    if wrong.is_empty() { Ok(()) } else { Err(wrong) }
}

/// A draft without a model: the urgent reports whose words ask for the same team, quoted around
/// those words. `None` when no urgent report asks for one, such as news of a death toll.
pub fn rules_draft(case: &Case) -> Option<DraftAnswer> {
    let asked = case
        .reports
        .iter()
        .enumerate()
        .filter(|(_, r)| r.urgent)
        .map(|(i, r)| (i + 1, r.text.as_str(), needs_in(&r.text)))
        .collect::<Vec<_>>();
    let of_team = |team: DemoRole| {
        asked
            .iter()
            .filter_map(move |(n, text, needs)| {
                let needs: Vec<_> = needs.iter().filter(|(n, _)| team_for(*n) == Some(team)).collect();
                let at = needs.iter().map(|(_, at)| *at).min()?;
                Some((*n, passage(text, at), needs))
            })
            .collect::<Vec<_>>()
    };
    let mut best: Option<(DemoRole, Vec<_>)> = None;
    for team in [DemoRole::Sar, DemoRole::Medical, DemoRole::Logistics] {
        let found = of_team(team);
        if found.len() > best.as_ref().map_or(0, |(_, b)| b.len()) {
            best = Some((team, found));
        }
    }
    let (team, found) = best?;
    let mut needs: Vec<Need> = Vec::new();
    for need in found
        .iter()
        .flat_map(|(_, _, needs)| needs.iter().map(|(n, _)| *n))
    {
        if !needs.contains(&need) {
            needs.push(need);
        }
    }
    let (reports, ask) = if found.len() == 1 {
        ("report", "asks")
    } else {
        ("reports", "ask")
    };
    Some(DraftAnswer {
        team,
        summary: format!(
            "{} urgent {reports} from {} {ask} for {}.",
            found.len(),
            case.place,
            needs
                .iter()
                .map(|n| need_name(*n))
                .collect::<Vec<_>>()
                .join(" and ")
        ),
        needs,
        people: None,
        place: case.place.clone(),
        evidence: found
            .into_iter()
            .map(|(report, quote, _)| Citation { report, quote })
            .collect(),
    })
}

/// The team that handles a need; none for `other`.
pub fn team_for(need: Need) -> Option<DemoRole> {
    match need {
        Need::Rescue | Need::Evacuation | Need::MissingPerson => Some(DemoRole::Sar),
        Need::Medical => Some(DemoRole::Medical),
        Need::Food | Need::Water | Need::Shelter | Need::Power | Need::Transport => Some(DemoRole::Logistics),
        Need::Other => None,
    }
}

pub fn team_name(team: DemoRole) -> &'static str {
    match team {
        DemoRole::Sar => "SAR",
        DemoRole::Medical => "medical",
        DemoRole::Logistics => "logistics",
    }
}

fn need_name(need: Need) -> &'static str {
    match need {
        Need::Rescue => "rescue",
        Need::Medical => "medical help",
        Need::Food => "food",
        Need::Water => "water",
        Need::Shelter => "shelter",
        Need::Evacuation => "evacuation",
        Need::Power => "power",
        Need::Transport => "transport",
        Need::MissingPerson => "a search for missing people",
        Need::Other => "other help",
    }
}

/// The words of `text` in lower case with one space around each, so `contains` finds whole words.
/// Case and punctuation do not count, and the dataset's HTML entities read as what they mean.
fn words(text: &str) -> String {
    let text = text
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .to_lowercase();
    let mut out = String::from(" ");
    for word in text
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
    {
        out.push_str(word);
        out.push(' ');
    }
    out
}

#[allow(clippy::expect_used)]
static NUMBER: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+|\pL+").expect("valid pattern"));

/// The numbers in `text`, in digits or in words. "One" is left out: it is mostly an article.
fn numbers(text: &str) -> Vec<String> {
    NUMBER
        .find_iter(text)
        .filter_map(|m| {
            let word = m.as_str().to_lowercase();
            let digits = match word.as_str() {
                "two" => "2",
                "three" => "3",
                "four" => "4",
                "five" => "5",
                "six" => "6",
                "seven" => "7",
                "eight" => "8",
                "nine" => "9",
                "ten" => "10",
                "eleven" => "11",
                "twelve" | "dozen" => "12",
                "fifteen" => "15",
                "twenty" => "20",
                "thirty" => "30",
                "forty" => "40",
                "fifty" => "50",
                "hundred" => "100",
                "thousand" => "1000",
                w if w.starts_with(|c: char| c.is_ascii_digit()) => w,
                _ => return None,
            };
            let digits = digits.replace(',', "");
            let trimmed = digits.trim_start_matches('0');
            Some(if trimmed.is_empty() { "0" } else { trimmed }.to_owned())
        })
        .collect()
}

/// The words a summary writes with a capital inside a sentence: its names, as far as plain code
/// can tell. Words of one or two letters are left out.
fn names(summary: &str) -> Vec<&str> {
    let mut starts = true;
    let mut found = Vec::new();
    for piece in summary.split_whitespace() {
        for word in piece
            .split(|c: char| !c.is_alphanumeric())
            .filter(|w| !w.is_empty())
        {
            let capital = word.starts_with(char::is_uppercase);
            if !starts && capital && word.chars().count() > 2 && word != "SAR" {
                found.push(word);
            }
            starts = false;
        }
        starts |= piece.ends_with(['.', '!', '?', ':', ';']);
    }
    found
}

#[allow(clippy::expect_used)]
static NEEDS: LazyLock<Vec<(Need, Regex)>> = LazyLock::new(|| {
    [
        (
            Need::Rescue,
            r"trapped|stuck|stranded|marooned|buried|rubble|drowning|rescue|boats?|airlift|roof(?:top)?s?",
        ),
        (Need::Evacuation, r"evacuat(?:e|ion)"),
        (Need::MissingPerson, r"missing"),
        (
            Need::Medical,
            r"ambulance|doctors?|medical|medicines?|injured|bleeding|unconscious|pregnant|insulin|dialysis|oxygen",
        ),
        (Need::Food, r"food|hungry|starving|meals?"),
        (
            Need::Water,
            r"(?:drinking|clean|bottled) water|water bottles?|(?:food|need|needs) (?:and |& |&amp; )?water",
        ),
        (Need::Shelter, r"shelter|homeless|tents?|blankets?"),
    ]
    .into_iter()
    .map(|(need, words)| (need, Regex::new(&format!(r"(?i)\b(?:{words})\b")).expect("valid pattern")))
    .collect()
});

/// Whether the words before a need deny it, as in "not a rescue call".
fn denied(before: &str) -> bool {
    let before = before.trim_end().to_lowercase();
    before.ends_with(" not") || before.ends_with(" not a")
}

/// The needs `text` names and where. A plain cry for help, with none of these words, is for rescue.
fn needs_in(text: &str) -> Vec<(Need, usize)> {
    let mut found: Vec<(Need, usize)> = NEEDS
        .iter()
        .filter_map(|(need, words)| {
            let mut at = words.find_iter(text).map(|m| m.start());
            Some((*need, at.find(|at| !denied(&text[..*at]))?))
        })
        .collect();
    if found.is_empty() {
        found.extend(net::find(text).map(|m| (Need::Rescue, m.start())));
    }
    found
}

/// The words of `text` around byte `at`, as written; the whole text when they are too few to quote.
fn passage(text: &str, at: usize) -> String {
    let before = text[..at].split_whitespace().count();
    let cut = text
        .split_whitespace()
        .skip(before.saturating_sub(PASSAGE_WORDS / 3))
        .take(PASSAGE_WORDS)
        .collect::<Vec<_>>()
        .join(" ");
    if words(&cut).split_whitespace().count() < MIN_QUOTE_WORDS {
        text.trim().to_owned()
    } else {
        cut
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn report(text: &str, urgent: bool) -> Report {
        Report {
            message_id: Uuid::now_v7(),
            text: text.to_owned(),
            urgent,
            found: Found::Incident,
        }
    }

    fn case() -> Case {
        Case {
            place: "Aluva".into(),
            reports: vec![
                report(
                    "A family needs URGENT help, Temple Rd, Kadungalloor. #KeralaFloods",
                    true,
                ),
                report(
                    "9ppl stuck in 1st floor @ Aluva, old Desom road &amp; no phone",
                    false,
                ),
                report("Superb! Volunteers bring 300 meals to Aluva", false),
            ],
            searches_left: 2,
            sent_back: None,
        }
    }

    fn cite(report: usize, quote: &str) -> Citation {
        Citation {
            report,
            quote: quote.into(),
        }
    }

    fn draft() -> DraftAnswer {
        DraftAnswer {
            team: DemoRole::Sar,
            summary: "Boat rescue for 9 people on a first floor in Aluva and a family in Kadungalloor."
                .into(),
            needs: vec![Need::Rescue],
            people: Some(9),
            place: "Kadungalloor".into(),
            evidence: vec![
                cite(1, "family needs urgent help"),
                cite(2, "9ppl stuck in 1st floor"),
            ],
        }
    }

    fn reasons(change: impl FnOnce(&mut DraftAnswer)) -> Vec<String> {
        let mut d = draft();
        change(&mut d);
        check(&case(), &d).err().unwrap_or_default()
    }

    #[test]
    fn a_draft_that_stands_in_its_reports_passes() {
        assert_eq!(check(&case(), &draft()), Ok(()));
    }

    #[test]
    fn a_quote_may_differ_only_in_case_and_punctuation() {
        assert!(
            reasons(|d| d.evidence[0].quote = "A FAMILY needs urgent help - Temple Rd!".into()).is_empty()
        );
        // The dataset writes an ampersand as an entity; a model copies what it means.
        assert!(reasons(|d| d.evidence[1].quote = "old Desom road & no phone".into()).is_empty());
        for wrong in [
            "a family needs help",                      // a word left out
            "family needs urgent help... Kadungalloor", // a jump
            "ily needs urgent help",                    // half a word
        ] {
            assert_eq!(
                reasons(|d| d.evidence[0].quote = wrong.into()),
                vec![format!("The quote “{wrong}” is not in report 1 word for word.")]
            );
        }
        assert_eq!(
            reasons(|d| d.evidence[0].quote = "urgent help".into()),
            vec!["The quote “urgent help” is too short: copy at least 3 words of report 1.".to_owned()]
        );
    }

    #[test]
    fn a_report_shorter_than_three_words_is_quoted_whole() {
        let mut c = case();
        c.reports[0].text = "SOS Aluva".into();
        let mut d = draft();
        d.summary = "9 people need a boat in Aluva.".into();
        d.place = "Aluva".into();
        d.evidence[0].quote = "sos aluva".into();
        assert_eq!(check(&c, &d), Ok(()));
    }

    #[test]
    fn every_other_claim_is_checked_too() {
        for (reasons, expected) in [
            (reasons(|d| d.evidence.clear()), "The draft cites no report."),
            (reasons(|d| d.evidence[1].report = 7), "Report 7 does not exist."),
            (
                reasons(|d| d.evidence[1] = cite(1, "help, Temple Rd, Kadungalloor")),
                "Report 1 is cited twice.",
            ),
            (reasons(|d| d.summary = " ".into()), "The summary is empty."),
            (
                reasons(|d| d.people = Some(40)),
                "The number 40 is in no cited report.",
            ),
            (
                reasons(|d| d.summary = "Rescue twelve people in Aluva.".into()),
                "The number 12 is in no cited report.",
            ),
            (
                reasons(|d| d.summary = "Rescue people in Chennai.".into()),
                "“Chennai” is in no cited report.",
            ),
            (
                reasons(|d| d.team = DemoRole::Medical),
                "None of the needs is one the medical team handles.",
            ),
            (
                reasons(|d| {
                    d.evidence.remove(0);
                    d.place = "Aluva".into();
                    d.summary = "Boat rescue for 9 people in Aluva.".into();
                }),
                "No cited report is one the classifier marks urgent.",
            ),
            (
                reasons(|d| d.place = "Munnar".into()),
                "The place “Munnar” is in no cited report.",
            ),
        ] {
            assert_eq!(reasons, vec![expected.to_owned()]);
        }
    }

    #[test]
    fn the_number_of_cited_reports_and_numbers_in_words_are_known() {
        let mut c = case();
        c.reports[1].text = "Two elderly couples and 1,500 others stuck in Aluva".into();
        let mut d = draft();
        d.people = Some(1500);
        d.summary = "2 reports from Aluva: 2 couples and 1500 others are stuck.".into();
        d.evidence[1].quote = "1,500 others stuck in Aluva".into();
        assert_eq!(check(&c, &d), Ok(()));
    }

    #[test]
    fn the_place_of_the_incident_needs_no_report() {
        let mut c = case();
        c.place = "Ernakulam".into();
        let mut d = draft();
        d.place = "ernakulam".into();
        d.summary = "9 people are stuck near Ernakulam.".into();
        assert_eq!(check(&c, &d), Ok(()));
    }

    #[test]
    fn a_place_may_join_what_the_cited_reports_name() {
        let mut d = draft();
        d.place = "Old Desom Road, Kadungalloor, Aluva".into();
        assert_eq!(check(&case(), &d), Ok(()));
        d.place = "Old Desom Road, Munnar".into();
        assert_eq!(
            check(&case(), &d),
            Err(vec!["The place “Munnar” is in no cited report.".to_owned()])
        );
        d.place = " , ".into();
        assert_eq!(
            check(&case(), &d),
            Err(vec!["The place “ , ” is in no cited report.".to_owned()])
        );
    }

    #[test]
    fn the_rules_draft_passes_the_same_check() {
        for text in [
            "Family trapped on the roof, send a boat",
            "stuck",
            "Pregnant woman needs an ambulance, 2 kids with her",
            "ആലുവ rescue needed 🆘 9 people",
            "Need food and water for 91 year old grandmother &amp; her nurse in Aluva whom should we call please tell us",
        ] {
            let mut c = case();
            c.reports[0].text = text.into();
            let d = rules_draft(&c).expect(text);
            assert_eq!(check(&c, &d), Ok(()), "{text}: {d:?}");
            assert_eq!(d.people, None, "rules never guess a head count");
        }
    }

    #[test]
    fn the_rules_send_the_team_most_urgent_reports_ask_for() {
        let team = |texts: &[&str]| {
            let mut c = case();
            c.reports = texts.iter().map(|t| report(t, true)).collect();
            rules_draft(&c).map(|d| (d.team, d.evidence.len()))
        };
        assert_eq!(
            team(&[
                "People trapped in the flood",
                "No food since Monday, please send food"
            ]),
            Some((DemoRole::Sar, 1))
        );
        assert_eq!(
            team(&[
                "We need food",
                "Drinking water needed at the camp",
                "Trapped on a roof"
            ]),
            Some((DemoRole::Logistics, 2))
        );
        assert_eq!(
            team(&["Old man bleeding, needs a doctor"]),
            Some((DemoRole::Medical, 1))
        );
        // It says itself what it does not ask for.
        assert_eq!(
            team(&["Guys this not a rescue call, need help with supplies (food & water)"]),
            Some((DemoRole::Logistics, 1))
        );
        assert_eq!(
            team(&["No food here, please help"]),
            Some((DemoRole::Logistics, 1))
        );
        // News of deaths asks for no team.
        assert_eq!(
            team(&["Death toll rises to 324", "Quake kills at least 41"]),
            None
        );
    }

    #[test]
    fn the_rules_read_only_what_the_classifier_marks_urgent() {
        let mut c = case();
        c.reports[0].text = "Death toll rises to 324 in Aluva".into();
        assert_eq!(
            rules_draft(&c),
            None,
            "the stuck people are in a report below 0.5"
        );
    }
}
