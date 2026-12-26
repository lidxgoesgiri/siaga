//! `siaga-cli review-drafts`: what the agent that reviews drafts makes of drafts whose flaw is known.
//!
//! `review_cases.json` holds drafts over the reports of a recorded run, written by hand before the
//! first answer. With some of them the team can go; the others have a flaw that the check in code does
//! not see. The reviewer gets each one once, with the question the server asks.

use std::collections::HashMap;

use chrono::Utc;
use serde::{Deserialize, Serialize};
use siaga_contract::{CommitSha, DemoRole, Need, Timestamp};
use siaga_core::agent::{Case, Citation, DraftAnswer, Found, Objection, Report, check};
use siaga_core::{AgentReply, AgentTurn, Extractor};
use uuid::Uuid;

use crate::CliError;

/// The file of the cases.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Cases {
    places: HashMap<String, Place>,
    drafts: Vec<Drafted>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Place {
    place: String,
    reports: Vec<Text>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Text {
    urgent: bool,
    text: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Drafted {
    id: String,
    /// Its key in `places`.
    reports: String,
    /// The objections that fit, the planted one first. Empty when the team can go.
    flaws: Vec<String>,
    team: DemoRole,
    needs: Vec<Need>,
    people: Option<u64>,
    place: String,
    summary: String,
    evidence: Vec<Quoted>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Quoted {
    report: usize,
    quote: String,
}

/// What the reviewer said about one draft.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Answer {
    pub draft: String,
    pub objection: Option<String>,
    pub why: String,
    pub latency_ms: Option<f64>,
}

/// The drafts with one planted flaw: how many the reviewer objects to, and for how many it names a
/// flaw that the draft has.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Flaw {
    pub flaw: String,
    pub drafts: usize,
    pub objected: usize,
    pub named: usize,
}

/// The result file, `eval/results/review.json`. The counts follow from the answers.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Reviews {
    pub commit: CommitSha,
    pub generated_at: Timestamp,
    pub fixture: bool,
    pub model: String,
    /// Drafts the team can go with, and how many of them the reviewer lets pass.
    pub right: usize,
    pub agreed: usize,
    pub flaws: Vec<Flaw>,
    pub answers: Vec<Answer>,
}

impl Reviews {
    pub fn new(commit: CommitSha) -> Self {
        Self {
            commit,
            generated_at: Utc::now(),
            fixture: false,
            model: String::new(),
            right: 0,
            agreed: 0,
            flaws: Vec::new(),
            answers: Vec::new(),
        }
    }

    /// Counts the answers there are so far.
    fn count(&mut self, cases: &Cases) {
        let answered: Vec<(&Drafted, &Answer)> = cases
            .drafts
            .iter()
            .filter_map(|d| Some((d, self.answers.iter().find(|a| a.draft == d.id)?)))
            .collect();
        let right = answered.iter().filter(|(d, _)| d.flaws.is_empty());
        let agreed = right.clone().filter(|(_, a)| a.objection.is_none()).count();
        let flaws = Objection::ALL.map(|flaw| {
            let planted = answered
                .iter()
                .filter(|(d, _)| d.flaws.first().is_some_and(|f| f == flaw.name()));
            let objections = planted
                .clone()
                .filter_map(|(d, a)| Some((d, a.objection.as_ref()?)));
            Flaw {
                flaw: flaw.name().into(),
                drafts: planted.count(),
                objected: objections.clone().count(),
                named: objections.filter(|(d, o)| d.flaws.contains(o)).count(),
            }
        });
        (self.right, self.agreed, self.flaws) = (right.count(), agreed, flaws.into());
    }
}

impl Cases {
    /// The draft as the reviewer gets it. It has to pass the check in code first, as on the server.
    fn question(&self, drafted: &Drafted) -> Result<(Case, DraftAnswer), CliError> {
        let wrong = |what: String| CliError::Usage(format!("{}: {what}", drafted.id));
        if let Some(flaw) = drafted
            .flaws
            .iter()
            .find(|f| Objection::ALL.iter().all(|o| o.name() != *f))
        {
            return Err(wrong(format!("no objection is called {flaw}")));
        }
        let place = self
            .places
            .get(&drafted.reports)
            .ok_or_else(|| wrong(format!("no reports from {}", drafted.reports)))?;
        let case = Case {
            place: place.place.clone(),
            reports: place
                .reports
                .iter()
                .map(|r| Report {
                    message_id: Uuid::nil(),
                    text: r.text.clone(),
                    urgent: r.urgent,
                    found: Found::Incident,
                })
                .collect(),
            searches_left: 0,
            sent_back: None,
        };
        let draft = DraftAnswer {
            team: drafted.team,
            summary: drafted.summary.clone(),
            needs: drafted.needs.clone(),
            people: drafted.people,
            place: drafted.place.clone(),
            evidence: drafted
                .evidence
                .iter()
                .map(|q| Citation {
                    report: q.report,
                    quote: q.quote.clone(),
                })
                .collect(),
        };
        check(&case, &draft).map_err(|reasons| wrong(reasons.join(" ")))?;
        Ok((case, draft))
    }
}

/// Asks the reviewer about every draft that has no answer in `reviews` yet, and hands `reviews` to
/// `save` after each answer: a second run goes on where the first one stopped and asks nothing twice.
pub async fn review(
    cases: &Cases,
    reviewer: &dyn Extractor,
    reviews: &mut Reviews,
    mut save: impl FnMut(&Reviews) -> Result<(), CliError>,
) -> Result<(), CliError> {
    let questions = cases
        .drafts
        .iter()
        .map(|d| Ok((&d.id, cases.question(d)?)))
        .collect::<Result<Vec<_>, CliError>>()?;
    for (id, (case, draft)) in questions {
        if reviews.answers.iter().any(|a| a.draft == *id) {
            continue;
        }
        let turn = AgentTurn {
            // One run for each: what a replay may ask does not limit this.
            run_id: Uuid::now_v7(),
            case,
            may_call: true,
        };
        let AgentReply::Step {
            step, model, usage, ..
        } = reviewer.review(&turn, &draft).await
        else {
            return Err(CliError::Usage(format!(
                "no answer about {id}; run it again to go on"
            )));
        };
        if !reviews.answers.is_empty() && reviews.model != model {
            return Err(CliError::Usage(format!("{model} answered about {id}")));
        }
        reviews.model = model;
        reviews.answers.push(Answer {
            draft: id.clone(),
            objection: step.objection.map(|o| o.name().into()),
            why: step.why,
            latency_ms: usage.map(|u| u.latency_ms),
        });
        reviews.generated_at = Utc::now();
        reviews.count(cases);
        save(reviews)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;
    use std::path::Path;
    use std::sync::Mutex;

    use async_trait::async_trait;
    use siaga_contract::{ExtractionStatus, LlmMode, LlmState, Origin};
    use siaga_core::agent::Review;
    use siaga_core::{ExtractOutcome, ExtractRequest};

    use super::*;

    /// Objects as told, by the words of the summary, and keeps what it was asked.
    struct Told {
        objections: Vec<(&'static str, Objection)>,
        answers: usize,
        asked: Mutex<Vec<String>>,
    }

    impl Told {
        fn new(objections: Vec<(&'static str, Objection)>, answers: usize) -> Self {
            Self {
                objections,
                answers,
                asked: Mutex::default(),
            }
        }

        fn asked(&self) -> Vec<String> {
            self.asked.lock().expect("lock").clone()
        }
    }

    #[async_trait]
    impl Extractor for Told {
        async fn review(&self, _turn: &AgentTurn, draft: &DraftAnswer) -> AgentReply<Review> {
            let mut asked = self.asked.lock().expect("lock");
            if asked.len() == self.answers {
                return AgentReply::Unavailable(ExtractionStatus::Quota);
            }
            asked.push(draft.summary.clone());
            let objection = self.objections.iter().find(|(w, _)| draft.summary.contains(w));
            AgentReply::Step {
                step: Review {
                    objection: objection.map(|(_, o)| *o),
                    why: "Because.".into(),
                },
                model: "test/model".into(),
                origin: Origin::Live,
                usage: None,
            }
        }

        async fn extract(&self, _request: &ExtractRequest) -> ExtractOutcome {
            unreachable!()
        }

        fn state(&self, _run_id: Uuid) -> LlmState {
            unreachable!()
        }

        fn set_mode(&self, _run_id: Uuid, _mode: LlmMode) -> LlmState {
            unreachable!()
        }
    }

    fn cases() -> Cases {
        let draft = |id: &str, flaws: &[&str], summary: &str| {
            serde_json::json!({
                "id": id, "reports": "aluva", "flaws": flaws, "team": "sar", "needs": ["rescue"],
                "people": null, "place": "Aluva", "summary": summary,
                "evidence": [{ "report": 1, "quote": "Family on a roof" }],
            })
        };
        serde_json::from_value(serde_json::json!({
            "places": { "aluva": {
                "place": "Aluva",
                "reports": [
                    { "urgent": true, "text": "Family on a roof in Aluva" },
                    { "urgent": false, "text": "No food in the camp" }
                ],
            } },
            "drafts": [
                draft("boat", &[], "Send a boat for the family on a roof."),
                draft("ladder", &[], "Bring the family down from the roof."),
                draft("insulin", &["not_asked"], "Send a boat with insulin."),
                draft("camp", &["two_jobs", "not_asked"], "Send a boat, and food to the camp."),
                draft("tents", &["not_asked"], "Send a boat with tents."),
            ],
        }))
        .expect("cases")
    }

    #[tokio::test]
    async fn counts_what_the_reviewer_lets_pass_and_what_it_objects_to() {
        let reviewer = Told::new(
            vec![
                ("ladder", Objection::Over),
                ("down from", Objection::Over),
                ("insulin", Objection::NotAsked),
                ("camp", Objection::NotAsked),
            ],
            9,
        );
        let mut reviews = Reviews::new("abc".into());
        review(&cases(), &reviewer, &mut reviews, |_| Ok(()))
            .await
            .expect("review");
        assert_eq!((reviews.right, reviews.agreed), (2, 1));
        let of = |flaw: &str| {
            let f = reviews.flaws.iter().find(|f| f.flaw == flaw).expect(flaw);
            (f.drafts, f.objected, f.named)
        };
        assert_eq!(of("not_asked"), (2, 1, 1));
        // The camp's draft has a second flaw, and naming that one counts too.
        assert_eq!(of("two_jobs"), (1, 1, 1));
        assert_eq!(of("over"), (0, 0, 0));
        assert_eq!(reviews.model, "test/model");
        assert_eq!(reviews.answers.len(), 5);
    }

    #[tokio::test]
    async fn goes_on_where_it_stopped_and_asks_nothing_twice() {
        let (cases, mut reviews) = (cases(), Reviews::new("abc".into()));
        let mut saved = Vec::new();
        let quota = Told::new(vec![], 2);
        let error = review(&cases, &quota, &mut reviews, |r| {
            saved.push(r.clone());
            Ok(())
        })
        .await
        .expect_err("it stops");
        assert!(error.to_string().contains("no answer about insulin"), "{error}");
        assert_eq!(saved.iter().map(|r| r.answers.len()).collect::<Vec<_>>(), [1, 2]);

        let next = Told::new(vec![], 9);
        let mut reviews = saved.pop().expect("two are saved");
        review(&cases, &next, &mut reviews, |_| Ok(()))
            .await
            .expect("review");
        assert_eq!(next.asked().len(), 3);
        assert_eq!(reviews.answers.len(), 5);
        review(&cases, &next, &mut reviews, |_| Ok(()))
            .await
            .expect("review");
        assert_eq!(next.asked().len(), 3, "every draft has its answer");
    }

    #[tokio::test]
    async fn asks_nothing_when_a_draft_would_never_reach_the_reviewer() {
        let mut cases = cases();
        cases.drafts[4].summary = "Send a boat for 40 people.".into();
        let reviewer = Told::new(vec![], 9);
        let error = review(&cases, &reviewer, &mut Reviews::new("abc".into()), |_| Ok(()))
            .await
            .expect_err("it stops");
        assert!(error.to_string().contains("The number 40"), "{error}");
        assert_eq!(reviewer.asked(), Vec::<String>::new());
    }

    #[test]
    fn every_committed_draft_passes_the_check_in_code() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("review_cases.json");
        let cases: Cases = crate::read_json(&path).expect("review_cases.json");
        for drafted in &cases.drafts {
            cases.question(drafted).expect("a draft the server would send on");
        }
        let ids: HashSet<&String> = cases.drafts.iter().map(|d| &d.id).collect();
        assert_eq!(ids.len(), cases.drafts.len());
        for flaw in Objection::ALL {
            let planted = cases
                .drafts
                .iter()
                .any(|d| d.flaws.first().is_some_and(|f| f == flaw.name()));
            assert!(planted, "{}", flaw.name());
        }
        assert!(cases.drafts.iter().any(|d| d.flaws.is_empty()));
    }
}
