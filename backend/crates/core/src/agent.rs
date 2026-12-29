//! The incident agent: what it reads, what it may answer, and the checks that decide.
//!
//! A language model reads the reports of one place and answers one step at a time: search the run
//! for more reports, draft one assignment for one team, or say that there is nothing to assign.
//! Nothing it writes about the reports is taken on trust. [`check`] compares a draft with the
//! reports it cites, in plain code, and a draft that fails goes back with the reasons. Without a
//! model, or after its last failed draft, [`rules_draft`] drafts from the classifier's urgent
//! reports and a word list. A draft that passes goes to a second agent, the reviewer, which looks for
//! what code cannot see ([`Objection`]). A person approves or dismisses every draft.

use std::sync::LazyLock;

use regex::Regex;
use siaga_contract::{DemoRole, Need};
use uuid::Uuid;

use crate::net;
use crate::stats::cs_lower;

/// Up to this share of the agents' drafts may need a correction. With one in four, three
/// corrections in a row are enough to prove more.
const MAX_CORRECTED: f64 = 0.25;

/// How often agents within that limit may lose their duty by mistake, over a whole run.
const CORRECTED_DELTA: f64 = 0.05;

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

/// What [`check`] cannot see in a draft, in the order the reviewer looks for it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Objection {
    /// Its reports ask for no help any more.
    Over,
    /// It brings or does something no cited report asks for.
    NotAsked,
    /// No team can do it on one trip.
    TwoJobs,
    WrongTeam,
    /// It brings supplies while a report it does not cite asks to save people.
    LeftOut,
}

impl Objection {
    pub const ALL: [Self; 5] = [
        Self::Over,
        Self::NotAsked,
        Self::TwoJobs,
        Self::WrongTeam,
        Self::LeftOut,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Self::Over => "over",
            Self::NotAsked => "not_asked",
            Self::TwoJobs => "two_jobs",
            Self::WrongTeam => "wrong_team",
            Self::LeftOut => "left_out",
        }
    }
}

/// What the reviewer says to a draft that has passed [`check`].
#[derive(Debug, Clone, PartialEq)]
pub struct Review {
    /// `None`: the team can go.
    pub objection: Option<Objection>,
    /// One sentence: what the writer should change, or why the team can go.
    pub why: String,
}

/// The fewest words a quote may have, unless the report itself is shorter.
const MIN_QUOTE_WORDS: usize = 3;

/// The longest summary, in characters: some room above the 45 words the model is asked for.
const MAX_SUMMARY: usize = 400;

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

/// Compares every quote, number, name and the place of a draft with the reports it cites, and its
/// team with its needs. `Err` lists what is wrong, in words that both the model and the dispatcher
/// can read.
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
    let known_numbers: Vec<String> = numbers(&known).into_iter().map(|(n, _)| n).collect();
    match draft.summary.trim().chars().count() {
        0 => wrong.push("The summary is empty.".to_owned()),
        1..=MAX_SUMMARY => {}
        _ => wrong.push("The summary is too long: say it in at most 45 words.".to_owned()),
    }
    let mut claimed: Vec<String> = stated(&draft.summary)
        // "2 urgent reports" counts what the draft cites.
        .filter(|(n, end)| *n != cited.len().to_string() || !counts_reports(&draft.summary[*end..]))
        .map(|(n, _)| n)
        .collect();
    claimed.extend(draft.people.map(|p| p.to_string()));
    let mut looked_up = Vec::new();
    for n in claimed {
        if !known_numbers.contains(&n) && !looked_up.contains(&n) {
            wrong.push(format!("The number {n} is in no cited report."));
        }
        looked_up.push(n);
    }
    for name in names(&draft.summary) {
        if !holds(&known, name) {
            wrong.push(format!("“{name}” is in no cited report."));
        }
    }
    if !draft.needs.iter().any(|n| team_for(*n) == draft.team) {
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
        let known = spelled(part) == spelled(&case.place) || cited.iter().any(|r| holds(&r.text, part));
        if words(part).trim().is_empty() || !known {
            wrong.push(format!("The place “{part}” is in no cited report."));
        }
    }
    if wrong.is_empty() { Ok(()) } else { Err(wrong) }
}

/// Whether the agents' record proves that more of their drafts need a correction than may. The bound
/// holds at any time, so the record may be read after every answer of a person.
pub fn too_many_corrections(corrected: u64, decided: u64) -> bool {
    cs_lower(corrected, decided, CORRECTED_DELTA) > MAX_CORRECTED
}

/// A draft without a model: the incident's urgent reports whose words ask for the same team, quoted
/// around those words. Its summary also says what urgent reports ask of another team. `None` when none
/// of them asks for one, such as news of a death toll. What a search found may come from anywhere, so
/// only a model may draw on it.
pub fn rules_draft(case: &Case) -> Option<DraftAnswer> {
    let asked = case
        .reports
        .iter()
        .enumerate()
        .filter(|(_, r)| r.urgent && r.found == Found::Incident)
        .map(|(i, r)| (i + 1, r.text.as_str(), needs_in(&r.text)))
        .collect::<Vec<_>>();
    let of_team = |team: DemoRole| {
        asked
            .iter()
            .filter_map(move |(n, text, needs)| {
                let needs: Vec<_> = needs.iter().filter(|(n, _)| team_for(*n) == team).collect();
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
    let needs = distinct(
        found
            .iter()
            .flat_map(|(_, _, needs)| needs.iter().map(|(n, _)| *n)),
    );
    let (reports, ask) = if found.len() == 1 {
        ("report", "asks")
    } else {
        ("reports", "ask")
    };
    let mut summary = format!(
        "{} urgent {reports} from {} {ask} for {}",
        found.len(),
        case.place,
        need_names(&needs)
    );
    // An approval gives every cited report to this team: what they ask of another one would be lost
    // without a word. In small letters, because the console takes a word with a capital for a place.
    for cited in [true, false] {
        let more: Vec<Vec<Need>> = asked
            .iter()
            .filter(|(n, _, _)| found.iter().any(|(k, _, _)| k == n) == cited)
            .map(|(_, _, needs)| {
                let needs = needs.iter().map(|(n, _)| *n);
                needs.filter(|n| team_for(*n) != team).collect()
            })
            .filter(|needs: &Vec<Need>| !needs.is_empty())
            .collect();
        let who = match (cited, more.len()) {
            (_, 0) => continue,
            (true, 1) if found.len() == 1 => "it also asks",
            (true, 1) => "one of them also asks",
            (true, n) if n == found.len() => "they also ask",
            (true, _) => "some of them also ask",
            (false, 1) => "another one asks",
            (false, _) => "others ask",
        };
        let needs = distinct(more.into_iter().flatten());
        summary += &format!("; {who} for {}", need_names(&needs));
    }
    summary.push('.');
    Some(DraftAnswer {
        team,
        summary,
        needs,
        people: None,
        place: case.place.clone(),
        evidence: found
            .into_iter()
            .map(|(report, quote, _)| Citation { report, quote })
            .collect(),
    })
}

/// The team that handles a need. `other` is mostly goods, such as clothes and sanitary pads.
pub fn team_for(need: Need) -> DemoRole {
    match need {
        Need::Rescue | Need::Evacuation | Need::MissingPerson => DemoRole::Sar,
        Need::Medical => DemoRole::Medical,
        Need::Food | Need::Water | Need::Shelter | Need::Power | Need::Transport | Need::Other => {
            DemoRole::Logistics
        }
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

fn need_names(needs: &[Need]) -> String {
    let names: Vec<_> = needs.iter().map(|n| need_name(*n)).collect();
    names.join(" and ")
}

/// Each need once, in the order they come up.
fn distinct(needs: impl Iterator<Item = Need>) -> Vec<Need> {
    let mut once = Vec::new();
    for need in needs {
        if !once.contains(&need) {
            once.push(need);
        }
    }
    once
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

/// [`words`] as names compare: without accents, and with a road or a street spelled out.
fn spelled(text: &str) -> String {
    words(text)
        .chars()
        .map(|c| match c {
            'á' | 'à' | 'â' | 'ä' | 'ã' | 'å' | 'ā' => 'a',
            'é' | 'è' | 'ê' | 'ë' | 'ē' => 'e',
            'í' | 'ì' | 'î' | 'ï' | 'ī' => 'i',
            'ó' | 'ò' | 'ô' | 'ö' | 'õ' | 'ō' => 'o',
            'ú' | 'ù' | 'û' | 'ü' | 'ū' => 'u',
            'ñ' => 'n',
            'ç' => 'c',
            c => c,
        })
        .collect::<String>()
        .replace(" rd ", " road ")
        .replace(" st ", " street ")
}

/// Words written as one: a tag, or a capital inside a word.
#[allow(clippy::expect_used)]
static GLUED: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"[#@]\w+|\w*\p{Ll}\p{Lu}\w*").expect("valid pattern"));

/// Whether `text` names this: in words of its own, or inside words written as one, as #KeralaFloods
/// and StJohn are.
fn holds(text: &str, name: &str) -> bool {
    let name = spelled(name);
    let glued = name.replace(' ', "");
    spelled(text).contains(&name)
        || GLUED
            .find_iter(text)
            .any(|tag| spelled(tag.as_str()).replace(' ', "").contains(&glued))
}

// India writes a lakh as 1,00,000, and a post in a hurry glues words together: "can getFifty people".
#[allow(clippy::expect_used)]
static NUMBER: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"[0-9]{1,3}(?:,[0-9]{3})+|[0-9]{1,2}(?:,[0-9]{2})+,[0-9]{3}|[0-9]+|\p{Lu}*\p{Ll}+|\pL+")
        .expect("valid pattern")
});

const UNITS: [&str; 19] = [
    "one",
    "two",
    "three",
    "four",
    "five",
    "six",
    "seven",
    "eight",
    "nine",
    "ten",
    "eleven",
    "twelve",
    "thirteen",
    "fourteen",
    "fifteen",
    "sixteen",
    "seventeen",
    "eighteen",
    "nineteen",
];
const TENS: [&str; 8] = [
    "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety",
];
const TIMES: [(&str, u64); 7] = [
    ("dozen", 12),
    ("hundred", 100),
    ("thousand", 1_000),
    ("lakh", 100_000),
    ("lac", 100_000),
    ("million", 1_000_000),
    ("crore", 10_000_000),
];

fn below_hundred(word: &str) -> Option<u64> {
    let nth = |words: &[&str]| words.iter().position(|w| *w == word).map(|i| i as u64);
    nth(&UNITS)
        .map(|i| i + 1)
        .or_else(|| nth(&TENS).map(|i| 10 * i + 20))
}

fn times(word: &str) -> Option<u64> {
    TIMES.iter().find(|(w, _)| *w == word).map(|(_, n)| *n)
}

/// A number while its words come in: what is complete of it ("two thousand") and what may still grow
/// ("three hundred and five"). `written` keeps digits as they are, and a word too vague for a value.
struct Number {
    whole: u64,
    part: u64,
    written: Option<String>,
    end: usize,
}

impl Number {
    fn begin(word: &str, end: usize) -> Option<Self> {
        let (whole, part, written) = if word.starts_with(|c: char| c.is_ascii_digit()) {
            let digits = word.replace(',', "");
            let digits = match digits.trim_start_matches('0') {
                "" => "0",
                digits => digits,
            };
            (0, digits.parse().unwrap_or(u64::MAX), Some(digits.to_owned()))
        } else if let Some(n) = below_hundred(word) {
            (0, n, None)
        } else if let Some(n) = times(word) {
            if n < 1_000 { (0, n, None) } else { (n, 0, None) }
        } else if word == "tens" || word.strip_suffix('s').and_then(times).is_some() {
            (0, 0, Some(word.to_owned()))
        } else {
            return None;
        };
        Some(Self {
            whole,
            part,
            written,
            end,
        })
    }

    /// Reads one more word into this number, as in "twenty-five", "2 lakh" and "50k". `false` when
    /// the word does not belong to it.
    fn goes_on(&mut self, gap: &str, word: &str) -> bool {
        let next_to_it = matches!(gap.trim(), "" | "-");
        if let Some(n) = below_hundred(word) {
            let so_far = self.whole.saturating_add(self.part);
            let hundreds = so_far > 0 && self.part.is_multiple_of(100) && self.written.is_none();
            let tens = self.part.is_multiple_of(10) && self.part % 100 >= 20 && self.written.is_none();
            let joins = (hundreds && (next_to_it || gap.trim().eq_ignore_ascii_case("and")))
                || (tens && next_to_it && n < 10);
            if joins {
                self.part += n;
            }
            return joins;
        }
        let by = match word {
            "k" if gap.trim().is_empty() && self.written.is_some() => 1_000,
            word => match times(word.strip_suffix('s').unwrap_or(word)) {
                Some(by) => by,
                None => return false,
            },
        };
        if !next_to_it || self.part == 0 || (by < 1_000 && self.part >= 100) {
            return false;
        }
        if by < 1_000 {
            self.part *= by;
        } else {
            self.whole = self.whole.saturating_add(self.part.saturating_mul(by));
            self.part = 0;
        }
        self.written = None;
        true
    }
}

/// The numbers in `text` and where each one ends. Digits and words count as what they mean: "five
/// hundred", "two dozen", "50k" and "1,00,000". A vague "hundreds" stands for itself.
fn numbers(text: &str) -> Vec<(String, usize)> {
    let mut found: Vec<Number> = Vec::new();
    for m in NUMBER.find_iter(text) {
        let word = m.as_str().to_lowercase();
        if let Some(last) = found.last_mut()
            && last.goes_on(&text[last.end..m.start()], &word)
        {
            last.end = m.end();
            continue;
        }
        found.extend(Number::begin(&word, m.end()));
    }
    found
        .into_iter()
        .map(|n| {
            let value = n.whole.saturating_add(n.part);
            (n.written.unwrap_or_else(|| value.to_string()), n.end)
        })
        .collect()
}

/// The numbers a summary states, without "one": that is mostly an article.
fn stated(summary: &str) -> impl Iterator<Item = (String, usize)> {
    numbers(summary)
        .into_iter()
        .filter(|(n, end)| n != "1" || !summary[..*end].to_lowercase().ends_with("one"))
}

/// Whether every number a summary states is one that `text` gives, however either writes it.
pub fn numbers_from(text: &str, summary: &str) -> bool {
    let known = numbers(text);
    stated(summary).all(|(n, _)| known.iter().any(|(k, _)| *k == n))
}

/// Whether the words after a number say that it counts reports: "2 urgent reports".
fn counts_reports(after: &str) -> bool {
    matches!(
        words(after).split_whitespace().find(|w| *w != "urgent"),
        Some("report" | "reports")
    )
}

/// Words a summary may write with a capital although they are no names.
const NO_NAMES: [&str; 4] = ["sar", "medical", "logistics", "team"];

/// Abbreviations whose full stop ends no sentence.
const SHORT: [&str; 6] = ["st.", "rd.", "dr.", "mr.", "mrs.", "ms."];

/// The words a summary writes with a capital inside a sentence: its names, as far as plain code
/// can tell. Words of one or two letters are left out.
///
/// shortcut: the first word of a sentence has a capital anyway and is not looked up; look it up in
/// the gazetteer once a draft starts with a place that is in no report.
fn names(summary: &str) -> Vec<&str> {
    let mut starts = true;
    let mut found = Vec::new();
    for piece in summary.split_whitespace() {
        for word in piece
            .split(|c: char| !c.is_alphanumeric())
            .filter(|w| !w.is_empty())
        {
            let capital = word.starts_with(char::is_uppercase);
            let short = word.chars().count() <= 2;
            if !starts && capital && !short && !NO_NAMES.contains(&word.to_lowercase().as_str()) {
                found.push(word);
            }
            starts = false;
        }
        starts |= piece.ends_with(['.', '!', '?']) && !SHORT.contains(&piece.to_lowercase().as_str());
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
        // Water alone is mostly the flood; next to food it is something to drink.
        // shortcut: "Send food. Water is rising" reads as a need for water too; look at the words after
        // it once a post is written like that, as none in the replays is.
        (
            Need::Water,
            concat!(
                r"(?:drinking|clean|bottled) water|water bottles?|needs? water",
                r"|food(?:\W+(?:and|or|no|n|amp))*\W+water|water(?:\W+(?:and|or|no|n|amp))*\W+food",
            ),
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

    /// The fewest corrections among `decided` drafts that take the agents off duty.
    fn fewest(decided: u64) -> Option<u64> {
        (0..=decided).find(|&k| too_many_corrections(k, decided))
    }

    #[test]
    fn a_record_with_too_many_corrections_ends_the_duty_of_the_agents() {
        // `frontend/src/shared/lib/agents-record.ts` holds the same numbers.
        let table: Vec<Option<u64>> = (1..=20).map(fewest).collect();
        let from_three = [3, 4, 5, 5, 6, 6, 7, 7, 8, 8, 8, 9, 9, 10, 10, 11, 11, 11];
        assert_eq!(table[..2], [None, None]);
        assert_eq!(table[2..], from_three.map(Some));
    }

    /// The share of runs whose agents are off duty after `length` answers, when each draft needs a
    /// correction with probability `p`: exact, one answer after the other.
    fn off_duty(p: f64, length: u64) -> f64 {
        let mut on = vec![1.0];
        let mut off = 0.0;
        for decided in 1..=length {
            let mut next = vec![0.0; decided as usize + 1];
            for (k, share) in on.iter().enumerate() {
                next[k] += share * (1.0 - p);
                next[k + 1] += share * p;
            }
            for share in next
                .iter_mut()
                .skip(fewest(decided).map_or(usize::MAX, |k| k as usize))
            {
                off += std::mem::take(share);
            }
            on = next;
        }
        off
    }

    #[test]
    fn agents_within_the_limit_stay_and_worse_ones_leave_soon() {
        // At the limit itself, the hardest case, with a look at the record after every answer.
        let by_mistake = off_duty(0.25, 200);
        assert!((0.030..0.036).contains(&by_mistake), "{by_mistake}");
        // Agents that are wrong half the time leave after a median of 20 answers.
        assert!(off_duty(0.5, 19) < 0.5 && off_duty(0.5, 20) >= 0.5);
        assert_eq!(off_duty(1.0, 3), 1.0);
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
                reasons(|d| d.summary = "Send a boat to the family in Aluva. ".repeat(12)),
                "The summary is too long: say it in at most 45 words.",
            ),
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
    fn supplies_without_a_name_of_their_own_are_for_logistics() {
        let refused = |team| {
            reasons(|d| {
                d.needs = vec![Need::Other];
                d.team = team;
            })
        };
        assert_eq!(refused(DemoRole::Logistics), Vec::<String>::new());
        assert_eq!(
            refused(DemoRole::Sar),
            vec!["None of the needs is one the SAR team handles.".to_owned()]
        );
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

    /// What the check says about a boat for Aluva that rests on urgent reports with these texts.
    fn said(texts: &[&str], summary: &str, people: Option<u64>) -> Vec<String> {
        let case = Case {
            place: "Aluva".into(),
            reports: texts.iter().map(|t| report(t, true)).collect(),
            searches_left: 0,
            sent_back: None,
        };
        let draft = DraftAnswer {
            team: DemoRole::Sar,
            summary: summary.into(),
            needs: vec![Need::Rescue],
            people,
            place: "Aluva".into(),
            evidence: texts.iter().enumerate().map(|(i, t)| cite(i + 1, t)).collect(),
        };
        check(&case, &draft).err().unwrap_or_default()
    }

    #[test]
    fn a_number_counts_whatever_way_it_is_written() {
        for (text, summary) in [
            ("Five hundred people stuck", "Rescue 500 people."),
            ("500 people stuck", "Rescue five hundred people."),
            ("Twenty five people stuck", "Rescue 25 people."),
            ("25 people stuck", "Rescue twenty-five people."),
            ("50k people stuck", "Rescue 50,000 people."),
            ("50 k people stuck", "Rescue 50,000 people."),
            ("Send all you can getFifty people stuck", "Rescue 50 people."),
            ("1,00,000 people stuck", "Rescue 100000 people."),
            ("2 lakh people stuck", "Rescue 200,000 people."),
            ("Two hundred and fifty people stuck", "Rescue 250 people."),
            ("Two thousand three hundred and five stuck", "Rescue 2305 people."),
            ("Two dozen kids stuck", "Rescue 24 kids."),
            ("A hundred people stuck", "Rescue one hundred people."),
            ("Hundreds of people stuck", "Rescue hundreds of people."),
            ("Two three families stuck", "Rescue 2 or 3 families."),
            ("Old man stuck on floor 3", "Rescue one man from floor three."),
            ("One old man stuck", "Rescue 1 man."),
        ] {
            assert_eq!(
                said(&[text], summary, None),
                Vec::<String>::new(),
                "{text}: {summary}"
            );
        }
        for (text, summary, number) in [
            ("People stuck in Aluva", "Rescue sixty people.", "60"),
            ("People stuck in Aluva", "Rescue thirteen people.", "13"),
            ("People stuck in Aluva", "Rescue dozens of people.", "dozens"),
            ("People stuck in Aluva", "Rescue hundreds of people.", "hundreds"),
            ("People stuck in Aluva", "Rescue a million people.", "1000000"),
            ("Five hundred people stuck", "Rescue 100 people.", "100"),
            ("Five hundred people stuck", "Rescue 5 people.", "5"),
            ("50k people stuck", "Rescue 50 people.", "50"),
            ("50 k people stuck", "Rescue 50 people.", "50"),
            ("Twenty people, five boats", "Rescue 25 people.", "25"),
        ] {
            let expected = vec![format!("The number {number} is in no cited report.")];
            assert_eq!(said(&[text], summary, None), expected, "{text}: {summary}");
        }
    }

    #[test]
    fn a_summary_takes_its_numbers_from_the_text() {
        let text = "50 k food packets required at the stadium, for five days";
        assert!(numbers_from(text, "50,000 food packets for 5 days."));
        assert!(numbers_from(
            text,
            "Food packets at the stadium, one of many requests."
        ));
        assert!(!numbers_from(text, "50 food packets required at the stadium."));
        assert!(!numbers_from(text, "50,000 food packets for 2 days."));
    }

    #[test]
    fn how_many_reports_a_draft_cites_is_no_number_of_people() {
        let texts = ["A family is stuck in Aluva", "Send a boat to Aluva, please"];
        for summary in [
            "2 reports from Aluva ask for a boat.",
            "Two urgent reports from Aluva ask for a boat.",
        ] {
            assert_eq!(said(&texts, summary, None), Vec::<String>::new());
        }
        let refused = vec!["The number 2 is in no cited report.".to_owned()];
        assert_eq!(said(&texts, "Rescue 2 people in Aluva.", None), refused);
        assert_eq!(said(&texts, "Rescue people in Aluva.", Some(2)), refused);
        assert_eq!(said(&texts, "Rescue 2 people in Aluva.", Some(2)), refused);
    }

    #[test]
    fn a_name_stands_in_a_report_as_a_word_or_inside_a_tag() {
        for (text, summary) in [
            ("We are stuck #KeralaFloods", "Rescue people in Kerala."),
            ("@CMOKerala we are stuck", "Rescue people in Kerala."),
            ("Stuck in Penuelas", "Rescue people in Peñuelas."),
            ("Stuck at Temple Rd", "Rescue people at Temple Road."),
            ("Stuck near St. Xavier", "Rescue people near St. Xavier."),
            ("Stuck in StJohn school", "Rescue people at the St John school."),
            (
                "We are stuck in Aluva",
                "Send the SAR Team, then the Medical team.",
            ),
        ] {
            assert_eq!(
                said(&[text], summary, None),
                Vec::<String>::new(),
                "{text}: {summary}"
            );
        }
        for (text, summary, name) in [
            ("Family stuck in Chengannur", "Rescue Ann and her family.", "Ann"),
            (
                "Stuck, a message from emergency",
                "Rescue people in Rome.",
                "Rome",
            ),
            ("Please go and help, we are stuck", "Rescue people in Goa.", "Goa"),
            (
                "A family is stuck here",
                "Boat needed: Chennai family on a roof.",
                "Chennai",
            ),
            ("A family is stuck here", "Boat needed near St. Xavier.", "Xavier"),
        ] {
            let expected = vec![format!("“{name}” is in no cited report.")];
            assert_eq!(said(&[text], summary, None), expected, "{text}: {summary}");
        }
    }

    #[test]
    fn a_place_may_stand_inside_a_tag() {
        let mut d = draft();
        d.place = "Kadungalloor, Kerala".into();
        assert_eq!(check(&case(), &d), Ok(()), "#KeralaFloods names Kerala");
    }

    #[test]
    fn the_rules_leave_out_what_a_search_found_elsewhere() {
        let mut c = case();
        c.reports = [
            "Family trapped in Aluva",
            "Stuck on a roof in Chengannur",
            "Rescue needed in Pandalam",
        ]
        .map(|t| report(t, true))
        .to_vec();
        for found in &mut c.reports[1..] {
            found.found = Found::Search;
        }
        let d = rules_draft(&c).expect("one urgent report from Aluva");
        assert_eq!(d.summary, "1 urgent report from Aluva asks for rescue.");
        assert_eq!(d.evidence.iter().map(|c| c.report).collect::<Vec<_>>(), [1]);
        c.reports.remove(0);
        assert_eq!(rules_draft(&c), None);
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
    fn the_rules_say_when_a_report_asks_another_team_too() {
        let mut c = case();
        c.place = "Pathanāmthitta".into();
        // Two posts of the Kerala floods of 2018.
        c.reports = [
            "Food needed in college of Engineering Aranmula Situation is urgent. Consists mostly of girls. They are fainting for the lack of food. Need 1500 foodpackets in Ranni ,pathanamthitta",
            "#KeralaSOS almost 20-30 people stuck with no contact for last 3 days. Thottapuzha cherry, maramon near Marthoma church Sunday school. Need Food n Water n rescue#KeralaSOS",
        ]
        .map(|t| report(t, true))
        .to_vec();
        let d = rules_draft(&c).expect("both ask for food");
        assert_eq!(
            d.summary,
            "2 urgent reports from Pathanāmthitta ask for food and water; one of them also asks for rescue."
        );
        assert_eq!(
            (d.team, &d.needs),
            (DemoRole::Logistics, &vec![Need::Food, Need::Water])
        );
        assert_eq!(check(&c, &d), Ok(()));
    }

    #[test]
    fn the_rules_name_what_is_left_for_another_team_in_every_case() {
        for (texts, summary) in [
            (
                &["Trapped on a roof without food"][..],
                "1 urgent report from Aluva asks for rescue; it also asks for food.",
            ),
            (
                &["Trapped, no food", "Stuck, need drinking water"],
                "2 urgent reports from Aluva ask for rescue; they also ask for food and water.",
            ),
            (
                &[
                    "Send food",
                    "No meals here",
                    "Food for the injured",
                    "Hungry, no doctor",
                ],
                "4 urgent reports from Aluva ask for food; some of them also ask for medical help.",
            ),
            (
                &["Trapped on a roof", "Send food"],
                "1 urgent report from Aluva asks for rescue; another one asks for food.",
            ),
            (
                &[
                    "Send food",
                    "No meals here",
                    "Hungry kids",
                    "Trapped",
                    "Old man bleeding",
                ],
                "3 urgent reports from Aluva ask for food; others ask for rescue and medical help.",
            ),
            (
                &[
                    "Send food",
                    "No meals here",
                    "Stuck without food",
                    "Old man bleeding",
                ],
                "3 urgent reports from Aluva ask for food; one of them also asks for rescue; another one asks for medical help.",
            ),
        ] {
            let mut c = case();
            c.reports = texts.iter().map(|t| report(t, true)).collect();
            let d = rules_draft(&c).expect(summary);
            assert_eq!(d.summary, summary);
            assert_eq!(check(&c, &d), Ok(()), "{summary}");
        }
    }

    #[test]
    fn the_rules_find_water_next_to_food_however_a_post_writes_it() {
        let needs = |text: &str| {
            let mut c = case();
            c.reports = vec![report(text, true)];
            let d = rules_draft(&c).expect(text);
            assert_eq!(check(&c, &d), Ok(()), "{text}");
            d.needs
        };
        for text in [
            "No food or water has reached them yet",
            "They need food-water urgently",
            "Food/water are running low",
            "Three days without food, #water, and medicine",
            "There is no food, no water, and no power",
            "They have no food. No water. No electricity",
            "Still without water, food and power",
            "In need of water&amp;food",
        ] {
            assert_eq!(needs(text), [Need::Food, Need::Water], "{text}");
        }
        // The water of a flood is no need.
        for text in [
            "The water is rising and our food is over",
            "Food for people in deep water",
        ] {
            assert_eq!(needs(text), [Need::Food], "{text}");
        }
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
